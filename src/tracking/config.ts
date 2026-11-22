export type Quality = 'high' | 'balanced' | 'performance'
export type PerfMode = 'quality' | 'balanced' | 'performance'

export interface TrackingConfig {
  /** 'auto' keeps one-hand tracking (fastest). Choosing a hand enables two-hand detection. */
  dominantHand: 'auto' | 'left' | 'right'
  mirrored: boolean
  /**
   * Cursor speed, 0.2 (slow/precise) … 1 (full calibrated reach).
   * Lower values expand the effective camera region, so the dot moves less for
   * the same hand movement while the full screen stays reachable.
   */
  sensitivity: number
  /** Hover a UI control briefly to activate it, without pinching. */
  dwellClick: boolean
  /** Per-user thumb–index thresholds, learned in calibration. */
  pinchEnter: number
  pinchExit: number
  pinchCalibrated: boolean
  /** Reduce decorative motion independently of the OS setting. */
  reduceMotion: boolean
  /** normalised camera region that maps to the full canvas */
  bounds: { x0: number; x1: number; y0: number; y1: number }
  /** One-Euro filter for the cursor: lower minCutoff = less jitter, higher beta = more responsive */
  minCutoff: number
  beta: number
  /** 0 = precise/lively pen, 100 = maximum writing stability. */
  writingStability: number
  palmWriting: boolean
  doubleThumb: boolean
  doubleThumbThreshold: number
  /** multiplier on the frames a new pose must survive */
  gestureStability: number
  quality: Quality
  /** Visual/canvas budget. Camera resolution is controlled by `quality`. */
  perfMode: PerfMode
  adaptive: boolean
  showLandmarks: boolean
}

export const DEFAULT_TRACKING_CONFIG: TrackingConfig = {
  dominantHand: 'auto',
  mirrored: true,
  sensitivity: 0.5,
  dwellClick: true,
  pinchEnter: 0.35,
  pinchExit: 0.45,
  pinchCalibrated: false,
  reduceMotion: false,
  bounds: { x0: 0.14, x1: 0.86, y0: 0.1, y1: 0.78 },
  minCutoff: 1.2,
  beta: 0.012,
  writingStability: 70,
  palmWriting: false,
  doubleThumb: true,
  doubleThumbThreshold: 0.72,
  gestureStability: 1,
  quality: 'high',
  perfMode: 'quality',
  adaptive: true,
  showLandmarks: true,
}

const clampPinch = (v: number | undefined, fallback: number, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback

/** A reach region narrower than this amplifies tiny hand movements into screen-wide jumps. */
export const MIN_BOUNDS_SPAN = { x: 0.45, y: 0.4 }

/** Keep calibrated bounds ordered and wide enough that the cursor gain stays sane. */
export function normaliseBounds(b: TrackingConfig['bounds']): TrackingConfig['bounds'] {
  const c01 = (v: number) => Math.max(0, Math.min(1, v))
  let x0 = c01(b.x0), x1 = c01(b.x1), y0 = c01(b.y0), y1 = c01(b.y1)
  if (x1 < x0) { const t = x0; x0 = x1; x1 = t }
  if (y1 < y0) { const t = y0; y0 = y1; y1 = t }
  const fit = (a: number, z: number, min: number) => {
    const span = Math.min(1, Math.max(min, z - a))
    const lo = Math.max(0, Math.min(1 - span, (a + z) / 2 - span / 2))
    return [lo, lo + span] as const
  }
  const x = fit(x0, x1, MIN_BOUNDS_SPAN.x)
  const y = fit(y0, y1, MIN_BOUNDS_SPAN.y)
  return { x0: x[0], x1: x[1], y0: y[0], y1: y[1] }
}

const KEY = 'airboard.tracking.v1'

export function loadTrackingConfig(): TrackingConfig {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...DEFAULT_TRACKING_CONFIG }
    const parsed = JSON.parse(raw) as Partial<TrackingConfig>
    // Old configs used the same field as a >1 speed multiplier. A legacy value
    // above 1 meant "faster", so migrate it to the new slow default instead of
    // the new maximum — otherwise a saved speed setting would still feel runaway.
    const legacy = typeof parsed.sensitivity === 'number' && Number.isFinite(parsed.sensitivity)
      ? parsed.sensitivity
      : DEFAULT_TRACKING_CONFIG.sensitivity
    const speed = legacy > 1 ? DEFAULT_TRACKING_CONFIG.sensitivity : Math.max(0.2, Math.min(1, legacy))
    return {
      ...DEFAULT_TRACKING_CONFIG,
      ...parsed,
      sensitivity: speed,
      // The old Responsiveness slider started at 0.2 while the safe cursor
      // default is 0.012. A saved 0.2+ value passes nearly all landmark noise
      // into the stroke, so clamp imported configurations to a sane range.
      beta: clampPinch(parsed.beta, DEFAULT_TRACKING_CONFIG.beta, 0.0005, 0.05),
      writingStability: clampPinch(parsed.writingStability, DEFAULT_TRACKING_CONFIG.writingStability, 0, 100),
      minCutoff: clampPinch(parsed.minCutoff, DEFAULT_TRACKING_CONFIG.minCutoff, 0.3, 3),
      dwellClick: parsed.dwellClick ?? DEFAULT_TRACKING_CONFIG.dwellClick,
      reduceMotion: parsed.reduceMotion ?? DEFAULT_TRACKING_CONFIG.reduceMotion,
      pinchEnter: clampPinch(parsed.pinchEnter, DEFAULT_TRACKING_CONFIG.pinchEnter, 0.08, 0.9),
      pinchExit: clampPinch(
        parsed.pinchExit,
        DEFAULT_TRACKING_CONFIG.pinchExit,
        clampPinch(parsed.pinchEnter, DEFAULT_TRACKING_CONFIG.pinchEnter, 0.08, 0.9) + 0.05,
        1.5,
      ),
      pinchCalibrated: parsed.pinchCalibrated ?? false,
      bounds: normaliseBounds({ ...DEFAULT_TRACKING_CONFIG.bounds, ...(parsed.bounds ?? {}) }),
    }
  } catch {
    return { ...DEFAULT_TRACKING_CONFIG }
  }
}

export function saveTrackingConfig(c: TrackingConfig) {
  try {
    localStorage.setItem(KEY, JSON.stringify(c))
  } catch {
    /* storage may be disabled – tracking still works without persistence */
  }
}

export const QUALITY_WIDTH: Record<Quality, number> = {
  high: 640,
  balanced: 480,
  performance: 360,
}

export const QUALITY_LABEL: Record<Quality, string> = {
  high: '640 × 480',
  balanced: '480 × 360',
  performance: '360 × 270',
}
