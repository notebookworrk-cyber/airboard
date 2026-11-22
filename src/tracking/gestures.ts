import type { CursorMode, Pt } from '../engine/types'
import { DEFAULT_TRACKING_CONFIG, type TrackingConfig } from './config'
import { metrics } from './metrics'
import { InkStabilizer, OneEuro2D } from './smoothing'

export interface Landmark {
  x: number
  y: number
  z?: number
}

export interface HandFrame {
  /** 21 normalised landmarks */
  lm: Landmark[]
  /** video size in pixels (landmarks are normalised, so we need it for true distances) */
  vw: number
  vh: number
  /** MediaPipe hand-presence confidence for the selected hand */
  score: number
  handedness: 'Left' | 'Right' | ''
  /** timestamp of the detection */
  t: number
  /** estimated age of the presented camera frame at detection time (ms) */
  captureAgeMs?: number
}

export type RawGesture = 'pinch' | 'peace' | 'palm' | 'point' | 'none'
export type HandState = 'SEARCHING' | 'TRACKING' | 'LOW_CONFIDENCE' | 'TRACKING_LOST' | 'REACQUIRING'

/* ───────────────────────── classification ───────────────────────── */

const WRIST = 0
const THUMB_IP = 3
const THUMB_TIP = 4
const INDEX_MCP = 5
const INDEX_PIP = 6
const INDEX_TIP = 8
const MIDDLE_MCP = 9
const MIDDLE_PIP = 10
const MIDDLE_TIP = 12
const RING_PIP = 14
const RING_TIP = 16
const PINKY_MCP = 17
const PINKY_PIP = 18
const PINKY_TIP = 20

export const PINCH_ENTER = 0.35
// A wide enter/exit gap can leave the controller latched in "pinch" when a
// relaxed hand never opens past the exit threshold — no gesture edges, no clicks.
export const PINCH_EXIT = 0.45

export interface Classification {
  gesture: RawGesture
  /** thumb–index distance / hand size */
  pinch: number
}

export interface PinchThresholds {
  enter: number
  exit: number
}

export const DEFAULT_PINCH: PinchThresholds = { enter: PINCH_ENTER, exit: PINCH_EXIT }

/**
 * Learn pinch thresholds from a real pinch/release exercise. Percentiles make
 * the result robust to a single tracking spike; the absolute ratio varies a lot
 * between people, camera distances and hand orientation.
 */
export function calibratePinch(ratios: number[]): PinchThresholds | null {
  if (ratios.length < 24) return null
  const sorted = [...ratios].sort((a, b) => a - b)
  const q = (p: number) => sorted[Math.floor((sorted.length - 1) * p)]
  const low = q(0.08)
  const high = q(0.92)
  if (high - low < 0.12) return null
  const enter = Math.max(0.08, Math.min(0.9, low + (high - low) * 0.28))
  const exit = Math.max(enter + 0.05, Math.min(1.5, low + (high - low) * 0.62))
  return { enter: Number(enter.toFixed(3)), exit: Number(exit.toFixed(3)) }
}

export function classify(f: HandFrame, wasPinching: boolean, th: PinchThresholds = DEFAULT_PINCH): Classification {
  const { lm, vw, vh } = f
  const d = (a: number, b: number) => Math.hypot((lm[a].x - lm[b].x) * vw, (lm[a].y - lm[b].y) * vh)
  const size = Math.max(d(WRIST, MIDDLE_MCP), 1e-6)
  const pinch = d(THUMB_TIP, INDEX_TIP) / size

  if (pinch < (wasPinching ? th.exit : th.enter)) return { gesture: 'pinch', pinch }

  const ext = (tip: number, pip: number) => d(tip, WRIST) > d(pip, WRIST) * 1.1
  const index = ext(INDEX_TIP, INDEX_PIP)
  const middle = ext(MIDDLE_TIP, MIDDLE_PIP)
  const ring = ext(RING_TIP, RING_PIP)
  const pinky = ext(PINKY_TIP, PINKY_PIP)
  const thumb = d(THUMB_TIP, PINKY_MCP) > d(THUMB_IP, PINKY_MCP) * 1.03

  let gesture: RawGesture = 'none'
  if (index && middle && ring && pinky && thumb) gesture = 'palm'
  else if (index && middle && !ring && !pinky) gesture = 'peace'
  else if (index && !middle && !ring && !pinky) gesture = 'point'
  return { gesture, pinch }
}

