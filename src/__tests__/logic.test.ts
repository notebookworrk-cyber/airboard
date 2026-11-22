import { describe, expect, it } from 'vitest'
import { bboxOf, eraseFromStroke, scaleObj, translateObj } from '../engine/geometry'
import type { StrokeObj } from '../engine/types'
import { classify, GestureStabilizer, type HandFrame } from '../tracking/gestures'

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
