import { LINE_HEIGHT, bboxOf, objectCenter, rectsIntersect, textFont, textMetrics } from './geometry'
import type { ImageObj, Obj, Pt, Rect, ShapeObj, StrokeObj, TextObj, View } from './types'

export type ImageLookup = (o: ImageObj) => HTMLImageElement | null

function smoothPath(ctx: CanvasRenderingContext2D, pts: number[]) {
  const n = pts.length / 2
  ctx.beginPath()
  ctx.moveTo(pts[0], pts[1])
  if (n === 1) {
    ctx.lineTo(pts[0] + 0.01, pts[1])
    return
  }
  if (n === 2) {
    ctx.lineTo(pts[2], pts[3])
    return
  }
  for (let i = 1; i < n - 1; i++) {
    const cx = pts[2 * i]
    const cy = pts[2 * i + 1]
    ctx.quadraticCurveTo(cx, cy, (cx + pts[2 * i + 2]) / 2, (cy + pts[2 * i + 3]) / 2)
  }
  ctx.lineTo(pts[2 * (n - 1)], pts[2 * (n - 1) + 1])
}

function pathPoints(ctx: CanvasRenderingContext2D, pts: number[]) {
  ctx.beginPath()
  ctx.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
}

function drawStroke(ctx: CanvasRenderingContext2D, o: StrokeObj, blend: boolean, effects: RenderEffects) {
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = o.color
  ctx.lineWidth = o.width
  ctx.globalAlpha = o.opacity
  switch (o.tool) {
    case 'pen':
      smoothPath(ctx, o.pts)
      ctx.stroke()
      break
    case 'pencil': {
      smoothPath(ctx, o.pts)
      ctx.globalAlpha = o.opacity * 0.6
      ctx.stroke()
      ctx.globalAlpha = o.opacity * 0.55
      ctx.setLineDash([o.width * 0.5, o.width * 0.9])
      ctx.lineCap = 'butt'
      ctx.stroke()
      ctx.setLineDash([])
      break
    }
    case 'marker':
      ctx.lineCap = 'square'
      smoothPath(ctx, o.pts)
      ctx.stroke()
      break
    case 'brush': {
      // Width follows stroke speed, computed from the stored point spacing.
      const p = o.pts
      for (let i = 2; i < p.length; i += 2) {
        const len = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])
        const w = o.width * Math.max(0.3, Math.min(1.35, 1.25 - len * 0.035))
        ctx.beginPath()
        ctx.lineWidth = w
        ctx.moveTo(p[i - 2], p[i - 1])
        ctx.lineTo(p[i], p[i + 1])
        ctx.stroke()
      }
      if (p.length === 2) {
        ctx.beginPath()
        ctx.arc(p[0], p[1], o.width / 2, 0, Math.PI * 2)
        ctx.fillStyle = o.color
        ctx.fill()
      }
      break
    }
    case 'calligraphy': {
      const p = o.pts
      ctx.fillStyle = o.color
      for (let i = 2; i < p.length; i += 2) {
        const dx = p[i] - p[i - 2]
        const dy = p[i + 1] - p[i - 1]
        const len = Math.max(0.01, Math.hypot(dx, dy))
        const angle = Math.atan2(dy, dx)
        const w = o.width * (0.3 + 0.7 * Math.abs(Math.sin(angle + Math.PI / 4)))
        const nx = (-dy / len) * w * 0.5
        const ny = (dx / len) * w * 0.5
        ctx.beginPath()
        ctx.moveTo(p[i - 2] + nx, p[i - 1] + ny)
        ctx.lineTo(p[i] + nx, p[i + 1] + ny)
        ctx.lineTo(p[i] - nx, p[i + 1] - ny)
        ctx.lineTo(p[i - 2] - nx, p[i - 1] - ny)
        ctx.closePath()
        ctx.fill()
      }
      break
    }
    case 'neon': {
      if (effects === 'full') {
        ctx.shadowColor = o.color
        ctx.shadowBlur = o.width * 2.4
      }
      ctx.strokeStyle = o.color
      ctx.lineWidth = o.width * 0.8
      smoothPath(ctx, o.pts)
      ctx.stroke()
      if (effects === 'full') ctx.shadowBlur = o.width * 0.8
      ctx.strokeStyle = '#ffffff'
      ctx.globalAlpha = o.opacity * 0.85
      ctx.lineWidth = Math.max(1, o.width * 0.28)
      ctx.stroke()
      ctx.shadowBlur = 0
      break
    }
    case 'highlighter':
      ctx.lineCap = 'square'
      if (blend) ctx.globalCompositeOperation = 'multiply'
      smoothPath(ctx, o.pts)
      ctx.stroke()
      ctx.globalCompositeOperation = 'source-over'
      break
    case 'laser':
      ctx.globalAlpha = o.opacity
      if (effects === 'full') {
        ctx.shadowColor = o.color
        ctx.shadowBlur = 12
      }
      smoothPath(ctx, o.pts)
      ctx.stroke()
      ctx.shadowBlur = 0
      break
  }
}