/* ───────────────────────── stabiliser ───────────────────────── */

const ENTER_FRAMES: Record<RawGesture, number> = { pinch: 2, point: 3, none: 3, peace: 4, palm: 6 }

export class GestureStabilizer {
  stable: RawGesture = 'none'
  private cand: RawGesture = 'none'
  private count = 0

  constructor(private stability = 1) {}

  setStability(v: number) {
    this.stability = Math.max(0.5, Math.min(3, v))
  }

  update(raw: RawGesture): RawGesture {
    if (raw === this.stable) {
      this.cand = raw
      this.count = 0
      return this.stable
    }
    if (raw === this.cand) this.count++
    else {
      this.cand = raw
      this.count = 1
    }
    // letting go of a pinch should stop the ink quickly
    const need = this.stable === 'pinch' ? 2 : Math.max(1, Math.round(ENTER_FRAMES[raw] * this.stability))
    if (this.count >= need) {
      this.stable = raw
      this.count = 0
    }
    return this.stable
  }

  reset() {
    this.stable = 'none'
    this.cand = 'none'
    this.count = 0
  }
}

/* ───────────────────────── controller ───────────────────────── */

export interface GestureTarget {
  size: { w: number; h: number }
  pointerDown(p: Pt): void
  pointerMove(p: Pt): void
  pointerUp(trimPts?: number): void
  panBy(dx: number, dy: number): void
  setCursor(p: Pt | null, mode?: CursorMode, confidence?: number): void
  currentCursorPoint?(): Pt | null
  flashClick?(): void
  selectAt(p: Pt, cluster: boolean): boolean
  tap(p: Pt): void
}

const LOST_MS = 220
const STALE_MS = 250
const CLICK_DEBOUNCE_MS = 120
const CURSOR_HIDE_MS = 500
// A real "quick" pinch is 200-400 ms; 110 ms made nearly every click become a hold.
// Movement still starts ink immediately, so keeping the time generous costs no responsiveness.
const PINCH_COMMIT_MS = 360
// Must be large enough that hand jitter while aiming at a 32 px button cannot
// turn a UI click into a committed stroke before the UI hit-test latches on.
const PINCH_COMMIT_PX = 36
const UI_HIT_RADIUS = 10
const UI_RELEASE_PAD = 22
// Air-mouse aiming is imprecise: pull the target to a nearby control and keep it
// there with hysteresis, instead of requiring the dot to sit inside a 36 px box.
const UI_MAGNET_IN = 44
const UI_MAGNET_OUT = 72
const DWELL_MS = 700
// In the toolbar band the nearest button is chosen by horizontal position
// alone, so aiming never depends on vertical jitter or cursor gain.
const UI_RAIL_BAND = 48
const UI_RAIL_X = 64
const DWELL_MOVE_PX = 14
// Force-release a pinch held this long without drawing, so it can re-arm.
const PINCH_REARM_MS = 3000
const DOUBLE_TAP_MS = 520
const DOUBLE_TAP_PX = 70
const LOW_CONFIDENCE = 0.55
// Short enough that a dropped frame or a brief re-acquisition does not swallow
// gestures, long enough that a freshly found hand cannot immediately write ink.
const REACQUIRE_MS = 120

export const GESTURE_LABEL: Record<RawGesture, string> = {
  pinch: 'Pinch',
  peace: 'Pan',
  palm: 'Palm',
  point: 'Point',
  none: 'Hand',
}

/**
 * Expand the calibrated reach around its centre by 1/speed, then shift it back
 * inside the camera frame. The whole screen stays reachable at every speed;
 * lowering speed reduces gain (screen pixels per unit of hand movement).
 */
