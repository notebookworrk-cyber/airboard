import { metrics } from '../tracking/metrics'
import { ObservationBuffer } from '../tracking/interpolate'
import type { CursorMode, Pt } from './types'

export type CursorVisual = 'hover' | 'click' | 'drawing' | 'erasing' | 'selected' | 'pan' | 'lost'

export interface CursorContext {
  tool: string
  color: string
  eraserRadiusPx: number
  selected: boolean
  effects: 'full' | 'reduced' | 'minimal'
}

const MIN_SIZE = 240
const ACCENT = '#007aff'
const CLICK_MS = 260

/**
 * A small, composited cursor layer. It paints in its own rAF tick, independent of
 * the committed canvas, so smooth 60 Hz cursor motion never needs a full-canvas
 * clear and is never mistaken for a new hand detection.
 */
export class CursorLayer {
  readonly canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private obs = new ObservationBuffer()
  private mode: CursorMode = 'hover'
  private confidence = 1
  private visible = false
  private dpr = 1
  private size = MIN_SIZE
  private x = 0
  private y = 0
  private lastX = -Infinity
  private lastY = -Infinity
  private flashAt = 0
  private staleMs = 250
  /** Display-rate ink sink: receives only real, non-extrapolated samples. */
  private inkSink: ((p: Pt) => void) | null = null

  constructor(
    private container: HTMLElement,
    private context: () => CursorContext,
  ) {
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'cursor-layer'
    this.canvas.setAttribute('aria-hidden', 'true')
    this.container.appendChild(this.canvas)
    this.ctx = this.canvas.getContext('2d')!
    this.resize(MIN_SIZE)
  }

  private resize(size: number) {
    if (size === this.size && this.dpr === Math.min(window.devicePixelRatio || 1, 2)) return
    this.size = size
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.canvas.width = Math.round(size * this.dpr)
    this.canvas.height = Math.round(size * this.dpr)
    this.canvas.style.width = `${size}px`
    this.canvas.style.height = `${size}px`
  }

  /** Called once per real tracking observation — this is NOT a cursor paint. */
  pose(p: { x: number; y: number } | null, mode: CursorMode, confidence = 1) {
    this.mode = mode
    this.confidence = confidence
    if (!p) {
      this.visible = false
      this.obs.clear()
      this.canvas.style.opacity = '0'
      return
    }
    const now = performance.now()
    this.obs.push(now, p.x, p.y)
    this.visible = true
    this.canvas.style.opacity = '1'
  }

  flashClick() {
    this.flashAt = performance.now()
  }

  setStaleMs(ms: number) {
    this.staleMs = ms
  }

  /** Called once per cursor paint while a gesture-driven stroke is active. */
  setInkSink(fn: ((p: Pt) => void) | null) {
    this.inkSink = fn
  }

  reset() {
    this.obs.clear()
    this.visible = false
    this.canvas.style.opacity = '0'
  }

  get isStale() {
    return !this.visible || this.obs.stale(performance.now(), this.staleMs)
  }

  /** The exact point currently being drawn, for UI hit-testing. */
  currentPoint(): { x: number; y: number } | null {
    if (!this.visible) return null
    const s = this.obs.sample(performance.now(), 16)
    return s ? { x: s.x, y: s.y } : null
  }

  /** Paint one cursor frame. Returns true if anything was drawn. */
  tick(now: number) {
    if (!this.visible) return false
    const c = this.context()
    const wanted = Math.max(MIN_SIZE, (c.eraserRadiusPx + 28) * 2)
    if (Math.abs(wanted - this.size) > 24 || wanted > this.size) this.resize(Math.min(900, wanted))
    const s = this.sample(now)
    if (!s) return false
    this.x = s.x
    this.y = s.y
    if (!Number.isFinite(this.lastX) || Math.abs(s.x - this.lastX) > 0.1 || Math.abs(s.y - this.lastY) > 0.1) {
      this.canvas.style.transform = `translate3d(${(s.x - this.size / 2).toFixed(2)}px, ${(s.y - this.size / 2).toFixed(2)}px, 0)`
      this.lastX = s.x
      this.lastY = s.y
    }

    const t0 = performance.now()
    const ctx = this.ctx
    const half = this.size / 2
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, this.size, this.size)