function polygon(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, sides: number) {
  ctx.beginPath()
  for (let i = 0; i < sides; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / sides
    const x = cx + Math.cos(a) * rx
    const y = cy + Math.sin(a) * ry
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
}

function drawShape(ctx: CanvasRenderingContext2D, o: ShapeObj) {
  ctx.strokeStyle = o.color
  ctx.lineWidth = o.width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.globalAlpha = o.opacity
  const x1 = Math.min(o.x1, o.x2)
  const y1 = Math.min(o.y1, o.y2)
  const w = Math.abs(o.x2 - o.x1)
  const h = Math.abs(o.y2 - o.y1)
  ctx.beginPath()
  switch (o.type) {
    case 'line':
      ctx.moveTo(o.x1, o.y1)
      ctx.lineTo(o.x2, o.y2)
      break
    case 'arrow': {
      ctx.moveTo(o.x1, o.y1)
      ctx.lineTo(o.x2, o.y2)
      const a = Math.atan2(o.y2 - o.y1, o.x2 - o.x1)
      const len = Math.max(12, o.width * 4.5)
      const spread = Math.PI / 7
      ctx.moveTo(o.x2 - len * Math.cos(a - spread), o.y2 - len * Math.sin(a - spread))
      ctx.lineTo(o.x2, o.y2)
      ctx.lineTo(o.x2 - len * Math.cos(a + spread), o.y2 - len * Math.sin(a + spread))
      break
    }
    case 'connector': {
      const dx = o.x2 - o.x1
      const dy = o.y2 - o.y1
      const bend = Math.min(90, Math.hypot(dx, dy) * 0.22)
      const cx = (o.x1 + o.x2) / 2 - (dy / (Math.hypot(dx, dy) || 1)) * bend
      const cy = (o.y1 + o.y2) / 2 + (dx / (Math.hypot(dx, dy) || 1)) * bend
      ctx.moveTo(o.x1, o.y1)
      ctx.quadraticCurveTo(cx, cy, o.x2, o.y2)
      break
    }
    case 'rect':
      ctx.rect(x1, y1, w, h)
      break
    case 'roundRect':
      ctx.roundRect(x1, y1, w, h, Math.min(o.sides, w / 2, h / 2))
      break
    case 'ellipse':
      ctx.ellipse(x1 + w / 2, y1 + h / 2, Math.max(w / 2, 0.01), Math.max(h / 2, 0.01), 0, 0, Math.PI * 2)
      break
    case 'triangle':
    case 'polygon':
      polygon(ctx, x1 + w / 2, y1 + h / 2, w / 2, h / 2, o.type === 'triangle' ? 3 : o.sides)
      break
  }
  if (o.fill != null && o.type !== 'line' && o.type !== 'arrow' && o.type !== 'connector') {
    ctx.globalAlpha = o.opacity * 0.35
    ctx.fillStyle = o.fill
    ctx.fill()
    ctx.globalAlpha = o.opacity
  }
  ctx.stroke()
}

function drawText(ctx: CanvasRenderingContext2D, o: TextObj) {
  ctx.font = textFont(o.size)
  ctx.fillStyle = o.color
  ctx.globalAlpha = o.opacity
  ctx.textBaseline = 'top'
  const align = o.align ?? 'left'
  ctx.textAlign = align
  const w = textMetrics(o.text, o.size).w
  const anchor = align === 'center' ? o.x + w / 2 : align === 'right' ? o.x + w : o.x
  const lh = o.size * LINE_HEIGHT
  const lines = o.text.split('\n')
  for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], anchor, o.y + i * lh + (lh - o.size) / 2)
}