export function reachRegion(b: TrackingConfig['bounds'], sensitivity: number) {
  const k = 1 / Math.max(0.2, Math.min(1, sensitivity))
  const grow = (a: number, z: number) => {
    const c = (a + z) / 2
    const half = ((z - a) / 2) * k
    let lo = c - half
    let hi = c + half
    if (lo < 0) { hi -= lo; lo = 0 }
    if (hi > 1) { lo -= hi - 1; hi = 1 }
    return [Math.max(0, lo), Math.min(1, hi)] as const
  }
  const x = grow(b.x0, b.x1)
  const y = grow(b.y0, b.y1)
  return { x0: x[0], x1: x[1], y0: y[0], y1: y[1], gainX: 1 / (x[1] - x[0]), gainY: 1 / (y[1] - y[0]) }
}

export class GestureController {
  onGesture?: (label: string) => void
  onState?: (state: HandState, score: number) => void

  private stab: GestureStabilizer
  private cursorFilter = new OneEuro2D(1.2, 0.012)
  /** Separate, much stiffer filter for the point that becomes a stroke. */
  private inkFilter = new InkStabilizer(70)
  private panFilter = new OneEuro2D(1.0, 0.01)
  private config: TrackingConfig = { ...DEFAULT_TRACKING_CONFIG }
  private lastT = 0
  private lastSeen = 0
  private active: RawGesture = 'none'
  private state: HandState = 'SEARCHING'
  private reacquireAt = 0
  private lastGestureChange = 0
  private cursorShown = false

  private session: { committed: boolean; t0: number; pending: Pt[] } | null = null
  private prevPan: Pt | null = null
  private lastTap: { t: number; p: Pt } | null = null
  private uiEl: HTMLElement | null = null
  private hoverEl: HTMLElement | null = null
  private uiPinch: HTMLElement | null = null
  private magnetEl: HTMLElement | null = null
  private uiPinchOrigin: Pt | null = null
  private dwellEl: HTMLElement | null = null
  private dwellAt = 0
  private dwellFired = false
  private uiPressFired = false
  private lastDwellPoint: Pt | null = null
  private pinchStartAt = 0
  private pinchRearmAt = 0
  private lastHit: Pt = { x: 0, y: 0 }
  private lastPinchRatio = 0
  private lastContactRatio = 0
  private lastInkJitter = 0
  private lastUiLabel = ''
  private hud: HTMLDivElement | null = null
  private hudAt = 0
  private debugLog: string[] = []
  private lastClickAt = 0
  private confidence = 1
  private thumbNear = false
  private lastThumbTap = 0

  constructor(private target: GestureTarget, config?: TrackingConfig) {
    this.stab = new GestureStabilizer(config?.gestureStability ?? 1)
    this.setConfig(config ?? DEFAULT_TRACKING_CONFIG)
  }

  get palmWriting() {
    return this.config.palmWriting
  }

  set palmWriting(v: boolean) {
    this.config.palmWriting = v
  }

  setConfig(c: TrackingConfig) {
    this.config = c
    this.stab.setStability(c.gestureStability)
    this.cursorFilter.reconfigure(c.minCutoff, c.beta)
    this.inkFilter.reconfigure(c.writingStability)
    this.panFilter.reconfigure(c.minCutoff, c.beta)
  }

  private setState(s: HandState, score = 0) {
    this.state = s
    metrics.setState(s)
    metrics.setConfidence(score)
    this.onState?.(s, score)
  }

