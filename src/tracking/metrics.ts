import type { Quality } from './config'

export interface MetricsSnapshot {
  cameraFps: number
  trackFps: number
  renderFps: number
  inferMs: number
  inferP95: number
  dropped: number
  cursorLatency: number
  confidence: number
  gesture: string
  state: string
  delegate: string
  quality: Quality
  busyPct: number
  heapMB: number | null
}

/**
 * All numbers here come from real counters. `cursorLatency` is an estimate of the
 * landmark→cursor pipeline delay, not an end-to-end display measurement, and the UI
 * labels it as such. Browser JS has no true CPU%, so `busyPct` is derived from the
 * Long Tasks API and labelled as an estimate too.
 */
class Metrics {
  private windowStart = performance.now()
  private cameraFrames = 0
  private trackFrames = 0
  private renderFrames = 0
  private droppedFrames = 0
  private infer: number[] = []
  private latency = 0
  private longTaskMs = 0
  private confidence = 0
  private gesture = '—'
  private state = 'SEARCHING'
  private delegate = '—'
  private quality: Quality = 'high'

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
  markInference(ms: number) {
    this.trackFrames++
    this.infer.push(ms)
    if (this.infer.length > 240) this.infer.shift()
  }
  markRender() {
    this.renderFrames++
  }
  markCursorLatency(ms: number) {
    this.latency = this.latency ? this.latency * 0.85 + ms * 0.15 : ms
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

  snapshot(): MetricsSnapshot {
    const now = performance.now()
    const secs = Math.max(0.001, (now - this.windowStart) / 1000)
    const sorted = [...this.infer].sort((a, b) => a - b)
    const avg = this.infer.length ? this.infer.reduce((a, b) => a + b, 0) / this.infer.length : 0
    const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0
    const out: MetricsSnapshot = {
      cameraFps: this.cameraFrames / secs,
      trackFps: this.trackFrames / secs,
      renderFps: this.renderFrames / secs,
      inferMs: avg,
      inferP95: p95,
      dropped: this.droppedFrames,
      cursorLatency: this.latency,
      confidence: this.confidence,
      gesture: this.gesture,
      state: this.state,
      delegate: this.delegate,
      quality: this.quality,
      busyPct: Math.min(100, (this.longTaskMs / (secs * 1000)) * 100),
      heapMB: null,
    }
    const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
    if (mem) out.heapMB = mem.usedJSHeapSize / (1024 * 1024)
    this.windowStart = now
    this.cameraFrames = 0
    this.trackFrames = 0
    this.renderFrames = 0
    this.droppedFrames = 0
    this.longTaskMs = 0
    return out
  }
}

export const metrics = new Metrics()
