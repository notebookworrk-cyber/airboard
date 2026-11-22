import type { Obj, Pt, Rect, StrokeObj } from './types'

export const TEXT_FONT = '-apple-system, "SF Pro Text", Inter, system-ui, "Segoe UI", sans-serif'
export const textFont = (size: number) => `500 ${size}px ${TEXT_FONT}`
export const LINE_HEIGHT = 1.28

let measureCtx: CanvasRenderingContext2D | null = null
function getMeasureCtx() {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d')!
  return measureCtx
}

const bboxCache = new WeakMap<Obj, Rect>()

export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const l2 = dx * dx + dy * dy
  if (l2 === 0) return Math.hypot(p.x - a.x, p.y - a.y)
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

export function rectsIntersect(a: Rect, b: Rect) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y
}

export function rectContains(r: Rect, p: Pt, pad = 0) {
  return p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad
}

export function unionRects(rects: Rect[]): Rect | null {
  if (!rects.length) return null
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (const r of rects) {
    x1 = Math.min(x1, r.x)
    y1 = Math.min(y1, r.y)
    x2 = Math.max(x2, r.x + r.w)
    y2 = Math.max(y2, r.y + r.h)
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

export function textMetrics(text: string, size: number) {
  const ctx = getMeasureCtx()
  ctx.font = textFont(size)
  const lines = text.split('\n')
  let w = 0
  for (const l of lines) w = Math.max(w, ctx.measureText(l || ' ').width)
  return { w, h: lines.length * size * LINE_HEIGHT, lines }
}

/** Bounding box before rotation. */
export function rawBBox(o: Obj): Rect {
  switch (o.type) {
    case 'stroke': {
      let x1 = Infinity
      let y1 = Infinity
      let x2 = -Infinity
      let y2 = -Infinity
      for (let i = 0; i < o.pts.length; i += 2) {
        const x = o.pts[i]
        const y = o.pts[i + 1]
        if (x < x1) x1 = x
        if (x > x2) x2 = x
        if (y < y1) y1 = y
        if (y > y2) y2 = y
      }
      if (!Number.isFinite(x1)) return { x: 0, y: 0, w: 0, h: 0 }
      const pad = strokeWidthOf(o) / 2 + 1
      return { x: x1 - pad, y: y1 - pad, w: x2 - x1 + pad * 2, h: y2 - y1 + pad * 2 }
    }
    case 'text': {
      const m = textMetrics(o.text, o.size)
      return { x: o.x, y: o.y, w: m.w, h: m.h }
    }
    case 'sticky':
      return { x: o.x, y: o.y, w: o.w, h: o.h }
    case 'image':
      return { x: o.x, y: o.y, w: o.w, h: o.h }
    default: {
      const pad = o.width / 2 + (o.type === 'arrow' || o.type === 'connector' ? o.width * 2.5 : 1)
      const x = Math.min(o.x1, o.x2)
      const y = Math.min(o.y1, o.y2)
      return { x: x - pad, y: y - pad, w: Math.abs(o.x2 - o.x1) + pad * 2, h: Math.abs(o.y2 - o.y1) + pad * 2 }
    }
  }
}

export function objectCenter(o: Obj): Pt {
  const r = rawBBox(o)
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 }
}

/** Rotate a world point into the object's unrotated local space. */
export function toLocal(o: Obj, p: Pt): Pt {
  const c = objectCenter(o)
  const s = Math.sin(-o.rot || 0)
  const co = Math.cos(-o.rot || 0)
  const dx = p.x - c.x
  const dy = p.y - c.y
  return { x: c.x + dx * co - dy * s, y: c.y + dx * s + dy * co }
}

export function toWorld(o: Obj, p: Pt): Pt {
  const c = objectCenter(o)
  const s = Math.sin(o.rot || 0)
  const co = Math.cos(o.rot || 0)
  const dx = p.x - c.x
  const dy = p.y - c.y
  return { x: c.x + dx * co - dy * s, y: c.y + dx * s + dy * co }
}

/** Axis-aligned bounding box of the rotated object. */
export function bboxOf(o: Obj): Rect {
  const cached = bboxCache.get(o)
  if (cached) return cached
  const r = rawBBox(o)
  if (!o.rot) {
    bboxCache.set(o, r)
    return r
  }
  const c = { x: r.x + r.w / 2, y: r.y + r.h / 2 }
  const co = Math.abs(Math.cos(o.rot))
  const si = Math.abs(Math.sin(o.rot))
  const w = r.w * co + r.h * si
  const h = r.w * si + r.h * co
  const out = { x: c.x - w / 2, y: c.y - h / 2, w, h }
  bboxCache.set(o, out)
  return out
}

/** Effective stroke width taking the tool's character into account. */
export function strokeWidthOf(o: StrokeObj) {
  return o.width
}

export function hitTest(o: Obj, worldP: Pt, tol: number): boolean {
  const p = toLocal(o, worldP)
  const bb = rawBBox(o)
  if (!rectContains(bb, p, tol)) return false
  switch (o.type) {
    case 'stroke': {
      const r = strokeWidthOf(o) / 2 + tol
      const pts = o.pts
      if (pts.length <= 2) return Math.hypot(p.x - pts[0], p.y - pts[1]) <= r
      for (let i = 0; i < pts.length - 2; i += 2) {
        if (distToSegment(p, { x: pts[i], y: pts[i + 1] }, { x: pts[i + 2], y: pts[i + 3] }) <= r) return true
      }
      return false
    }
    case 'text':
    case 'sticky':
    case 'image':
      return true
    case 'line':
    case 'arrow':
    case 'connector':
      return distToSegment(p, { x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }) <= o.width / 2 + tol
    case 'rect':
    case 'roundRect': {
      const x1 = Math.min(o.x1, o.x2)
      const x2 = Math.max(o.x1, o.x2)
      const y1 = Math.min(o.y1, o.y2)
      const y2 = Math.max(o.y2, o.y1)
      const r = o.width / 2 + tol
      return (
        distToSegment(p, { x: x1, y: y1 }, { x: x2, y: y1 }) <= r ||
        distToSegment(p, { x: x2, y: y1 }, { x: x2, y: y2 }) <= r ||
        distToSegment(p, { x: x2, y: y2 }, { x: x1, y: y2 }) <= r ||
        distToSegment(p, { x: x1, y: y2 }, { x: x1, y: y1 }) <= r ||
        (o.fill != null && rectContains({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 }, p))
      )
    }
    case 'ellipse':
    case 'triangle':
    case 'polygon': {
      const cx = (o.x1 + o.x2) / 2
      const cy = (o.y1 + o.y2) / 2
      const rx = Math.abs(o.x2 - o.x1) / 2
      const ry = Math.abs(o.y2 - o.y1) / 2
      const n = Math.hypot((p.x - cx) / Math.max(rx, 0.5), (p.y - cy) / Math.max(ry, 0.5))
      return n <= 1 + tol / Math.max(1, Math.min(rx, ry)) || (o.fill != null && n <= 1)
    }
  }
}

/** Does this object touch the eraser segment (a→b) with radius r? */
export function touchesEraser(o: Obj, a: Pt, b: Pt, r: number): boolean {
  const bb = bboxOf(o)
  const er: Rect = {
    x: Math.min(a.x, b.x) - r,
    y: Math.min(a.y, b.y) - r,
    w: Math.abs(a.x - b.x) + r * 2,
    h: Math.abs(a.y - b.y) + r * 2,
  }
  if (!rectsIntersect(bb, er)) return false
  if (o.type === 'text' || o.type === 'sticky' || o.type === 'image') return true
  const la = toLocal(o, a)
  const lb = toLocal(o, b)
  const len = Math.hypot(lb.x - la.x, lb.y - la.y)
  const steps = Math.max(1, Math.ceil(len / Math.max(r * 0.5, 1)))
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    if (hitTest(o, { x: la.x + (lb.x - la.x) * t, y: la.y + (lb.y - la.y) * t }, r)) return true
  }
  return false
}