  /** Feed one tracking result (or null when no hand is visible). */
  update(frame: HandFrame | null, t: number) {
    if (!frame) {
      this.clearDwell()
      this.magnetEl = null
      this.setHover(null)
      if (this.state !== 'TRACKING_LOST' && this.state !== 'SEARCHING' && t - this.lastSeen > LOST_MS) {
        this.endSession(t, null, false)
        this.setState('TRACKING_LOST')
        this.onGesture?.('No hand')
      }
      if (this.cursorShown && t - this.lastSeen > CURSOR_HIDE_MS) {
        this.target.setCursor(null)
        this.cursorShown = false
      }
      return
    }
    if (t - this.lastSeen > 250) {
      this.cursorFilter.reset()
      this.inkFilter.reset()
      this.panFilter.reset()
    }
    const dt = Math.min(0.2, Math.max(1 / 120, (t - this.lastT) / 1000))
    this.lastT = t
    this.lastSeen = t
    metrics.setConfidence(frame.score)

    if (this.state === 'TRACKING_LOST' || this.state === 'SEARCHING') {
      this.setState('REACQUIRING', frame.score)
      this.reacquireAt = t
    }

    const tip = this.toScreen(frame.lm[8])
    const cur = this.cursorFilter.filter(tip.x, tip.y, dt)
    // Aim stays responsive; ink gets its own conservative filter.
    const ink = this.inkFilter.filterPoint(tip.x, tip.y, dt)
    metrics.markInkMotion(this.inkFilter.restJitterPx, this.inkFilter.takeSpikes())
    this.lastInkJitter = this.inkFilter.restJitterPx
    // Aim with the dot the user actually sees, not with the un-interpolated sample.
    const hitAt = this.target.currentCursorPoint?.() ?? cur
    this.lastHit = hitAt
    this.cursorShown = true
    this.confidence = frame.score
    this.syncHud()

    if (frame.score < LOW_CONFIDENCE) {
      this.clearDwell()
      if (this.state !== 'LOW_CONFIDENCE') {
        this.setState('LOW_CONFIDENCE', frame.score)
        this.endSession(t, ink, true)
      }
      this.target.setCursor(cur, 'hover', this.confidence)
      return
    }

    if (this.state === 'REACQUIRING' && t - this.reacquireAt < REACQUIRE_MS) {
      this.clearDwell()
      this.target.setCursor(cur, 'hover', this.confidence)
      return
    }
    if (this.state !== 'TRACKING') this.setState('TRACKING', frame.score)

    this.detectThumb(frame, t, cur)

    const classified = classify(frame, this.stab.stable === 'pinch', {
      enter: this.config.pinchEnter,
      exit: this.config.pinchExit,
    })
    this.lastPinchRatio = classified.pinch
    const dist = (a: number, b: number) =>
      Math.hypot((frame.lm[a].x - frame.lm[b].x) * frame.vw, (frame.lm[a].y - frame.lm[b].y) * frame.vh)
    this.lastContactRatio = dist(THUMB_TIP, INDEX_TIP) / Math.max(1e-6, dist(INDEX_MCP, INDEX_PIP))
    let gesture = classified.gesture
    // A held pose that never opens would otherwise never produce another edge.
    if (t < this.pinchRearmAt && gesture === 'pinch') gesture = 'none'
    this.lastUiLabel = this.uiEl?.getAttribute('aria-label') || this.uiEl?.tagName?.toLowerCase() || ''

    const prev = this.stab.stable
    const g = this.stab.update(gesture)
    if (g === 'pinch' && prev !== 'pinch') this.pinchStartAt = t
    if (g === 'pinch' && !this.session?.committed && !this.uiPinch && t - this.pinchStartAt > PINCH_REARM_MS) {
      this.endSession(t, ink, true)
      this.stab.reset()
      this.pinchRearmAt = t + 250
      this.pinchStartAt = 0
      this.debugEvent('pinch re-armed')
    }

    const rawUi = this.findUi(hitAt, UI_HIT_RADIUS)
    const control = rawUi && rawUi.matches('button,input,select,textarea,a,label,[role="button"]') ? rawUi : null
    if (control) this.magnetEl = null
    this.uiEl = control ?? this.findMagnet(hitAt)
    this.lastUiLabel = this.uiEl?.getAttribute('aria-label') || this.uiEl?.tagName?.toLowerCase() || ''
    this.setHover(this.uiEl)
    this.updateDwell(t, hitAt)

    // A pinch belongs to a control only while it is still essentially stationary.
    // Moving further is a drawing gesture, so the canvas keeps ownership.
    const sliderDrag = this.uiPinch instanceof HTMLInputElement && this.uiPinch.type === 'range'
    if (this.uiPinch && !sliderDrag && this.uiPinchOrigin &&
        Math.hypot(hitAt.x - this.uiPinchOrigin.x, hitAt.y - this.uiPinchOrigin.y) > PINCH_COMMIT_PX) {
      this.uiPinch = null
      this.uiPinchOrigin = null
      this.debugEvent('UI pinch moved → canvas')
    }
    if (g === 'pinch' && this.uiEl && !this.uiPinch && !this.session?.committed) {
      if (this.session) this.session = null
      this.uiPinch = this.uiEl
      this.uiPinchOrigin = { ...hitAt }
      // Activate on press: releasing an air pinch always drifts, so waiting for
      // a precise release silently dropped most clicks. Sliders stay drag-only.
      const isRange = this.uiEl instanceof HTMLInputElement && this.uiEl.type === 'range'
      if (!isRange && t - this.lastClickAt > CLICK_DEBOUNCE_MS) {
        this.lastClickAt = t
        this.uiPressFired = true
        this.uiEl.click()
        this.target.flashClick?.()
        this.onGesture?.('UI click')
        this.debugEvent(`press ${this.lastUiLabel}`)
      }
    }
    if (this.uiPinch && this.uiEl === this.uiPinch) this.setUiValue(this.uiPinch, hitAt)
    if (g !== 'pinch' && this.uiPinch) {
      const el = this.uiPinch
      const pressed = this.uiPressFired
      this.uiPinch = null
      this.uiPinchOrigin = null
      this.uiPressFired = false
      // A control captured while already pinching still activates on release.
      const overTarget = el === this.magnetEl || this.withinControl(el, hitAt, UI_RELEASE_PAD)
      if (el.isConnected && !pressed && overTarget && t - this.lastClickAt > CLICK_DEBOUNCE_MS) {
        this.lastClickAt = t
        el.click()
        this.target.flashClick?.()
        this.onGesture?.('UI click')
        this.debugEvent(`release ${this.lastUiLabel}`)
      }
    }
    if (g !== 'pinch') this.uiPressFired = false

    // Transitions are edge-triggered, so a held pose cannot re-fire the gesture.
    if (g !== prev) {
      if (!this.uiPinch) this.exit(prev, t, ink)
      this.enter(g, t, ink)
      this.active = g
      this.lastGestureChange = t
      this.onGesture?.(
        this.uiPinch ? 'UI click' : g === 'palm' && !this.writes(g) ? 'Palm (writing off)' : GESTURE_LABEL[g],
      )
    }
    this.frame(g, t, ink, cur, frame, dt)
  }

