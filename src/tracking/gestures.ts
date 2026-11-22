import type { CursorMode, Pt } from '../engine/types'
import { OneEuro2D } from './smoothing'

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
}

export type RawGesture = 'pinch' | 'peace' | 'palm' | 'point' | 'none'

/* ───────────────────────── classification ───────────────────────── */

// MediaPipe landmark indices
const WRIST = 0
const THUMB_IP = 3
const THUMB_TIP = 4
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
export const PINCH_EXIT = 0.52

export interface Classification {
  gesture: RawGesture
  /** thumb–index distance / hand size */
  pinch: number
}

export function classify(f: HandFrame, wasPinching: boolean): Classification {
  const { lm, vw, vh } = f
  const d = (a: number, b: number) => Math.hypot((lm[a].x - lm[b].x) * vw, (lm[a].y - lm[b].y) * vh)
  const size = Math.max(d(WRIST, MIDDLE_MCP), 1e-6)
  const pinch = d(THUMB_TIP, INDEX_TIP) / size

  if (pinch < (wasPinching ? PINCH_EXIT : PINCH_ENTER)) return { gesture: 'pinch', pinch }

  // a finger is "extended" when its tip is clearly farther from the wrist than its PIP joint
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

/** Frames a new gesture must persist before it becomes the active one (~30 FPS). */
const ENTER_FRAMES: Record<RawGesture, number> = { pinch: 2, point: 3, none: 3, peace: 4, palm: 6 }

export class GestureStabilizer {
  stable: RawGesture = 'none'
  private cand: RawGesture = 'none'
  private count = 0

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
    const need = this.stable === 'pinch' ? 2 : ENTER_FRAMES[raw]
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

/** The slice of the whiteboard engine that hand gestures drive. */
export interface GestureTarget {
  size: { w: number; h: number }
  pointerDown(p: Pt): void
  pointerMove(p: Pt): void
  pointerUp(trimPts?: number): void
  panBy(dx: number, dy: number): void
  setCursor(p: Pt | null, mode?: CursorMode): void
  selectAt(p: Pt, cluster: boolean): boolean
  tap(p: Pt): void
}

/** Part of the camera frame that maps to the whole canvas (keeps edges reachable). */
const ACTIVE = { x0: 0.14, x1: 0.86, y0: 0.1, y1: 0.78 }
const LOST_MS = 220
const PINCH_COMMIT_MS = 110
const PINCH_COMMIT_PX = 18
const DOUBLE_TAP_MS = 520
const DOUBLE_TAP_PX = 70

export const GESTURE_LABEL: Record<RawGesture, string> = {
  pinch: 'Pinch',
  peace: 'Pan',
  palm: 'Palm',
  point: 'Point',
  none: 'Hand',
}

export class GestureController {
  /** called only when the active gesture (or a one-off event like "Select") changes */
  onGesture?: (label: string) => void
  palmWriting = true

  private stab = new GestureStabilizer()
  private cursorFilter = new OneEuro2D(1.2, 0.012)
  private panFilter = new OneEuro2D(1.0, 0.01)
  private lastT = 0
  private lastSeen = 0
  private active: RawGesture = 'none'

  // pinch / palm drawing session
  private session: { committed: boolean; t0: number; pending: Pt[] } | null = null
  private prevPan: Pt | null = null
  private lastTap: { t: number; p: Pt } | null = null

  constructor(private target: GestureTarget) {}

  /** Feed one tracking result (or null when no hand is visible). */
  update(frame: HandFrame | null, t: number) {
    if (!frame) {
      if (this.active !== 'none' && t - this.lastSeen > LOST_MS) this.releaseAll()
      return
    }
    if (t - this.lastSeen > 350) {
      this.cursorFilter.reset()
      this.panFilter.reset()
    }
    const dt = Math.min(0.2, Math.max(1 / 120, (t - this.lastT) / 1000))
    this.lastT = t
    this.lastSeen = t

    const { gesture } = classify(frame, this.stab.stable === 'pinch')
    const prev = this.stab.stable
    const g = this.stab.update(gesture)

    const tip = this.toScreen(frame.lm[8])
    const cur = this.cursorFilter.filter(tip.x, tip.y, dt)

    if (g !== prev) {
      this.exit(prev, t, cur)
      this.enter(g, t, cur)
      this.active = g
      this.onGesture?.(GESTURE_LABEL[g])
    }
    this.frame(g, t, cur, frame, dt)
  }

  releaseAll() {
    this.exit(this.active, performance.now(), null)
    this.active = 'none'
    this.stab.reset()
    this.target.setCursor(null)
    this.onGesture?.('No hand')
  }

  private toScreen(l: Landmark): Pt {
    const { w, h } = this.target.size
    const nx = (l.x - ACTIVE.x0) / (ACTIVE.x1 - ACTIVE.x0)
    const ny = (l.y - ACTIVE.y0) / (ACTIVE.y1 - ACTIVE.y0)
    // the camera is mirrored so that moving your hand right moves the cursor right
    return { x: Math.min(w, Math.max(0, (1 - nx) * w)), y: Math.min(h, Math.max(0, ny * h)) }
  }

  private writes(g: RawGesture) {
    return g === 'pinch' || (g === 'palm' && this.palmWriting)
  }

  private enter(g: RawGesture, t: number, cur: Pt) {
    if (g === 'pinch') this.session = { committed: false, t0: t, pending: [cur] }
    else if (g === 'palm' && this.palmWriting) {
      this.target.pointerDown(cur)
      this.session = { committed: true, t0: t, pending: [] }
    } else if (g === 'peace') this.prevPan = null
  }

  private exit(g: RawGesture, t: number, cur: Pt | null) {
    if (this.writes(g) && this.session) {
      const s = this.session
      this.session = null
      if (s.committed) this.target.pointerUp(1)
      else if (g === 'pinch' && cur) this.tapped(cur, t)
    }
    if (g === 'peace') this.prevPan = null
  }

  private tapped(p: Pt, t: number) {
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

  private frame(g: RawGesture, t: number, cur: Pt, f: HandFrame, dt: number) {
    switch (g) {
      case 'pinch':
      case 'palm': {
        if (!this.writes(g) || !this.session) {
          this.target.setCursor(cur, 'hover')
          return
        }
        const s = this.session
        if (!s.committed) {
          s.pending.push(cur)
          const start = s.pending[0]
          if (t - s.t0 >= PINCH_COMMIT_MS || Math.hypot(cur.x - start.x, cur.y - start.y) > PINCH_COMMIT_PX) {
            this.target.pointerDown(start)
            for (let i = 1; i < s.pending.length; i++) this.target.pointerMove(s.pending[i])
            s.pending = []
            s.committed = true
          }
        } else this.target.pointerMove(cur)
        this.target.setCursor(cur, 'down')
        return
      }
      case 'peace': {
        const a = this.toScreen(f.lm[8])
        const b = this.toScreen(f.lm[12])
        const mid = this.panFilter.filter((a.x + b.x) / 2, (a.y + b.y) / 2, dt)
        if (this.prevPan) this.target.panBy(mid.x - this.prevPan.x, mid.y - this.prevPan.y)
        this.prevPan = mid
        this.target.setCursor(mid, 'pan')
        return
      }
      case 'point':
        this.target.setCursor(cur, 'hover')
        return
      case 'none':
        this.target.setCursor(null)
    }
  }
}
