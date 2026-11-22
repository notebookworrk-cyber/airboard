import type { Quality } from './config'

export type PerfMode = 'quality' | 'balanced' | 'performance'

export interface MetricsSnapshot {
  /** Real camera presentation rate (requestVideoFrameCallback ticks/s). */
  cameraFps: number
  /** Real inference rate: successful detectForVideo calls/s. Never includes interpolation or rAF. */
  trackFps: number
  /** Lowest 1-second inference window in the recent history. */
  trackFpsMin: number
  /** Actual cursor canvas paints/s. */
  cursorFps: number
  /** Actual committed-canvas paints/s (main + live). Zero while idle is correct. */
  canvasFps: number
  mainPaintMs: number
  livePaintMs: number
  cursorPaintMs: number
  inferMs: number
  inferP50: number
  inferP95: number
  dropped: number
  /** Estimate: age of the presented camera frame + inference time. */
  detectMs: number
  detectP50: number
  detectP95: number
  /** Estimate: observation timestamp to cursor paint, i.e. the interpolation delay. */
  paintDelayMs: number
  /** Measured rest-level ink jitter (screen px), from the writing stabiliser. */
  inkJitterPx: number
  /** Landmark spikes rejected by the writing stabiliser in this window. */
  inkSpikes: number
  confidence: number
  gesture: string
  state: string
  delegate: string
  quality: Quality
  perfMode: PerfMode
  busyPct: number
  heapMB: number | null
}

/**
 * Every counter below is incremented by the code that actually does the work.
 * In particular:
 *  - trackFps counts detections, not animation frames
 *  - cursorFps counts cursor canvas paints, not rAF ticks
 *  - canvasFps counts real main/live canvas paints
 * The two latency numbers are estimates, labelled as such in the UI: browsers do
 * not expose camera capture timestamps or true end-to-end display latency.
 */
class Metrics {
  private windowStart = performance.now()
  private cameraFrames = 0
  private trackFrames = 0
  private cursorPaints = 0
  private canvasPaints = 0
  private droppedFrames = 0
  private infer: number[] = []
  private detectSamples: number[] = []
  private trackWindows: number[] = []
  private mainMs = 0
  private liveMs = 0
  private cursorMs = 0
  private detect = 0
  private paintDelay = 0
  private inkJitter = 0
  private inkSpikes = 0
  private longTaskMs = 0
  private confidence = 0
  private gesture = '—'
  private state = 'SEARCHING'
  private delegate = '—'
  private quality: Quality = 'high'
  private perfMode: PerfMode = 'quality'

  constructor() {
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        const po = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) this.longTaskMs += e.duration
        })
        po.observe({ entryTypes: ['longtask'] })
      } catch {
        /* not supported */
      }
    }
  }

  markCameraFrame() {
    this.cameraFrames++
  }
  markDropped() {
    this.droppedFrames++
  }
  markInference(ms: number, captureAgeMs = 0) {
    this.trackFrames++
    this.infer.push(ms)
    if (this.infer.length > 240) this.infer.shift()
    const total = captureAgeMs + ms
    this.detectSamples.push(total)
    if (this.detectSamples.length > 240) this.detectSamples.shift()
    this.detect = this.detect ? this.detect * 0.85 + total * 0.15 : total
  }
  markCanvasPaint(kind: 'main' | 'live', ms: number) {
    this.canvasPaints++
    if (kind === 'main') this.mainMs += ms
    else this.liveMs += ms
  }
  markCursorPaint(ms: number, observationAgeMs: number) {
    this.cursorPaints++
    this.cursorMs += ms
    if (observationAgeMs >= 0 && observationAgeMs < 500) {
      this.paintDelay = this.paintDelay ? this.paintDelay * 0.85 + observationAgeMs * 0.15 : observationAgeMs
    }
  }
  /** Report the writing stabiliser's measured rest jitter and rejected spikes. */
  markInkMotion(jitterPx: number, spikes: number) {
    if (Number.isFinite(jitterPx) && jitterPx >= 0) {
      this.inkJitter = this.inkJitter ? this.inkJitter * 0.9 + jitterPx * 0.1 : jitterPx
    }
    this.inkSpikes += spikes
  }
  setConfidence(v: number) {
    this.confidence = v
  }
  setGesture(v: string) {
    this.gesture = v
  }
  setState(v: string) {
    this.state = v
  }
  setDelegate(v: string) {
    this.delegate = v
  }
  setQuality(v: Quality) {
    this.quality = v
  }
  setPerfMode(v: PerfMode) {
    this.perfMode = v
  }

  snapshot(): MetricsSnapshot {
    const now = performance.now()
    const secs = Math.max(0.001, (now - this.windowStart) / 1000)
    const sorted = [...this.infer].sort((a, b) => a - b)
    const avg = this.infer.length ? this.infer.reduce((a, b) => a + b, 0) / this.infer.length : 0
    const pick = (q: number) =>
      sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] : 0
    const detectSorted = [...this.detectSamples].sort((a, b) => a - b)
    const detectPick = (q: number) =>
      detectSorted.length ? detectSorted[Math.min(detectSorted.length - 1, Math.floor(detectSorted.length * q))] : 0
    const trackFps = this.trackFrames / secs
    this.trackWindows.push(trackFps)
    if (this.trackWindows.length > 20) this.trackWindows.shift()
    const out: MetricsSnapshot = {
      cameraFps: this.cameraFrames / secs,
      trackFps,
      trackFpsMin: Math.min(...this.trackWindows),
      cursorFps: this.cursorPaints / secs,
      canvasFps: this.canvasPaints / secs,
      mainPaintMs: this.canvasPaints ? this.mainMs / this.canvasPaints : 0,
      livePaintMs: this.canvasPaints ? this.liveMs / this.canvasPaints : 0,
      cursorPaintMs: this.cursorPaints ? this.cursorMs / this.cursorPaints : 0,
      inferMs: avg,
      inferP50: pick(0.5),
      inferP95: pick(0.95),
      dropped: this.droppedFrames,
      detectMs: this.detect,
      detectP50: detectPick(0.5),
      detectP95: detectPick(0.95),
      paintDelayMs: this.paintDelay,
      inkJitterPx: this.inkJitter,
      inkSpikes: this.inkSpikes,
      confidence: this.confidence,
      gesture: this.gesture,
      state: this.state,
      delegate: this.delegate,
      quality: this.quality,
      perfMode: this.perfMode,
      busyPct: Math.min(100, (this.longTaskMs / (secs * 1000)) * 100),
      heapMB: null,
    }
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
    if (mem) out.heapMB = mem.usedJSHeapSize / (1024 * 1024)
    this.windowStart = now
    this.cameraFrames = 0
    this.trackFrames = 0
    this.cursorPaints = 0
    this.canvasPaints = 0
    this.droppedFrames = 0
    this.mainMs = 0
    this.liveMs = 0
    this.cursorMs = 0
    this.inkSpikes = 0
    this.longTaskMs = 0
    return out
  }
}

export const metrics = new Metrics()
