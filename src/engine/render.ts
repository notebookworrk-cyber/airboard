import { LINE_HEIGHT, bboxOf, rectsIntersect, textFont } from './geometry'
import type { ImageObj, Obj, Rect, ShapeObj, StrokeObj, TextObj, View } from './types'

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

function drawStroke(ctx: CanvasRenderingContext2D, o: StrokeObj, blend: boolean) {
  ctx.lineJoin = 'round'
  ctx.strokeStyle = o.color
  ctx.lineWidth = o.width
  switch (o.tool) {
    case 'pen':
      ctx.lineCap = 'round'
      ctx.globalAlpha = o.opacity
      smoothPath(ctx, o.pts)
      ctx.stroke()
      break
    case 'pencil': {
      ctx.lineCap = 'round'
      smoothPath(ctx, o.pts)
      ctx.globalAlpha = o.opacity * 0.6
      ctx.stroke()
      // grainy second pass gives a graphite feel at almost no cost
      ctx.globalAlpha = o.opacity * 0.55
      ctx.setLineDash([o.width * 0.5, o.width * 0.9])
      ctx.lineCap = 'butt'
      ctx.stroke()
      ctx.setLineDash([])
      break
    }
    case 'marker':
      ctx.lineCap = 'square'
      ctx.globalAlpha = o.opacity
      smoothPath(ctx, o.pts)
      ctx.stroke()
      break
    case 'highlighter':
      ctx.lineCap = 'square'
      ctx.globalAlpha = o.opacity
      if (blend) ctx.globalCompositeOperation = 'multiply'
      smoothPath(ctx, o.pts)
      ctx.stroke()
      ctx.globalCompositeOperation = 'source-over'
      break
  }
}

function drawShape(ctx: CanvasRenderingContext2D, o: ShapeObj) {
  ctx.strokeStyle = o.color
  ctx.fillStyle = o.color
  ctx.lineWidth = o.width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.globalAlpha = o.opacity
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
    case 'rect':
      ctx.rect(Math.min(o.x1, o.x2), Math.min(o.y1, o.y2), Math.abs(o.x2 - o.x1), Math.abs(o.y2 - o.y1))
      break
    case 'circle':
      ctx.ellipse(
        (o.x1 + o.x2) / 2,
        (o.y1 + o.y2) / 2,
        Math.max(Math.abs(o.x2 - o.x1) / 2, 0.01),
        Math.max(Math.abs(o.y2 - o.y1) / 2, 0.01),
        0,
        0,
        Math.PI * 2,
      )
      break
  }
  ctx.stroke()
}

function drawText(ctx: CanvasRenderingContext2D, o: TextObj) {
  ctx.font = textFont(o.size)
  ctx.fillStyle = o.color
  ctx.globalAlpha = o.opacity
  ctx.textBaseline = 'top'
  const lh = o.size * LINE_HEIGHT
  const lines = o.text.split('\n')
  for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], o.x, o.y + i * lh + (lh - o.size) / 2)
}

function drawImage(ctx: CanvasRenderingContext2D, o: ImageObj, getImg: ImageLookup) {
  const img = getImg(o)
  if (img) ctx.drawImage(img, o.x, o.y, o.w, o.h)
  else {
    ctx.fillStyle = '#f2f2f7'
    ctx.fillRect(o.x, o.y, o.w, o.h)
  }
}

export function drawObject(ctx: CanvasRenderingContext2D, o: Obj, getImg: ImageLookup, blend = true) {
  ctx.save()
  switch (o.type) {
    case 'stroke':
      drawStroke(ctx, o, blend)
      break
    case 'text':
      drawText(ctx, o)
      break
    case 'image':
      drawImage(ctx, o, getImg)
      break
    default:
      drawShape(ctx, o)
  }
  ctx.restore()
}

export function drawGrid(ctx: CanvasRenderingContext2D, view: View, w: number, h: number, dpr: number) {
  let step = 32
  while (step * view.scale < 16) step *= 2
  const sx = step * view.scale
  const startX = Math.floor(-view.x / sx) * sx + view.x
  const startY = Math.floor(-view.y / sx) * sx + view.y
  ctx.fillStyle = '#d2d2d7'
  const s = 1.5 * dpr
  for (let x = startX; x < w; x += sx) {
    for (let y = startY; y < h; y += sx) {
      ctx.fillRect(Math.round(x * dpr - s / 2), Math.round(y * dpr - s / 2), s, s)
    }
  }
}

export interface SceneOpts {
  dpr: number
  grid: boolean
  /** null = transparent */
  background: string | null
  getImg: ImageLookup
  /** objects with these ids are drawn translated by (dx, dy) – used while dragging */
  moving?: { ids: Set<string>; dx: number; dy: number }
  hidden?: Set<string>
}

/** Draws objects into ctx for a viewport of w×h CSS pixels. */
export function renderScene(ctx: CanvasRenderingContext2D, objects: Obj[], view: View, w: number, h: number, opts: SceneOpts) {
  const { dpr } = opts
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  if (opts.background) {
    ctx.fillStyle = opts.background
    ctx.fillRect(0, 0, w * dpr, h * dpr)
  } else {
    ctx.clearRect(0, 0, w * dpr, h * dpr)
  }
  if (opts.grid) drawGrid(ctx, view, w, h, dpr)

  const vp: Rect = { x: -view.x / view.scale, y: -view.y / view.scale, w: w / view.scale, h: h / view.scale }
  const k = dpr * view.scale
  ctx.setTransform(k, 0, 0, k, dpr * view.x, dpr * view.y)
  const mv = opts.moving
  for (const o of objects) {
    if (opts.hidden?.has(o.id)) continue
    const bb = bboxOf(o)
    const moved = mv && mv.ids.has(o.id)
    const test = moved ? { x: bb.x + mv.dx, y: bb.y + mv.dy, w: bb.w, h: bb.h } : bb
    if (!rectsIntersect(test, vp)) continue
    if (moved) {
      ctx.save()
      ctx.translate(mv.dx, mv.dy)
      drawObject(ctx, o, opts.getImg)
      ctx.restore()
    } else drawObject(ctx, o, opts.getImg)
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
}
