export interface Observation {
  /** performance.now() timestamp at which the detection became available */
  t: number
  x: number
  y: number
}

export interface Sample {
  x: number
  y: number
  /** age of the newest real observation, not of the interpolated point */
  age: number
  /** true when the position came from extrapolation rather than between observations */
  extrapolated: boolean
}

const MAX_EXTRAP_MS = 30
const MAX_SPEED_PX_MS = 2.5
const MAX_OBSERVATIONS = 12

/**
 * Timestamped landmark buffer for the cursor renderer.
 *
 * This does not create detections and is never counted as tracking FPS. It only
 * resamples real observations in time so a 30 Hz tracker can drive a 60 Hz cursor.
 * Extrapolation is short, speed-limited and damped; once observations are older
 * than `staleMs` the caller must stop drawing and dim the cursor.
 */
export class ObservationBuffer {
  private items: Observation[] = []

  get size() {
    return this.items.length
  }

  get newest(): Observation | null {
    return this.items[this.items.length - 1] ?? null
  }

  push(t: number, x: number, y: number) {
    const last = this.newest
    if (last && t <= last.t) {
      // A late/out-of-order frame replaces the newest sample rather than jittering.
      last.x = x
      last.y = y
      return
    }
    this.items.push({ t, x, y })
    if (this.items.length > MAX_OBSERVATIONS) this.items.shift()
  }

  clear() {
    this.items.length = 0
  }

  /** Age of the newest real observation. Infinity when there is none. */
  age(now: number) {
    const last = this.newest
    return last ? now - last.t : Infinity
  }

  stale(now: number, maxAge = 250) {
    return this.age(now) > maxAge
  }

  /**
   * Sample at `now - delay`. `delay` of one display frame keeps the cursor
   * deliberately one frame behind the newest detection, which avoids the visual
   * step caused by waiting for the next 30 Hz observation.
   */
  sample(now: number, delay = 0): Sample | null {
    const a = this.items
    if (!a.length) return null
    const newest = a[a.length - 1]
    const age = Math.max(0, now - newest.t)
    const target = now - delay

    if (target >= newest.t) {
      const prev = a[a.length - 2] ?? null
      const dt = newest.t - (prev?.t ?? newest.t - 16)
      if (!prev || dt < 8) return { x: newest.x, y: newest.y, age, extrapolated: false }
      const vx = Math.max(-MAX_SPEED_PX_MS, Math.min(MAX_SPEED_PX_MS, (newest.x - prev.x) / dt))
      const vy = Math.max(-MAX_SPEED_PX_MS, Math.min(MAX_SPEED_PX_MS, (newest.y - prev.y) / dt))
      const ahead = Math.min(MAX_EXTRAP_MS, Math.max(0, target - newest.t))
      // 0.4 damping: a hand that stops does not sail past its final position.
      return {
        x: newest.x + vx * ahead * 0.4,
        y: newest.y + vy * ahead * 0.4,
        age,
        extrapolated: ahead > 0,
      }
    }

    if (target <= a[0].t) {
      return { x: a[0].x, y: a[0].y, age, extrapolated: false }
    }

    let i = a.length - 2
    while (i > 0 && a[i].t > target) i--
    const p1 = a[i]
    const p2 = a[i + 1]
    const span = Math.max(1, p2.t - p1.t)
    const u = Math.max(0, Math.min(1, (target - p1.t) / span))
    const before = a[i - 1] ?? p1
    const after = a[i + 2] ?? p2

    // Monotone cubic Hermite: tangents are limited to three times the segment
    // delta (Fritsch–Carlson). A noisy sample can therefore no longer make the
    // cursor — and the ink drawn from these same samples — overshoot and wobble.
    const dx = p2.x - p1.x
    const dy = p2.y - p1.y
    const monotone = (m: number, delta: number) =>
      delta === 0 ? 0 : Math.sign(delta) * Math.min(Math.abs(m), 3 * Math.abs(delta))
    const m1 = monotone(((p2.x - before.x) / Math.max(1, p2.t - before.t)) * span, dx)
    const m2 = monotone(((after.x - p1.x) / Math.max(1, after.t - p1.t)) * span, dx)
    const n1 = monotone(((p2.y - before.y) / Math.max(1, p2.t - before.t)) * span, dy)
    const n2 = monotone(((after.y - p1.y) / Math.max(1, after.t - p1.t)) * span, dy)
    const u2 = u * u
    const u3 = u2 * u
    const h00 = 2 * u3 - 3 * u2 + 1
    const h10 = u3 - 2 * u2 + u
    const h01 = -2 * u3 + 3 * u2
    const h11 = u3 - u2
    return {
      x: h00 * p1.x + h10 * m1 + h01 * p2.x + h11 * m2,
      y: h00 * p1.y + h10 * n1 + h01 * p2.y + h11 * n2,
      age,
      extrapolated: false,
    }
  }
}
