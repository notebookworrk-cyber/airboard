/**
 * One Euro filter: strong smoothing when the hand is still (kills jitter),
 * light smoothing when it moves fast (keeps latency low).
 * https://gery.casiez.net/1euro/
 */
class LowPass {
  private y: number | null = null
  filter(x: number, alpha: number) {
    this.y = this.y === null ? x : alpha * x + (1 - alpha) * this.y
    return this.y
  }
  last() {
    return this.y
  }
  reset() {
    this.y = null
  }
}

const alphaFor = (cutoff: number, dt: number) => {
  const tau = 1 / (2 * Math.PI * cutoff)
  return 1 / (1 + tau / dt)
}

export class OneEuro {
  private x = new LowPass()
  private dx = new LowPass()
  private prev: number | null = null

  constructor(
    private minCutoff = 1.2,
    private beta = 0.012,
    private dCutoff = 1.0,
  ) {}

  reconfigure(minCutoff: number, beta: number) {
    this.minCutoff = minCutoff
    this.beta = beta
    this.reset()
  }

  filter(value: number, dt: number) {
    const rate = this.prev === null ? 0 : (value - this.prev) / dt
    this.prev = value
    const edx = this.dx.filter(rate, alphaFor(this.dCutoff, dt))
    const cutoff = this.minCutoff + this.beta * Math.abs(edx)
    return this.x.filter(value, alphaFor(cutoff, dt))
  }

  reset() {
    this.x.reset()
    this.dx.reset()
    this.prev = null
  }
}

export class OneEuro2D {
  private fx: OneEuro
  private fy: OneEuro
  constructor(minCutoff?: number, beta?: number) {
    this.fx = new OneEuro(minCutoff, beta)
    this.fy = new OneEuro(minCutoff, beta)
  }

  reconfigure(minCutoff: number, beta: number) {
    this.fx.reconfigure(minCutoff, beta)
    this.fy.reconfigure(minCutoff, beta)
  }
  filter(x: number, y: number, dt: number) {
    return { x: this.fx.filter(x, dt), y: this.fy.filter(y, dt) }
  }
  reset() {
    this.fx.reset()
    this.fy.reset()
  }
}

/* ───────────────────────── writing stabiliser ─────────────────────────
 * Aiming and inking are different jobs. The cursor needs to feel immediate;
 * the pen needs to ignore the 4–11 px of landmark noise that the reach mapping
 * amplifies. One-Euro's beta deliberately opens the filter with speed, which
 * is exactly backwards for handwriting: when the hand moves, noise poured into
 * the stroke. This second filter keeps a low cutoff at writing speed, gates
 * one-frame landmark spikes, holds still through a small deadband, and adds a
 * short velocity prediction to recover the latency the smoothing costs.
 */

export interface InkTuning {
  minCutoff: number
  beta: number
  deadbandPx: number
  predictMs: number
}

export function inkTuning(stability: number): InkTuning {
  const s = Math.max(0, Math.min(100, stability)) / 100
  return {
    minCutoff: 2.2 - 1.6 * s,
    beta: 0.0004 + 0.006 * (1 - s) * (1 - s),
    deadbandPx: 0.2 + 1.8 * s,
    predictMs: 8 + 20 * s,
  }
}

export class InkStabilizer {
  private filter = new OneEuro2D()
  private base: { x: number; y: number } | null = null
  private rawPrev: { x: number; y: number } | null = null
  private vx = 0
  private vy = 0
  private sigma = 0
  private spikeCount = 0
  private dtSmooth = 1 / 30
  private tune = inkTuning(70)

  constructor(stability = 70) {
    this.reconfigure(stability)
  }

  reconfigure(stability: number) {
    this.tune = inkTuning(stability)
    this.filter.reconfigure(this.tune.minCutoff, this.tune.beta)
  }

  reset() {
    this.filter.reset()
    this.base = null
    this.rawPrev = null
    this.vx = 0
    this.vy = 0
    this.sigma = 0
  }

  /** Rest-level output noise in screen pixels, and gated spikes since last read. */
  get restJitterPx() {
    return this.sigma
  }
  takeSpikes() {
    const n = this.spikeCount
    this.spikeCount = 0
    return n
  }

  /** Smoothed screen point, advanced one real detection at a time. */
  filterPoint(x: number, y: number, dt: number) {
    const d = Number.isFinite(dt) ? Math.max(1 / 60, Math.min(0.1, dt)) : 1 / 30
    // A varying dt changes One-Euro's alpha every frame, which is itself a
    // visible wobble at 15–25 fps. Damp it before feeding the filter.
    this.dtSmooth = this.dtSmooth * 0.6 + d * 0.4
    const step = this.dtSmooth

    if (!this.base || !this.rawPrev) {
      this.base = { x, y }
      this.rawPrev = { x, y }
      this.filter.filter(x, y, step)
      return { x, y }
    }

    const speed = Math.hypot(this.vx, this.vy)
    // Innovation gate against the previous *raw* point, not against the
    // filtered point: a low-cutoff filter legitimately trails a moving hand,
    // and comparing against it would clamp the motion it is trying to follow.
    // The limit grows with hand speed so a genuine flick is never clipped.
    const limit = Math.max(18, 3 * speed * step + 12)
    const dx = x - this.rawPrev.x
    const dy = y - this.rawPrev.y
    const dist = Math.hypot(dx, dy)
    let ax = x
    let ay = y
    if (dist > limit) {
      // Snap to the trusted point. Clamping back toward the *raw* previous
      // sample would inject a second, opposite spike when the bad frame ends.
      ax = this.base.x
      ay = this.base.y
      this.spikeCount++
    }
    this.rawPrev = { x, y }

    const f = this.filter.filter(ax, ay, step)
    let bx = f.x
    let by = f.y
    const move = Math.hypot(bx - this.base.x, by - this.base.y)
    // Hysteresis: a still hand draws a still line instead of a fuzzy blob.
    if (move < this.tune.deadbandPx && speed < 90) {
      bx = this.base.x
      by = this.base.y
    }
    if (speed < 90) this.sigma = this.sigma * 0.85 + move * 0.15
    else this.sigma *= 0.94

    const nvx = (bx - this.base.x) / step
    const nvy = (by - this.base.y) / step
    this.vx = this.vx * 0.6 + nvx * 0.4
    this.vy = this.vy * 0.6 + nvy * 0.4
    this.base = { x: bx, y: by }

    // Short, damped prediction: the smoothing stays but the pen does not feel
    // like it is trailing the finger.
    const lead = (this.tune.predictMs / 1000) * 0.6
    return { x: bx + this.vx * lead, y: by + this.vy * lead }
  }
}