  /** Called from the engine's rAF loop: no stale coordinates may keep drawing alive. */
  tick(now: number) {
    if (!this.cursorShown || now - this.lastSeen <= STALE_MS) return
    if (this.active !== 'none' || this.session || this.uiPinch) {
      this.endSession(now, null, false)
      this.setState('TRACKING_LOST')
      this.onGesture?.('No hand')
    }
  }

  releaseAll() {
    this.endSession(performance.now(), null, false)
    this.setState('TRACKING_LOST')
    this.onGesture?.('No hand')
  }

  private endSession(t: number, ink: Pt | null, keepCursor: boolean) {
    this.exit(this.active, t, ink)
    this.active = 'none'
    this.stab.reset()
    this.prevPan = null
    this.uiPinch = null
    this.uiPinchOrigin = null
    this.uiPressFired = false
    this.lastDwellPoint = null
    this.pinchStartAt = 0
    this.magnetEl = null
    this.clearDwell()
    this.setHover(null)
    if (!keepCursor) {
      this.target.setCursor(null)
      this.cursorShown = false
    }
  }

  private toScreen(l: Landmark): Pt {
    const { w, h } = this.target.size
    const r = reachRegion(this.config.bounds, this.config.sensitivity)
    let nx = (l.x - r.x0) / Math.max(0.01, r.x1 - r.x0)
    const ny = (l.y - r.y0) / Math.max(0.01, r.y1 - r.y0)
    if (this.config.mirrored) nx = 1 - nx
    return { x: Math.min(w, Math.max(0, nx * w)), y: Math.min(h, Math.max(0, ny * h)) }
  }