    const stale = this.obs.stale(now, this.staleMs)
    // Emit ink from the same timestamped observations the dot renders from.
    // This gives the stroke display-rate density instead of detection-rate steps,
    // and guarantees ink stops the instant tracking becomes stale.
    if (this.mode === 'down' && !stale && !s.extrapolated) this.inkSink?.({ x: s.x, y: s.y })
    const low = this.confidence < 0.55
    const visual: CursorVisual = stale || low
      ? 'lost'
      : this.mode === 'pan'
        ? 'pan'
        : this.mode === 'down'
          ? c.tool === 'eraser'
            ? 'erasing'
            : c.tool === 'select' && c.selected
              ? 'selected'
              : 'drawing'
          : this.mode === 'ui'
            ? 'hover'
            : 'hover'
    this.draw(ctx, half, half, visual, c, s.extrapolated)

    const age = (now - this.flashAt) / CLICK_MS
    if (this.flashAt && age >= 0 && age < 1) {
      ctx.save()
      ctx.globalAlpha = 1 - age
      ctx.strokeStyle = ACCENT
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(half, half, 6 + age * 26, 0, Math.PI * 2)
      ctx.stroke()
      ctx.restore()
    } else if (this.flashAt) this.flashAt = 0

    metrics.markCursorPaint(performance.now() - t0, s.age)
    return true
  }

  private sample(now: number) {
    // One display frame behind the newest detection gives continuous motion at
    // 60 Hz without ever claiming an extra camera detection.
    return this.obs.sample(now, 16)
  }

  private draw(ctx: CanvasRenderingContext2D, x: number, y: number, v: CursorVisual, c: CursorContext, extrapolated: boolean) {
    ctx.save()
    if (v === 'lost') ctx.globalAlpha = 0.55
    const effects = c.effects

    if (v === 'erasing') {
      const r = Math.max(4, c.eraserRadiusPx)
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(0,0,0,0.045)'
      ctx.fill()
      ctx.setLineDash([4, 4])
      ctx.lineWidth = 1.5
      ctx.strokeStyle = '#636366'
      ctx.stroke()
      ctx.setLineDash([])
      ctx.beginPath()
      ctx.arc(x, y, 2, 0, Math.PI * 2)
      ctx.fillStyle = '#636366'
      ctx.fill()
      ctx.restore()
      return
    }

    if (v === 'pan') {
      ctx.beginPath()
      ctx.arc(x, y, 15, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(0,122,255,0.16)'
      ctx.fill()
      ctx.lineWidth = 1.8
      ctx.strokeStyle = ACCENT
      ctx.stroke()
      ctx.lineWidth = 2
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.beginPath()
        ctx.moveTo(x + dx * 5, y + dy * 5)
        ctx.lineTo(x + dx * 10, y + dy * 10)
        ctx.stroke()
      }
      ctx.restore()
      return
    }

    if (v === 'selected') {
      ctx.beginPath()
      ctx.arc(x, y, 12, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(0,122,255,0.12)'
      ctx.fill()
      ctx.setLineDash([3, 3])
      ctx.lineWidth = 1.5
      ctx.strokeStyle = ACCENT
      ctx.stroke()
      ctx.setLineDash([])
    }

    if (v === 'drawing') {
      ctx.beginPath()
      ctx.arc(x, y, 10, 0, Math.PI * 2)
      ctx.fillStyle = c.color + '33'
      ctx.fill()
    }

    if (v === 'lost') {
      ctx.beginPath()
      ctx.arc(x, y, 10, 0, Math.PI * 2)
      ctx.setLineDash([2, 3])
      ctx.lineWidth = 1.5
      ctx.strokeStyle = '#ff9f0a'
      ctx.stroke()
      ctx.setLineDash([])
    } else {
      const r = v === 'hover' ? 5 : 6
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fillStyle = v === 'drawing' ? c.color : ACCENT
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = 'rgba(255,255,255,0.96)'
      ctx.stroke()
      ctx.lineWidth = 1.3
      ctx.strokeStyle = v === 'drawing' ? c.color : ACCENT
      ctx.stroke()
      if (v === 'hover' && effects !== 'minimal') {
        ctx.beginPath()
        ctx.arc(x, y, 11, 0, Math.PI * 2)
        ctx.strokeStyle = 'rgba(0,122,255,0.22)'
        ctx.lineWidth = 1
        ctx.stroke()
      }
      if (extrapolated && effects !== 'minimal') {
        ctx.beginPath()
        ctx.arc(x, y, 15, -0.9, 0.9)
        ctx.strokeStyle = 'rgba(0,122,255,0.28)'
        ctx.lineWidth = 1.2
        ctx.stroke()
      }
    }
    ctx.restore()
  }

  destroy() {
    this.canvas.remove()
  }
}