/**
 * Cut the parts of a stroke that lie within r of segment a→b.
 * Returns null if untouched, otherwise the remaining pieces (possibly none).
 */
export function eraseFromStroke(s: StrokeObj, a: Pt, b: Pt, r: number, newId: () => string): StrokeObj[] | null {
  const bb = bboxOf(s)
  const er: Rect = {
    x: Math.min(a.x, b.x) - r,
    y: Math.min(a.y, b.y) - r,
    w: Math.abs(a.x - b.x) + r * 2,
    h: Math.abs(a.y - b.y) + r * 2,
  }
  if (!rectsIntersect(bb, er)) return null

  const pts = s.pts
  const la = toLocal(s, a)
  const lb = toLocal(s, b)
  const step = Math.min(4, Math.max(0.5, r * 0.5))
  const pieces: number[][] = []
  let cur: number[] = []
  let touched = false
  const near = (x: number, y: number) => distToSegment({ x, y }, la, lb) <= r + s.width / 2

  const push = (x: number, y: number) => {
    if (near(x, y)) {
      touched = true
      if (cur.length >= 4) pieces.push(cur)
      cur = []
    } else cur.push(x, y)
  }

  if (pts.length <= 2) {
    push(pts[0], pts[1])
  } else {
    for (let i = 0; i < pts.length - 2; i += 2) {
      const x0 = pts[i]
      const y0 = pts[i + 1]
      const x1 = pts[i + 2]
      const y1 = pts[i + 3]
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step))
      for (let k = 0; k < n; k++) push(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n)
    }
    push(pts[pts.length - 2], pts[pts.length - 1])
  }
  if (!touched) return null
  if (cur.length >= 4) pieces.push(cur)
  return pieces.map((p) => ({ ...s, id: newId(), pts: p }))
}

