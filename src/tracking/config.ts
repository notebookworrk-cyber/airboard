export type Quality = 'high' | 'balanced' | 'performance'
export type PerfMode = 'quality' | 'balanced' | 'performance'

export interface TrackingConfig {
  /** 'auto' keeps one-hand tracking (fastest). Choosing a hand enables two-hand detection. */
  dominantHand: 'auto' | 'left' | 'right'
  mirrored: boolean
  /** >1 = faster cursor for a given physical movement */
  sensitivity: number
  /** normalised camera region that maps to the full canvas */
  bounds: { x0: number; x1: number; y0: number; y1: number }
  /** One-Euro filter: lower minCutoff = less jitter, higher beta = more responsive */
  minCutoff: number
  beta: number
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
  sensitivity: 1,
  bounds: { x0: 0.14, x1: 0.86, y0: 0.1, y1: 0.78 },
  minCutoff: 1.2,
  beta: 0.012,
  palmWriting: false,
  doubleThumb: true,
  doubleThumbThreshold: 0.72,
  gestureStability: 1,
  quality: 'high',
  perfMode: 'quality',
  adaptive: true,
  showLandmarks: true,
}

const KEY = 'airboard.tracking.v1'

export function loadTrackingConfig(): TrackingConfig {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...DEFAULT_TRACKING_CONFIG }
    const parsed = JSON.parse(raw) as Partial<TrackingConfig>
    return {
      ...DEFAULT_TRACKING_CONFIG,
      ...parsed,
      bounds: { ...DEFAULT_TRACKING_CONFIG.bounds, ...(parsed.bounds ?? {}) },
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
