import { describe, expect, it } from 'vitest'
import { bboxOf, eraseFromStroke, scaleObj, translateObj } from '../engine/geometry'
import type { StrokeObj } from '../engine/types'
import { normaliseBounds } from '../tracking/config'
import { calibratePinch, classify, GestureStabilizer, reachRegion, type HandFrame } from '../tracking/gestures'
import { ObservationBuffer } from '../tracking/interpolate'
import { InkStabilizer } from '../tracking/smoothing'

const P = (x: number, y: number) => ({ x, y, z: 0 })

/** 21 landmarks: an open palm with a configurable thumb position. */
function hand(thumbX: number, thumbY: number, middleExtended = true): HandFrame {
  const lm = new Array(21).fill(0).map(() => P(0.5, 0.65))
  lm[0] = P(0.5, 0.75)
  lm[1] = P(0.44, 0.7)
  lm[2] = P(0.4, 0.67)
  lm[3] = P(0.37, 0.63)
  lm[4] = P(thumbX, thumbY)
  lm[5] = P(0.46, 0.56)
  lm[6] = P(0.46, 0.45)
  lm[7] = P(0.46, 0.38)
  lm[8] = P(0.46, 0.3)
  lm[9] = P(0.52, 0.56)
  lm[10] = P(0.52, middleExtended ? 0.45 : 0.6)
  lm[11] = P(0.52, middleExtended ? 0.38 : 0.64)
  lm[12] = P(0.52, middleExtended ? 0.3 : 0.68)
  // ring and pinky folded down toward the wrist
  lm[13] = P(0.57, 0.58)
  lm[14] = P(0.58, 0.62)
  lm[15] = P(0.59, 0.65)
  lm[16] = P(0.6, 0.68)
  lm[17] = P(0.62, 0.6)
  lm[18] = P(0.63, 0.64)
  lm[19] = P(0.64, 0.67)
  lm[20] = P(0.65, 0.7)
  return { lm, vw: 640, vh: 480, score: 0.95, handedness: 'Right', t: 0 }
}

const stroke = (): StrokeObj => ({
  type: 'stroke',
  id: 's1',
  rot: 0,
  locked: false,
  group: null,
  tool: 'pen',
  color: '#000',
  width: 4,
  opacity: 1,
  pts: [0, 0, 10, 0, 20, 0, 30, 0, 40, 0],
})

describe('gesture classification', () => {
  it('recognises a pinch from thumb–index distance', () => {
    expect(classify(hand(0.46, 0.3), false).gesture).toBe('pinch')
  })

  it('does not report a pinch once the thumb is away', () => {
    expect(classify(hand(0.3, 0.5), true).gesture).not.toBe('pinch')
  })

  it('reports a point for a single extended index finger', () => {
    expect(classify(hand(0.3, 0.5, false), false).gesture).toBe('point')
  })
})

describe('gesture stabiliser', () => {
  it('requires several consecutive frames before switching', () => {
    const s = new GestureStabilizer(1)
    expect(s.update('pinch')).toBe('none')
    expect(s.update('pinch')).toBe('pinch')
    expect(s.update('pinch')).toBe('pinch')
  })

  it('resets to none after tracking loss', () => {
    const s = new GestureStabilizer()
    s.update('pinch')
    s.update('pinch')
    s.reset()
    expect(s.stable).toBe('none')
  })
})

describe('pinch calibration', () => {
  it('learns thresholds between a person’s closed and open pinch', () => {
    const ratios = Array.from({ length: 60 }, (_, i) => (i < 30 ? 0.2 + (i % 3) * 0.01 : 0.62 + (i % 3) * 0.01))
    const th = calibratePinch(ratios)!
    expect(th.enter).toBeGreaterThan(0.2)
    expect(th.enter).toBeLessThan(0.62)
    expect(th.exit).toBeGreaterThan(th.enter)
    expect(th.exit).toBeLessThanOrEqual(1.5)
  })

  it('refuses to calibrate a hand with no pinch/release spread', () => {
    expect(calibratePinch(Array.from({ length: 60 }, () => 0.3))).toBeNull()
    expect(calibratePinch([0.2, 0.8])).toBeNull()
  })

  it('honours custom thresholds in classification', () => {
    const handFrame = hand(0.47, 0.3)
    expect(classify(handFrame, false, { enter: 0.1, exit: 0.2 }).gesture).toBe('pinch')
    expect(classify(handFrame, false, { enter: 0.01, exit: 0.02 }).gesture).not.toBe('pinch')
  })
})

