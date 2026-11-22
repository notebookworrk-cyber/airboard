import type { HandFrame } from './gestures'
import type { TrackerStatus } from './HandTracker'

/**
 * Tiny non-React event hub. High-frequency tracking data (landmarks, FPS, gesture)
 * flows through here straight into DOM refs / canvases, so React never re-renders per frame.
 */
export const bus: {
  frame: ((f: HandFrame | null) => void) | null
  stats: ((fps: number, ms: number, delegate: string) => void) | null
  status: ((s: TrackerStatus, detail?: string) => void) | null
  gesture: ((label: string) => void) | null
} = { frame: null, stats: null, status: null, gesture: null }
