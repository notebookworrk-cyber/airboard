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