describe('timestamped cursor interpolation', () => {
  it('returns no sample before any observation', () => {
    const b = new ObservationBuffer()
    expect(b.sample(1000)).toBeNull()
    expect(b.stale(1000)).toBe(true)
  })

  it('interpolates between 30 Hz observations instead of jumping', () => {
    const b = new ObservationBuffer()
    b.push(1000, 100, 100)
    b.push(1034, 200, 100)
    const mid = b.sample(1017, 0)!
    expect(mid.x).toBeGreaterThan(100)
    expect(mid.x).toBeLessThan(200)
    expect(mid.extrapolated).toBe(false)
    expect(mid.age).toBe(0)
  })

  it('caps extrapolation to a short, damped interval', () => {
    const b = new ObservationBuffer()
    b.push(1000, 0, 0)
    b.push(1034, 100, 0)
    const far = b.sample(1200, 0)!
    expect(far.extrapolated).toBe(true)
    expect(far.x).toBeLessThan(200)
    expect(far.x).toBeGreaterThan(100)
  })

  it('goes stale so drawing can be stopped safely', () => {
    const b = new ObservationBuffer()
    b.push(1000, 50, 50)
    expect(b.stale(1249, 250)).toBe(false)
    expect(b.stale(1251, 250)).toBe(true)
    expect(b.age(1300)).toBe(300)
  })

  it('never counts interpolated samples as new observations', () => {
    const b = new ObservationBuffer()
    b.push(1000, 10, 10)
    b.push(1034, 40, 10)
    b.sample(1017)
    expect(b.size).toBe(2)
  })

  it('does not overshoot a noisy segment (monotone tangents)', () => {
    const b = new ObservationBuffer()
    b.push(1000, 100, 100)
    b.push(1034, 100, 100)
    b.push(1068, 140, 100)
    // A far-away following sample must not pull the interpolated dot past 140.
    b.push(1102, 1000, 100)
    for (let t = 1035; t < 1068; t += 3) {
      const s = b.sample(t, 0)!
      expect(s.x).toBeGreaterThanOrEqual(100)
      expect(s.x).toBeLessThanOrEqual(140)
    }
  })
})

describe('writing stabiliser', () => {
  // Deterministic pseudo-noise, ±5 screen px — about what 640×480 landmark
  // jitter becomes after the reach mapping is applied.
  const noise = (i: number) => ((Math.sin(i * 78.233) * 43758.5453) % 1) * 10

  it('cuts rest jitter by more than half', () => {
    const s = new InkStabilizer(70)
    const input: number[] = []
    const output: number[] = []
    for (let i = 0; i < 240; i++) {
      const raw = 600 + noise(i)
      const p = s.filterPoint(raw, 400, 1 / 30)
      if (i > 60) {
        input.push(raw - 600)
        output.push(p.x - 600)
      }
    }
    const rms = (a: number[]) => Math.sqrt(a.reduce((v, x) => v + x * x, 0) / a.length)
    expect(rms(output)).toBeLessThan(rms(input) * 0.4)
  })

  it('rejects a one-frame landmark spike without a kink', () => {
    const s = new InkStabilizer(70)
    let max = 0
    for (let i = 0; i < 60; i++) {
      const raw = i === 40 ? 640 : 300
      const p = s.filterPoint(raw, 300, 1 / 30)
      if (i > 42) max = Math.max(max, Math.abs(p.x - 300))
    }
    expect(max).toBeLessThan(6)
    expect(s.takeSpikes()).toBeGreaterThan(0)
  })

  it('still follows a steady writing motion', () => {
    const s = new InkStabilizer(70)
    let last = 0
    for (let i = 0; i < 60; i++) last = s.filterPoint(200 + i * 6, 300, 1 / 30).x
    const expected = 200 + 59 * 6
    expect(last).toBeGreaterThan(expected - 25)
    expect(last).toBeLessThan(expected + 8)
  })
})

describe('cursor mapping', () => {
  it('lower speed reduces gain without losing reach', () => {
    const bounds = { x0: 0.14, x1: 0.86, y0: 0.1, y1: 0.78 }
    const fast = reachRegion(bounds, 1)
    const slow = reachRegion(bounds, 0.2)
    expect(slow.gainX).toBeLessThan(fast.gainX)
    expect(slow.gainY).toBeLessThan(fast.gainY)
    expect(slow.x0).toBe(0)
    expect(slow.x1).toBe(1)
    expect(slow.y0).toBe(0)
    expect(slow.y1).toBe(1)
  })

  it('a narrow calibration cannot produce a runaway gain', () => {
    const bounds = normaliseBounds({ x0: 0.46, x1: 0.54, y0: 0.45, y1: 0.55 })
    expect(bounds.x1 - bounds.x0).toBeCloseTo(0.45)
    expect(bounds.y1 - bounds.y0).toBeCloseTo(0.4)
    expect(reachRegion(bounds, 1).gainX).toBeLessThanOrEqual(2.3)
  })

  it('a legacy speed above the new maximum is clamped', () => {
    const bounds = { x0: 0.14, x1: 0.86, y0: 0.1, y1: 0.78 }
    expect(reachRegion(bounds, 2.5).gainX).toBe(reachRegion(bounds, 1).gainX)
  })
})

describe('stroke geometry', () => {
  it('cuts out the erased middle and keeps both ends', () => {
    const pieces = eraseFromStroke(stroke(), { x: 15, y: -2 }, { x: 25, y: 2 }, 3, (() => {
      let n = 0
      return () => `p${n++}`
    })())
    expect(pieces).not.toBeNull()
    expect(pieces!.length).toBe(2)
    expect(pieces![0].pts[0]).toBe(0)
    expect(pieces![1].pts[pieces![1].pts.length - 2]).toBe(40)
  })

  it('scales a stroke about its centre', () => {
    const s = stroke()
    const scaled = scaleObj(s, 2, 1) as StrokeObj
    expect(scaled.pts[scaled.pts.length - 2] - scaled.pts[0]).toBe(80)
    expect(bboxOf(scaled).w).toBeGreaterThan(80)
  })

  it('translation preserves rotation and group', () => {
    const s = { ...stroke(), rot: 0.4, group: 'g1' }
    const moved = translateObj(s, 5, -5) as StrokeObj
    expect(moved.rot).toBeCloseTo(0.4)
    expect(moved.group).toBe('g1')
    expect(moved.pts[0]).toBe(5)
  })
})
