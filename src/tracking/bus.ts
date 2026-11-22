import type { HandFrame } from './gestures'
import type { TrackerStatus } from './HandTracker'

/**
 * Tiny non-React event hub. High-frequency tracking data (landmarks, FPS, gesture)
 * flows through here straight into DOM refs / canvases, so React never re-renders per frame.
 * `emitFrame` fans out to the legacy single handler plus any subscribers.
 */
type FrameFn = (f: HandFrame | null) => void
const frameListeners = new Set<FrameFn>()

export const bus: {
  frame: FrameFn | null
  stats: ((fps: number, ms: number, delegate: string) => void) | null
  status: ((s: TrackerStatus, detail?: string) => void) | null
  gesture: ((label: string) => void) | null
  state: ((state: string, score: number) => void) | null
  emitFrame: (f: HandFrame | null) => void
  onFrame: (fn: FrameFn) => () => void
} = {
  frame: null,
  stats: null,
  status: null,
  gesture: null,
  state: null,
  emitFrame: (f) => {
    bus.frame?.(f)
    for (const l of frameListeners) l(f)
  },
  onFrame: (fn) => {
    frameListeners.add(fn)
    return () => frameListeners.delete(fn)
  },
}