  private writes(g: RawGesture) {
    return g === 'pinch' || (g === 'palm' && this.palmWriting)
  }

  /** In the toolbar band, pick a tool by horizontal position only. */
  private toolbarRail(p: Pt): HTMLElement | null {
    if (typeof document === 'undefined') return null
    const bar = document.querySelector<HTMLElement>('.toolbar')
    if (!bar) return null
    const r = bar.getBoundingClientRect()
    if (p.y < r.top - UI_RAIL_BAND || p.y > r.bottom + UI_RAIL_BAND) return null
    let best: HTMLElement | null = null
    let bestD = UI_RAIL_X
    for (const el of bar.querySelectorAll<HTMLElement>('button, [role="button"]')) {
      if (el.hasAttribute('disabled')) continue
      const q = el.getBoundingClientRect()
      if (q.width < 1) continue
      const d = Math.abs(p.x - (q.left + q.width / 2))
      if (d < bestD) { bestD = d; best = el }
    }
    return best
  }

  /** Hit-test the finger point plus a small neighbourhood, so small buttons are reachable. */
  private findUi(p: Pt, radius = 0): HTMLElement | null {
    if (typeof document === 'undefined') return null
    const rail = this.toolbarRail(p)
    if (rail) return rail
    const probes: Pt[] = [p]
    if (radius > 0) {
      probes.push(
        { x: p.x - radius, y: p.y },
        { x: p.x + radius, y: p.y },
        { x: p.x, y: p.y - radius },
        { x: p.x, y: p.y + radius },
      )
    }
    for (const q of probes) {
      const el = document.elementFromPoint(q.x, q.y)
      if (!el || el.tagName === 'CANVAS') continue
      const hit = el.closest('button, input, select, textarea, a, label, [role="button"], .surface')
      if (hit instanceof HTMLElement) return hit
    }
    return null
  }