function drawImage(ctx: CanvasRenderingContext2D, o: ImageObj, getImg: ImageLookup) {
  const img = getImg(o)
  if (!img) {
    ctx.fillStyle = '#f2f2f7'
    ctx.fillRect(o.x, o.y, o.w, o.h)
    return
  }
  const c = o.crop ?? { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight }
  const cx = o.x + o.w / 2
  const cy = o.y + o.h / 2
  ctx.save()
  ctx.translate(cx, cy)
  if (o.flipX || o.flipY) ctx.scale(o.flipX ? -1 : 1, o.flipY ? -1 : 1)
  ctx.drawImage(img, c.x, c.y, c.w, c.h, -o.w / 2, -o.h / 2, o.w, o.h)
  ctx.restore()
}

function drawSticky(ctx: CanvasRenderingContext2D, o: Extract<Obj, { type: 'sticky' }>) {
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.18)'
  ctx.shadowBlur = 16
  ctx.shadowOffsetY = 6
  ctx.fillStyle = o.bg
  ctx.beginPath()
  ctx.roundRect(o.x, o.y, o.w, o.h, 6)
  ctx.fill()
  ctx.restore()
  ctx.font = textFont(o.size)
  ctx.fillStyle = o.color
  ctx.textBaseline = 'top'
  const lh = o.size * LINE_HEIGHT
  o.text.split('\n').forEach((line, i) => ctx.fillText(line, o.x + 14, o.y + 16 + i * lh))
}

export function drawObject(ctx: CanvasRenderingContext2D, o: Obj, getImg: ImageLookup, blend = true, effects: RenderEffects = 'full') {
  ctx.save()
  if (o.rot) {
    const c = objectCenter(o)
    ctx.translate(c.x, c.y)
    ctx.rotate(o.rot)
    ctx.translate(-c.x, -c.y)
  }
  switch (o.type) {
    case 'stroke':
      drawStroke(ctx, o, blend, effects)
      break
    case 'text':
      drawText(ctx, o)
      break
    case 'image':
      drawImage(ctx, o, getImg)
      break
    case 'sticky':
      drawSticky(ctx, o)
      break
    default:
      drawShape(ctx, o)
  }
  ctx.restore()
}

const patternCache = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasPattern | null>>()

/** A one-tile bitmap reused for both grid and dot backgrounds. */
function gridPattern(ctx: CanvasRenderingContext2D, tile: number, dotted: boolean, color: string) {
  let map = patternCache.get(ctx)
  if (!map) {
    map = new Map()
    patternCache.set(ctx, map)
  }
  const key = `${tile}|${dotted ? 1 : 0}|${color}`
  if (map.has(key)) return map.get(key) ?? null
  const c = document.createElement('canvas')
  c.width = c.height = Math.max(1, tile)
  const g = c.getContext('2d')!
  g.fillStyle = color
  if (dotted) {
    const s = Math.max(1, Math.round(tile / 20))
    g.fillRect(0, 0, s, s)
  } else {
    g.fillRect(0, 0, 1, c.height)
    g.fillRect(0, 0, c.width, 1)
  }
  const pattern = ctx.createPattern(c, 'repeat')
  map.set(key, pattern)
  return pattern
}