export function translateObj(o: Obj, dx: number, dy: number, newId?: string | (() => string)): Obj {
  const id = typeof newId === 'function' ? newId() : newId ?? o.id
  switch (o.type) {
    case 'stroke': {
      const pts = new Array<number>(o.pts.length)
      for (let i = 0; i < o.pts.length; i += 2) {
        pts[i] = o.pts[i] + dx
        pts[i + 1] = o.pts[i + 1] + dy
      }
      return { ...o, id, pts }
    }
    case 'text':
    case 'sticky':
    case 'image':
      return { ...o, id, x: o.x + dx, y: o.y + dy }
    default:
      return { ...o, id, x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy }
  }
}

/** Scale an object about its own centre. */
export function scaleObj(o: Obj, fx: number, fy: number): Obj {
  const c = objectCenter(o)
  const sx = (x: number) => c.x + (x - c.x) * fx
  const sy = (y: number) => c.y + (y - c.y) * fy
  switch (o.type) {
    case 'stroke': {
      const pts = new Array<number>(o.pts.length)
      for (let i = 0; i < o.pts.length; i += 2) {
        pts[i] = sx(o.pts[i])
        pts[i + 1] = sy(o.pts[i + 1])
      }
      return { ...o, pts, width: Math.max(0.5, o.width * (Math.abs(fx) + Math.abs(fy)) / 2) }
    }
    case 'text':
      return { ...o, x: sx(o.x), y: sy(o.y), size: Math.max(6, o.size * fy) }
    case 'sticky':
    case 'image':
      return { ...o, x: sx(o.x), y: sy(o.y), w: Math.max(8, o.w * fx), h: Math.max(8, o.h * fy) }
    default:
      return { ...o, x1: sx(o.x1), y1: sy(o.y1), x2: sx(o.x2), y2: sy(o.y2), width: Math.max(0.5, o.width * (Math.abs(fx) + Math.abs(fy)) / 2) }
  }
}

export function rotateObj(o: Obj, delta: number): Obj {
  return { ...o, rot: (o.rot || 0) + delta }
}

export function cloneObj(o: Obj, id: string, dx = 24, dy = 24): Obj {
  const moved = translateObj(o, dx, dy, id)
  if (moved.type === 'text' && o.type === 'text' && o.origin) moved.origin = o.origin
  return moved
}