  /** Snap aiming to a nearby control, with hysteresis so it does not flicker. */
  private findMagnet(p: Pt): HTMLElement | null {
    if (typeof document === 'undefined') return null
    const keep = this.magnetEl
    if (keep && keep.isConnected && this.withinControl(keep, p, UI_MAGNET_OUT)) return keep
    let best: HTMLElement | null = null
    let bestD = UI_MAGNET_IN
    // Only tools and their settings are worth snapping to; zoom and other
    // controls should not hijack a cursor that is merely passing nearby.
    const nodes = document.querySelectorAll<HTMLElement>(
      '.toolbar button, .toolbar [role="button"], .settings button, .settings input',
    )
    for (const el of nodes) {
      if (!(el instanceof HTMLElement) || el.hasAttribute('disabled')) continue
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) continue
      const qx = Math.max(r.left, Math.min(r.right, p.x))
      const qy = Math.max(r.top, Math.min(r.bottom, p.y))
      const d = Math.hypot(p.x - qx, p.y - qy)
      if (d < bestD) { bestD = d; best = el }
    }
    this.magnetEl = best
    return best
  }

  /** Hover a control briefly to click it — no pinch needed, no gesture label required. */
  private updateDwell(t: number, p: Pt) {
    // A moving cursor is aiming or drawing, not dwelling. A stuck "pinch" label
    // must not disable dwell — that was the reason selection silently failed.
    const still = !this.lastDwellPoint ||
      Math.hypot(p.x - this.lastDwellPoint.x, p.y - this.lastDwellPoint.y) <= DWELL_MOVE_PX
    this.lastDwellPoint = { ...p }
    const allowed = this.config.dwellClick && !this.uiPinch && !this.uiPressFired &&
      !this.session?.committed && still
    const el = allowed ? this.uiEl : null
    if (el !== this.dwellEl) {
      this.clearDwell()
      if (el) {
        this.dwellEl = el
        this.dwellAt = t
        this.dwellFired = false
        el.style.setProperty('--dwell-ms', `${DWELL_MS}ms`)
        el.classList.add('ui-dwell-target')
      }
      return
    }
    if (!el || this.dwellFired || t - this.dwellAt < DWELL_MS) return
    this.dwellFired = true
    if (el.isConnected && t - this.lastClickAt > CLICK_DEBOUNCE_MS) {
      this.lastClickAt = t
      el.click()
      this.target.flashClick?.()
      this.onGesture?.('Dwell click')
      this.debugEvent(`dwell ${el.getAttribute('aria-label') || el.tagName.toLowerCase()}`)
    }
  }

  private clearDwell() {
    this.dwellEl?.classList.remove('ui-dwell-target')
    this.dwellEl?.style.removeProperty('--dwell-ms')
    this.dwellEl = null
    this.dwellFired = false
  }

  private withinControl(el: HTMLElement, p: Pt, pad: number) {
    const r = el.getBoundingClientRect()
    return p.x >= r.left - pad && p.x <= r.right + pad && p.y >= r.top - pad && p.y <= r.bottom + pad
  }

  /**
   * A range input needs a drag, not a click. Map the finger position to the
   * slider's value and fire React-compatible input/change events.
   */
  private setUiValue(el: HTMLElement, p: Pt) {
    if (!(el instanceof HTMLInputElement) || el.type !== 'range') return
    const r = el.getBoundingClientRect()
    if (r.width < 1) return
    const min = Number(el.min) || 0
    const max = Number(el.max) || 100
    const step = Number(el.step) || 1
    const fraction = Math.max(0, Math.min(1, (p.x - r.left) / r.width))
    let value = min + fraction * (max - min)
    value = Math.round(value / step) * step
    value = Math.max(min, Math.min(max, Number(value.toFixed(4))))
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(el, String(value))
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }

  private debugEvent(s: string) {
    this.debugLog.unshift(`${Math.round(performance.now() % 100000)} ${s}`)
    if (this.debugLog.length > 5) this.debugLog.pop()
  }

  /** Optional live readout: gesture, pinch ratio, dot position and target. */
  private syncHud() {
    if (typeof document === 'undefined') return
    let on = false
    try { on = localStorage.getItem('airboard.hud') === '1' } catch { /* storage disabled */ }
    if (!on) {
      if (this.hud) { this.hud.remove(); this.hud = null }
      return
    }
    if (!this.hud) {
      this.hud = document.createElement('div')
      this.hud.className = 'input-hud'
      document.body.appendChild(this.hud)
    }
    const now = performance.now()
    if (now - this.hudAt < 100) return
    this.hudAt = now
    const label = (el: HTMLElement | null) => el?.getAttribute('aria-label') || el?.tagName?.toLowerCase() || '—'
    this.hud.textContent = [
      `state   ${this.state} / ${this.stab.stable}`,
      `pinch   ${this.lastPinchRatio.toFixed(2)}  (enter ${this.config.pinchEnter.toFixed(2)}, exit ${this.config.pinchExit.toFixed(2)})`,
      `contact ${this.lastContactRatio.toFixed(2)}  (tip gap / index segment)`,
      `cursor  ${Math.round(this.lastHit.x)}, ${Math.round(this.lastHit.y)}`,
      `ink     jitter ${this.lastInkJitter.toFixed(1)} px  (stability ${Math.round(this.config.writingStability)})`,
      `target  ${label(this.uiEl)}`,
      ...this.debugLog.map((s) => `  ${s}`),
    ].join('\n')
  }

  /** The element under the finger gets a subtle ring so a pinch has a visible target. */
  private setHover(el: HTMLElement | null) {
    if (el === this.hoverEl) return
    this.hoverEl?.classList.remove('ui-hover-target')
    this.hoverEl = el
    el?.classList.add('ui-hover-target')
  }

  private detectThumb(f: HandFrame, t: number, cur: Pt) {
    if (!this.config.doubleThumb || this.stab.stable === 'pinch') return
    const d = (a: number, b: number) =>
      Math.hypot((f.lm[a].x - f.lm[b].x) * f.vw, (f.lm[a].y - f.lm[b].y) * f.vh)
    const size = Math.max(d(0, MIDDLE_MCP), 1e-6)
    const near = d(THUMB_TIP, INDEX_MCP) / size < this.config.doubleThumbThreshold
    if (near && !this.thumbNear) {
      if (this.lastThumbTap && t - this.lastThumbTap < 720) {
        this.lastThumbTap = 0
        this.target.selectAt(cur, true)
        this.onGesture?.('Select (thumb)')
      } else this.lastThumbTap = t
    }
    this.thumbNear = near
  }

  private enter(g: RawGesture, t: number, ink: Pt) {
    if (this.uiPinch) return
    if (g === 'pinch') this.session = { committed: false, t0: t, pending: [ink] }
    else if (g === 'palm' && this.palmWriting) {
      this.target.pointerDown(ink)
      this.session = { committed: true, t0: t, pending: [] }
    } else if (g === 'peace') this.prevPan = null
  }

  private exit(g: RawGesture, t: number, ink: Pt | null) {
    if (this.writes(g) && this.session) {
      const s = this.session
      this.session = null
      if (s.committed) this.target.pointerUp(1)
      else if (g === 'pinch' && ink) this.tapped(ink, t)
    }
    if (g === 'peace') this.prevPan = null
  }

  private tapped(p: Pt, t: number) {
    if (t - this.lastClickAt < CLICK_DEBOUNCE_MS) return
    this.lastClickAt = t
    this.target.flashClick?.()
    const last = this.lastTap
    if (last && t - last.t < DOUBLE_TAP_MS && Math.hypot(p.x - last.p.x, p.y - last.p.y) < DOUBLE_TAP_PX) {
      this.lastTap = null
      this.target.selectAt(p, true)
      this.onGesture?.('Select')
    } else {
      this.lastTap = { t, p }
      this.target.tap(p)
    }
  }

  private frame(g: RawGesture, t: number, ink: Pt, cur: Pt, f: HandFrame, dt: number) {
    if (this.uiPinch) {
      this.target.setCursor(cur, 'ui', f.score)
      return
    }
    switch (g) {
      case 'pinch':
      case 'palm': {
        if (!this.writes(g) || !this.session) {
          this.target.setCursor(cur, 'hover', this.confidence)
          return
        }
        const s = this.session
        if (!s.committed) {
          s.pending.push(ink)
          const start = s.pending[0]
          if (t - s.t0 >= PINCH_COMMIT_MS || Math.hypot(ink.x - start.x, ink.y - start.y) > PINCH_COMMIT_PX) {
            this.target.pointerDown(start)
            for (let i = 1; i < s.pending.length; i++) this.target.pointerMove(s.pending[i])
            s.pending = []
            s.committed = true
          }
        }
        // Committed points are emitted by the cursor layer's rAF tick from the
        // same timestamped observations the dot uses. No detection-rate ink here.
        this.target.setCursor(ink, 'down', f.score)
        return
      }
      case 'peace': {
        const a = this.toScreen(f.lm[8])
        const b = this.toScreen(f.lm[12])
        const mid = this.panFilter.filter((a.x + b.x) / 2, (a.y + b.y) / 2, dt)
        if (this.prevPan) this.target.panBy(mid.x - this.prevPan.x, mid.y - this.prevPan.y)
        this.prevPan = mid
        this.target.setCursor(mid, 'pan', f.score)
        return
      }
      default:
        this.target.setCursor(cur, 'hover', this.confidence)
    }
  }
}