function drawGrid(ctx: CanvasRenderingContext2D, view: View, w: number, h: number, dpr: number, dotted: boolean, color: string) {
  let step = 32
  while (step * view.scale < 16) step *= 2
  const sx = step * view.scale
  if (sx * dpr < 2) return
  const startX = Math.floor(-view.x / sx) * sx + view.x
  const startY = Math.floor(-view.y / sx) * sx + view.y
  const pattern = gridPattern(ctx, Math.round(sx * dpr), dotted, color)
  if (!pattern) return
  ctx.save()
  ctx.translate(startX * dpr, startY * dpr)
  ctx.fillStyle = pattern
  ctx.fillRect(-startX * dpr, -startY * dpr, w * dpr, h * dpr)
  ctx.restore()
}

export type RenderEffects = 'full' | 'reduced' | 'minimal'

export interface SceneOpts {
  dpr: number
  background: string | null
  pattern?: 'grid' | 'dotted' | null
  patternColor?: string
  getImg: ImageLookup
  moving?: { ids: Set<string>; dx: number; dy: number }
  hidden?: Set<string>
  /** screen-pixel rect to repaint; everything outside it is left untouched */
  clip?: Rect
  effects?: RenderEffects
}

/** Draws objects into ctx for a viewport of w×h CSS pixels. */
export function renderScene(ctx: CanvasRenderingContext2D, objects: Obj[], view: View, w: number, h: number, opts: SceneOpts) {
  const { dpr } = opts
  const effects = opts.effects ?? 'full'
  const clipped = !!opts.clip
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  if (clipped) {
    const r = opts.clip!
    ctx.save()
    ctx.beginPath()
    ctx.rect(r.x * dpr, r.y * dpr, r.w * dpr, r.h * dpr)
    ctx.clip()
  }
  if (opts.background) {
    ctx.fillStyle = opts.background
    ctx.fillRect(0, 0, w * dpr, h * dpr)
  } else {
    ctx.clearRect(0, 0, w * dpr, h * dpr)
  }
  if (opts.pattern) drawGrid(ctx, view, w, h, dpr, opts.pattern === 'dotted', opts.patternColor ?? '#d2d2d7')

  const vp: Rect = { x: -view.x / view.scale, y: -view.y / view.scale, w: w / view.scale, h: h / view.scale }
  const c = opts.clip
  const query: Rect = c
    ? {
        x: (c.x - view.x) / view.scale,
        y: (c.y - view.y) / view.scale,
        w: c.w / view.scale,
        h: c.h / view.scale,
      }
    : vp
  const k = dpr * view.scale
  ctx.setTransform(k, 0, 0, k, dpr * view.x, dpr * view.y)
  const mv = opts.moving
  for (const o of objects) {
    if (o.type === 'stroke' && o.tool === 'laser') continue
    if (opts.hidden?.has(o.id)) continue
    const bb = bboxOf(o)
    const moved = mv && mv.ids.has(o.id)
    const test = moved ? { x: bb.x + mv.dx, y: bb.y + mv.dy, w: bb.w, h: bb.h } : bb
    if (!rectsIntersect(test, vp) || !rectsIntersect(test, query)) continue
    if (moved) {
      ctx.save()
      ctx.translate(mv!.dx, mv!.dy)
      drawObject(ctx, o, opts.getImg, true, effects)
      ctx.restore()
    } else drawObject(ctx, o, opts.getImg, true, effects)
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (clipped) ctx.restore()
}

/** Screen-space handle positions for a selected object (8 resize + rotate). */
export function handlePoints(rect: Rect): { points: Pt[]; rotate: Pt } {
  const { x, y, w, h } = rect
  const points = [
    { x, y }, { x: x + w / 2, y }, { x: x + w, y },
    { x: x + w, y: y + h / 2 }, { x: x + w, y: y + h },
    { x: x + w / 2, y: y + h }, { x, y: y + h }, { x, y: y + h / 2 },
  ]
  return { points, rotate: { x: x + w / 2, y: y - 30 } }
}
