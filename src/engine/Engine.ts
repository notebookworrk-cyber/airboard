import {
  bboxOf,
  eraseFromStroke,
  hitTest,
  rectContains,
  rectsIntersect,
  touchesEraser,
  translateObj,
  unionRects,
} from './geometry'
import { drawObject, renderScene } from './render'
import {
  DEFAULT_STYLES,
  textSizeFromWidth,
  type CursorMode,
  type EngineState,
  type ImageObj,
  type Obj,
  type Pt,
  type Rect,
  type ShapeObj,
  type ShapeTool,
  type StrokeObj,
  type StrokeTool,
  type TextEditRequest,
  type TextObj,
  type Tool,
  type ToolStyle,
  type View,
} from './types'

interface Page {
  objects: Obj[]
  past: Obj[][]
  future: Obj[][]
  view: View
}

type Drag =
  | { kind: 'draw'; obj: StrokeObj }
  | { kind: 'shape'; obj: ShapeObj }
  | { kind: 'erase'; last: Pt; base: Obj[] }
  | { kind: 'move'; start: Pt; dx: number; dy: number; ids: Set<string> }
  | { kind: 'marquee'; start: Pt; cur: Pt }
  | { kind: 'text'; start: Pt; startScreen: Pt; moved: boolean }
  | { kind: 'pan'; last: Pt }

const MIN_ZOOM = 0.1
const MAX_ZOOM = 8
const ACCENT = '#007aff'
const HISTORY_LIMIT = 100

const newPage = (): Page => ({ objects: [], past: [], future: [], view: { x: 0, y: 0, scale: 1 } })

let idCounter = 0
const newId = () => `${Date.now().toString(36)}${(idCounter++).toString(36)}`

/**
 * Whiteboard engine. Owns two stacked canvases:
 *  - `main`: committed objects, redrawn only when the scene or view changes
 *  - `live`: in-progress stroke, selection, hand cursor – cheap to redraw every frame
 * React never sees per-frame events: it only receives coarse `EngineState` updates.
 */
export class Engine {
  onChange?: (s: EngineState) => void
  onTextEdit?: (req: TextEditRequest) => void
  onNotify?: (msg: string) => void
  /** called (at most once per frame) when selection / view changed – used to move DOM overlays without React */
  onFrameUI?: () => void
  /** fired at the start of every pointer/hand press (lets the UI blur open text boxes) */
  onInteractionStart?: () => void

  spaceDown = false

  private mctx: CanvasRenderingContext2D
  private lctx: CanvasRenderingContext2D
  private w = 1
  private h = 1
  private dpr = 1

  private pages: Page[] = [newPage()]
  private pageIndex = 0
  private tool: Tool = 'pen'
  private styles: Record<Tool, ToolStyle> = JSON.parse(JSON.stringify(DEFAULT_STYLES))
  private selection = new Set<string>()
  private drag: Drag | null = null
  private cursor: { x: number; y: number; mode: CursorMode } | null = null
  private imgs = new Map<string, HTMLImageElement>()

  private dirtyMain = true
  private dirtyLive = true
  private dirtyUI = true
  private raf = 0
  private lastEmittedZoom = -1
  private detach: (() => void) | null = null

  constructor(
    private main: HTMLCanvasElement,
    private live: HTMLCanvasElement,
  ) {
    this.mctx = main.getContext('2d', { alpha: false })!
    this.lctx = live.getContext('2d')!
    this.loop()
  }

  private get page() {
    return this.pages[this.pageIndex]
  }
  private get view() {
    return this.page.view
  }

  /* ───────────────────────── lifecycle ───────────────────────── */

  attach(container: HTMLElement) {
    const ro = new ResizeObserver(() => this.resize(container))
    ro.observe(container)
    this.resize(container)
    const detachInput = this.attachInput(this.live)
    this.detach = () => {
      ro.disconnect()
      detachInput()
    }
  }

  destroy() {
    cancelAnimationFrame(this.raf)
    this.detach?.()
  }

  private resize(container: HTMLElement) {
    const r = container.getBoundingClientRect()
    this.w = Math.max(1, Math.floor(r.width))
    this.h = Math.max(1, Math.floor(r.height))
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    for (const c of [this.main, this.live]) {
      c.width = Math.floor(this.w * this.dpr)
      c.height = Math.floor(this.h * this.dpr)
      c.style.width = `${this.w}px`
      c.style.height = `${this.h}px`
    }
    this.invalidate(true, true, true)
  }

  get size() {
    return { w: this.w, h: this.h }
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    if (this.dirtyMain) {
      this.dirtyMain = false
      this.renderMain()
    }
    if (this.dirtyLive) {
      this.dirtyLive = false
      this.renderLive()
    }
    if (this.dirtyUI) {
      this.dirtyUI = false
      this.onFrameUI?.()
    }
  }

  private invalidate(main: boolean, live = true, ui = false) {
    if (main) this.dirtyMain = true
    if (live) this.dirtyLive = true
    if (ui) this.dirtyUI = true
  }

  /* ───────────────────────── state ───────────────────────── */

  getState(): EngineState {
    const p = this.page
    return {
      tool: this.tool,
      canUndo: p.past.length > 0,
      canRedo: p.future.length > 0,
      selectionCount: this.selection.size,
      selectionHasStrokes: this.selectedObjects().some((o) => o.type === 'stroke'),
      page: this.pageIndex,
      pageCount: this.pages.length,
      zoom: this.view.scale,
      style: this.styles[this.tool],
    }
  }

  private emit() {
    this.lastEmittedZoom = Math.round(this.view.scale * 100)
    this.onChange?.(this.getState())
  }

  setTool(t: Tool) {
    if (t === this.tool) return
    this.cancelDrag()
    this.tool = t
    if (t !== 'select') this.clearSelection(false)
    this.invalidate(false, true, true)
    this.emit()
  }

  setStyle(patch: Partial<ToolStyle>) {
    this.styles[this.tool] = { ...this.styles[this.tool], ...patch }
    this.invalidate(false, true)
    this.emit()
  }

  /** Style used by the tool right now – also handy for the hand cursor. */
  currentStyle() {
    return this.styles[this.tool]
  }

  /* ───────────────────────── history ───────────────────────── */

  private commit(next: Obj[]) {
    const p = this.page
    p.past.push(p.objects)
    if (p.past.length > HISTORY_LIMIT) p.past.shift()
    p.future = []
    p.objects = next
    this.invalidate(true, true, true)
    this.emit()
  }

  private pruneSelection() {
    if (!this.selection.size) return
    const ids = new Set(this.page.objects.map((o) => o.id))
    for (const id of [...this.selection]) if (!ids.has(id)) this.selection.delete(id)
  }

  undo() {
    const p = this.page
    if (!p.past.length) return
    this.cancelDrag()
    p.future.push(p.objects)
    p.objects = p.past.pop()!
    this.pruneSelection()
    this.invalidate(true, true, true)
    this.emit()
  }

  redo() {
    const p = this.page
    if (!p.future.length) return
    this.cancelDrag()
    p.past.push(p.objects)
    p.objects = p.future.pop()!
    this.pruneSelection()
    this.invalidate(true, true, true)
    this.emit()
  }

  clear() {
    if (!this.page.objects.length) return
    this.cancelDrag()
    this.selection.clear()
    this.commit([])
  }

  /* ───────────────────────── pages ───────────────────────── */

  addPage() {
    this.cancelDrag()
    this.selection.clear()
    this.pages.splice(this.pageIndex + 1, 0, newPage())
    this.pageIndex++
    this.invalidate(true, true, true)
    this.emit()
  }

  goPage(i: number) {
    if (i < 0 || i >= this.pages.length || i === this.pageIndex) return
    this.cancelDrag()
    this.selection.clear()
    this.pageIndex = i
    this.invalidate(true, true, true)
    this.emit()
  }

  deletePage() {
    if (this.pages.length <= 1) return
    this.cancelDrag()
    this.selection.clear()
    this.pages.splice(this.pageIndex, 1)
    this.pageIndex = Math.min(this.pageIndex, this.pages.length - 1)
    this.invalidate(true, true, true)
    this.emit()
  }

  /* ───────────────────────── view ───────────────────────── */

  screenToWorld(p: Pt): Pt {
    const v = this.view
    return { x: (p.x - v.x) / v.scale, y: (p.y - v.y) / v.scale }
  }

  worldToScreen(p: Pt): Pt {
    const v = this.view
    return { x: p.x * v.scale + v.x, y: p.y * v.scale + v.y }
  }

  panBy(dx: number, dy: number) {
    this.view.x += dx
    this.view.y += dy
    this.invalidate(true, true, true)
  }

  zoomAt(sp: Pt, factor: number) {
    const v = this.view
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.scale * factor))
    if (next === v.scale) return
    const wp = this.screenToWorld(sp)
    v.scale = next
    v.x = sp.x - wp.x * next
    v.y = sp.y - wp.y * next
    this.invalidate(true, true, true)
    if (Math.round(next * 100) !== this.lastEmittedZoom) this.emit()
  }

  zoomBy(factor: number) {
    this.zoomAt({ x: this.w / 2, y: this.h / 2 }, factor)
  }

  resetView() {
    const v = this.view
    v.x = 0
    v.y = 0
    v.scale = 1
    this.invalidate(true, true, true)
    this.emit()
  }

  /* ───────────────────────── selection ───────────────────────── */

  private selectedObjects() {
    if (!this.selection.size) return []
    return this.page.objects.filter((o) => this.selection.has(o.id))
  }

  private selectionBounds(): Rect | null {
    return unionRects(this.selectedObjects().map(bboxOf))
  }

  /** Selection rectangle in screen pixels (for DOM overlays). */
  selectionScreenRect(): Rect | null {
    const b = this.selectionBounds()
    if (!b) return null
    const d = this.drag?.kind === 'move' ? this.drag : null
    const tl = this.worldToScreen({ x: b.x + (d?.dx ?? 0), y: b.y + (d?.dy ?? 0) })
    return { x: tl.x, y: tl.y, w: b.w * this.view.scale, h: b.h * this.view.scale }
  }

  clearSelection(emit = true) {
    if (!this.selection.size) return
    this.selection.clear()
    this.invalidate(false, true, true)
    if (emit) this.emit()
  }

  selectAll() {
    this.selection = new Set(this.page.objects.map((o) => o.id))
    this.invalidate(false, true, true)
    this.emit()
  }

  deleteSelection() {
    if (!this.selection.size) return
    const sel = this.selection
    this.selection = new Set()
    this.commit(this.page.objects.filter((o) => !sel.has(o.id)))
  }

  private topHit(wp: Pt, tolPx: number): Obj | null {
    const tol = tolPx / this.view.scale
    const objs = this.page.objects
    for (let i = objs.length - 1; i >= 0; i--) if (hitTest(objs[i], wp, tol)) return objs[i]
    return null
  }

  /**
   * Select the object under the screen point. With `cluster`, a hit stroke pulls in
   * neighbouring strokes so a handwritten word/line is selected as one unit.
   * Returns true if something was selected.
   */
  selectAt(sp: Pt, cluster: boolean, tolPx = 14): boolean {
    const hit = this.topHit(this.screenToWorld(sp), tolPx)
    this.selection = new Set()
    if (hit) {
      this.selection.add(hit.id)
      if (cluster && hit.type === 'stroke') {
        const gap = 36 / this.view.scale
        const strokes = this.page.objects.filter((o): o is StrokeObj => o.type === 'stroke')
        let box = bboxOf(hit)
        let grew = true
        for (let guard = 0; grew && guard < 30; guard++) {
          grew = false
          const probe: Rect = { x: box.x - gap, y: box.y - gap, w: box.w + gap * 2, h: box.h + gap * 2 }
          for (const s of strokes) {
            if (this.selection.has(s.id)) continue
            if (rectsIntersect(bboxOf(s), probe)) {
              this.selection.add(s.id)
              box = unionRects([box, bboxOf(s)])!
              grew = true
            }
          }
        }
      }
    }
    this.invalidate(false, true, true)
    this.emit()
    return this.selection.size > 0
  }

  getSelectedStrokes(): StrokeObj[] {
    return this.selectedObjects().filter((o): o is StrokeObj => o.type === 'stroke')
  }

  /** Replace the selected strokes with an editable text object. One undo step. */
  replaceSelectionWithText(text: string) {
    const strokes = this.getSelectedStrokes()
    if (!strokes.length || !text.trim()) return
    const box = unionRects(strokes.map(bboxOf))!
    const lines = Math.max(1, text.split('\n').length)
    const size = Math.round(Math.min(120, Math.max(14, (box.h / lines) * 0.8)))
    const ids = new Set(strokes.map((s) => s.id))
    const color = strokes[0].color
    const t: TextObj = { type: 'text', id: newId(), x: box.x, y: box.y, text: text.trim(), size, color, opacity: 1 }
    this.selection = new Set([t.id])
    this.commit([...this.page.objects.filter((o) => !ids.has(o.id)), t])
  }

  /* ───────────────────────── text ───────────────────────── */

  private requestTextEdit(id: string | null, x: number, y: number) {
    const existing = id ? (this.page.objects.find((o) => o.id === id) as TextObj | undefined) : undefined
    const st = this.styles.text
    this.onTextEdit?.({
      id,
      x: existing?.x ?? x,
      y: existing?.y ?? y,
      text: existing?.text ?? '',
      size: existing?.size ?? textSizeFromWidth(st.width),
      color: existing?.color ?? st.color,
    })
  }

  commitText(req: TextEditRequest, value: string) {
    const text = value.replace(/\s+$/g, '')
    if (req.id) {
      const cur = this.page.objects.find((o) => o.id === req.id)
      if (!cur || cur.type !== 'text' || cur.text === text) return
      if (!text.trim()) {
        this.selection.delete(req.id)
        this.commit(this.page.objects.filter((o) => o.id !== req.id))
      } else this.commit(this.page.objects.map((o) => (o.id === req.id ? { ...cur, text } : o)))
      return
    }
    if (!text.trim()) return
    const st = this.styles.text
    const t: TextObj = {
      type: 'text',
      id: newId(),
      x: req.x,
      y: req.y,
      text,
      size: req.size,
      color: st.color,
      opacity: st.opacity,
    }
    this.commit([...this.page.objects, t])
  }

  /* ───────────────────────── images ───────────────────────── */

  private getImg = (o: ImageObj) => {
    let img = this.imgs.get(o.id)
    if (!img) {
      img = new Image()
      img.onload = () => this.invalidate(true, true)
      img.src = o.src
      this.imgs.set(o.id, img)
    }
    return img.complete && img.naturalWidth ? img : null
  }

  async addImageFile(file: File) {
    if (!file.type.startsWith('image/')) {
      this.onNotify?.('That file is not an image')
      return
    }
    const url = URL.createObjectURL(file)
    try {
      const img = await new Promise<HTMLImageElement>((res, rej) => {
        const i = new Image()
        i.onload = () => res(i)
        i.onerror = () => rej(new Error('decode'))
        i.src = url
      })
      // downscale big photos so the canvas stays fast
      const maxDim = 1600
      const k = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight))
      const c = document.createElement('canvas')
      c.width = Math.round(img.naturalWidth * k)
      c.height = Math.round(img.naturalHeight * k)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      const keepAlpha = /png|gif|webp|svg/.test(file.type)
      const src = c.toDataURL(keepAlpha ? 'image/png' : 'image/jpeg', 0.9)

      // size in world units: at most ~55% of the visible area
      const vw = (this.w / this.view.scale) * 0.55
      const vh = (this.h / this.view.scale) * 0.55
      const s = Math.min(1, vw / c.width, vh / c.height)
      const w = c.width * s
      const h = c.height * s
      const center = this.screenToWorld({ x: this.w / 2, y: this.h / 2 })
      const o: ImageObj = { type: 'image', id: newId(), x: center.x - w / 2, y: center.y - h / 2, w, h, src }
      this.imgs.set(o.id, await this.reload(src))
      this.selection = new Set([o.id])
      this.commit([...this.page.objects, o])
    } catch {
      this.onNotify?.('Could not load that image')
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  private reload(src: string) {
    return new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image()
      i.onload = () => res(i)
      i.onerror = () => rej(new Error('decode'))
      i.src = src
    })
  }

  /* ───────────────────────── input (virtual pointer) ───────────────────────── */

  private cancelDrag() {
    if (!this.drag) return
    if (this.drag.kind === 'erase' && this.page.objects !== this.drag.base) {
      // keep partial erase as a single history entry
      this.finishErase(this.drag)
    }
    this.drag = null
    this.invalidate(true, true, true)
  }

  private finishErase(d: Extract<Drag, { kind: 'erase' }>) {
    const p = this.page
    if (p.objects === d.base) return
    p.past.push(d.base)
    if (p.past.length > HISTORY_LIMIT) p.past.shift()
    p.future = []
    this.emit()
  }

  pointerDown(sp: Pt) {
    this.onInteractionStart?.()
    if (this.drag) this.pointerUp()
    const wp = this.screenToWorld(sp)

    if (this.selection.size) {
      const sb = this.selectionBounds()
      if (sb && rectContains(sb, wp, 8 / this.view.scale) && this.tool !== 'eraser') {
        this.drag = { kind: 'move', start: wp, dx: 0, dy: 0, ids: new Set(this.selection) }
        this.invalidate(false, true)
        return
      }
      if (this.tool !== 'select') this.clearSelection()
    }

    switch (this.tool) {
      case 'select': {
        const hit = this.topHit(wp, 8)
        if (hit) {
          if (!this.selection.has(hit.id)) {
            this.selection = new Set([hit.id])
            this.emit()
          }
          this.drag = { kind: 'move', start: wp, dx: 0, dy: 0, ids: new Set(this.selection) }
        } else {
          this.clearSelection()
          this.drag = { kind: 'marquee', start: wp, cur: wp }
        }
        break
      }
      case 'pen':
      case 'pencil':
      case 'marker':
      case 'highlighter': {
        const st = this.styles[this.tool]
        this.drag = {
          kind: 'draw',
          obj: {
            type: 'stroke',
            id: newId(),
            tool: this.tool as StrokeTool,
            color: st.color,
            width: st.width,
            opacity: st.opacity,
            pts: [wp.x, wp.y],
          },
        }
        break
      }
      case 'line':
      case 'arrow':
      case 'rect':
      case 'circle': {
        const st = this.styles[this.tool]
        this.drag = {
          kind: 'shape',
          obj: {
            type: this.tool as ShapeTool,
            id: newId(),
            color: st.color,
            width: st.width,
            opacity: st.opacity,
            x1: wp.x,
            y1: wp.y,
            x2: wp.x,
            y2: wp.y,
          },
        }
        break
      }
      case 'eraser': {
        const d: Extract<Drag, { kind: 'erase' }> = { kind: 'erase', last: wp, base: this.page.objects }
        this.drag = d
        this.eraseSegment(wp, wp)
        break
      }
      case 'text':
        this.drag = { kind: 'text', start: wp, startScreen: sp, moved: false }
        break
    }
    this.invalidate(false, true)
  }

  pointerMove(sp: Pt) {
    const d = this.drag
    if (!d) return
    const wp = this.screenToWorld(sp)
    switch (d.kind) {
      case 'draw': {
        const pts = d.obj.pts
        const lx = pts[pts.length - 2]
        const ly = pts[pts.length - 1]
        if (Math.hypot(wp.x - lx, wp.y - ly) * this.view.scale >= 1.2) pts.push(wp.x, wp.y)
        break
      }
      case 'shape':
        d.obj.x2 = wp.x
        d.obj.y2 = wp.y
        break
      case 'erase':
        this.eraseSegment(d.last, wp)
        d.last = wp
        break
      case 'move':
        d.dx = wp.x - d.start.x
        d.dy = wp.y - d.start.y
        this.invalidate(true, true, true)
        return
      case 'marquee':
        d.cur = wp
        break
      case 'text':
        if (Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) > 6) d.moved = true
        break
      case 'pan':
        this.panBy(sp.x - d.last.x, sp.y - d.last.y)
        d.last = sp
        break
    }
    this.invalidate(false, true)
  }

  /** `trimPts`: drop the last N sampled points of a stroke (hand release hooks). */
  pointerUp(trimPts = 0) {
    const d = this.drag
    if (!d) return
    this.drag = null
    switch (d.kind) {
      case 'draw': {
        const p = d.obj.pts
        if (trimPts > 0 && p.length > 2 + trimPts * 2) p.length -= trimPts * 2
        // a single point is a dot; keep it so tapping with the pen leaves a mark
        this.commit([...this.page.objects, d.obj])
        break
      }
      case 'shape': {
        const o = d.obj
        if (Math.hypot(o.x2 - o.x1, o.y2 - o.y1) * this.view.scale > 3) this.commit([...this.page.objects, o])
        break
      }
      case 'erase':
        this.finishErase(d)
        break
      case 'move': {
        if (Math.abs(d.dx) + Math.abs(d.dy) > 0.01) {
          this.commit(this.page.objects.map((o) => (d.ids.has(o.id) ? translateObj(o, d.dx, d.dy) : o)))
        }
        break
      }
      case 'marquee': {
        const r: Rect = {
          x: Math.min(d.start.x, d.cur.x),
          y: Math.min(d.start.y, d.cur.y),
          w: Math.abs(d.cur.x - d.start.x),
          h: Math.abs(d.cur.y - d.start.y),
        }
        this.selection = new Set(
          r.w * this.view.scale > 3 || r.h * this.view.scale > 3
            ? this.page.objects.filter((o) => rectsIntersect(bboxOf(o), r)).map((o) => o.id)
            : [],
        )
        this.emit()
        break
      }
      case 'text':
        if (!d.moved) this.requestTextEdit(null, d.start.x, d.start.y)
        break
      case 'pan':
        break
    }
    this.invalidate(true, true, true)
  }

  /** A quick tap (used by the hand controller for "click" without drawing). */
  tap(sp: Pt) {
    if (this.tool === 'select') this.selectAt(sp, false)
    else if (this.tool === 'text') {
      const wp = this.screenToWorld(sp)
      this.requestTextEdit(null, wp.x, wp.y)
    }
  }

  setCursor(sp: Pt | null, mode: CursorMode = 'hover') {
    this.cursor = sp ? { x: sp.x, y: sp.y, mode } : null
    this.dirtyLive = true
  }

  private eraseSegment(a: Pt, b: Pt) {
    const r = this.styles.eraser.width / 2
    const out: Obj[] = []
    let changed = false
    for (const o of this.page.objects) {
      if (o.type === 'stroke') {
        const pieces = eraseFromStroke(o, a, b, r, newId)
        if (pieces) {
          changed = true
          out.push(...pieces)
        } else out.push(o)
      } else if (touchesEraser(o, a, b, r)) changed = true
      else out.push(o)
    }
    if (changed) {
      this.page.objects = out
      this.pruneSelection()
      this.invalidate(true, true, true)
    }
  }

  /* ───────────────────────── mouse / touch / pen ───────────────────────── */

  private attachInput(el: HTMLElement) {
    let panning = false
    let last: Pt = { x: 0, y: 0 }
    const pos = (e: PointerEvent | WheelEvent | MouseEvent): Pt => {
      const r = el.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button > 1) return
      el.setPointerCapture(e.pointerId)
      const p = pos(e)
      last = p
      if (e.button === 1 || this.spaceDown) {
        panning = true
        return
      }
      this.pointerDown(p)
    }
    const move = (e: PointerEvent) => {
      const events = e.getCoalescedEvents?.() ?? []
      const list = events.length ? events : [e]
      for (const ev of list) {
        const p = pos(ev)
        if (panning) {
          this.panBy(p.x - last.x, p.y - last.y)
          last = p
        } else this.pointerMove(p)
      }
    }
    const up = () => {
      if (panning) panning = false
      else this.pointerUp()
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const p = pos(e)
      if (e.ctrlKey || e.metaKey) this.zoomAt(p, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)))
      else this.panBy(-e.deltaX, -e.deltaY)
    }
    const dbl = (e: MouseEvent) => {
      const p = pos(e)
      this.cancelDrag()
      if (this.selectAt(p, true)) {
        const sel = this.selectedObjects()
        if (sel.length === 1 && sel[0].type === 'text') this.requestTextEdit(sel[0].id, 0, 0)
      }
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('dblclick', dbl)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('dblclick', dbl)
    }
  }

  /* ───────────────────────── rendering ───────────────────────── */

  private renderMain() {
    const d = this.drag?.kind === 'move' ? this.drag : null
    renderScene(this.mctx, this.page.objects, this.view, this.w, this.h, {
      dpr: this.dpr,
      grid: true,
      background: '#ffffff',
      getImg: this.getImg,
      moving: d ? { ids: d.ids, dx: d.dx, dy: d.dy } : undefined,
    })
  }

  private renderLive() {
    const c = this.lctx
    const { dpr, view } = this
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, this.w * dpr, this.h * dpr)

    // in-progress object (world space)
    const k = dpr * view.scale
    c.setTransform(k, 0, 0, k, dpr * view.x, dpr * view.y)
    const d = this.drag
    if (d && (d.kind === 'draw' || d.kind === 'shape')) drawObject(c, d.obj, this.getImg, false)

    // screen-space overlays
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.globalAlpha = 1

    const sel = this.selectionScreenRect()
    if (sel) {
      const pad = 6
      c.beginPath()
      c.roundRect(sel.x - pad, sel.y - pad, sel.w + pad * 2, sel.h + pad * 2, 8)
      c.fillStyle = 'rgba(0,122,255,0.05)'
      c.fill()
      c.lineWidth = 1.5
      c.strokeStyle = ACCENT
      c.setLineDash([6, 4])
      c.stroke()
      c.setLineDash([])
    }

    if (d?.kind === 'marquee') {
      const a = this.worldToScreen(d.start)
      const b = this.worldToScreen(d.cur)
      c.fillStyle = 'rgba(0,122,255,0.08)'
      c.strokeStyle = ACCENT
      c.lineWidth = 1
      c.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
      c.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
    }

    if (this.cursor) this.drawHandCursor(c)
  }

  private drawHandCursor(c: CanvasRenderingContext2D) {
    const cur = this.cursor!
    const st = this.styles[this.tool]
    const isEraser = this.tool === 'eraser'
    const sized = isEraser || ['pen', 'pencil', 'marker', 'highlighter'].includes(this.tool)
    const r = sized ? Math.max(4, (st.width * this.view.scale) / 2) : 5
    c.save()
    c.globalAlpha = 1
    if (cur.mode === 'pan') {
      c.beginPath()
      c.arc(cur.x, cur.y, 16, 0, Math.PI * 2)
      c.fillStyle = 'rgba(0,122,255,0.18)'
      c.fill()
      c.lineWidth = 2
      c.strokeStyle = ACCENT
      c.stroke()
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        c.beginPath()
        c.moveTo(cur.x + dx * 6, cur.y + dy * 6)
        c.lineTo(cur.x + dx * 11, cur.y + dy * 11)
        c.stroke()
      }
      c.restore()
      return
    }
    c.beginPath()
    c.arc(cur.x, cur.y, r, 0, Math.PI * 2)
    if (cur.mode === 'down' && !isEraser) {
      c.globalAlpha = this.tool === 'highlighter' ? 0.5 : 0.9
      c.fillStyle = sized ? st.color : ACCENT
      c.fill()
      c.globalAlpha = 1
    } else if (cur.mode === 'down' && isEraser) {
      c.fillStyle = 'rgba(0,0,0,0.08)'
      c.fill()
    }
    c.lineWidth = 3.5
    c.strokeStyle = 'rgba(255,255,255,0.95)'
    c.stroke()
    c.lineWidth = 1.5
    c.strokeStyle = isEraser ? '#636366' : sized ? st.color : ACCENT
    c.stroke()
    // centre dot keeps the exact point visible for large brushes
    c.beginPath()
    c.arc(cur.x, cur.y, 1.8, 0, Math.PI * 2)
    c.fillStyle = ACCENT
    c.fill()
    c.restore()
  }

  /* ───────────────────────── export ───────────────────────── */

  private async ensureImages() {
    const pending: Promise<unknown>[] = []
    for (const o of this.page.objects) {
      if (o.type !== 'image') continue
      const img = this.imgs.get(o.id) ?? (this.getImg(o), this.imgs.get(o.id)!)
      if (!(img.complete && img.naturalWidth)) {
        pending.push(new Promise((res) => ((img.onload = res), (img.onerror = res))))
      }
    }
    await Promise.all(pending)
  }

  async exportPNG(): Promise<Blob | null> {
    const objs = this.page.objects
    if (!objs.length) return null
    await this.ensureImages()
    const box = unionRects(objs.map(bboxOf))!
    const pad = 48
    const bw = Math.ceil(box.w + pad * 2)
    const bh = Math.ceil(box.h + pad * 2)
    const scale = Math.min(2, 4096 / Math.max(bw, bh))
    const c = document.createElement('canvas')
    c.width = Math.round(bw * scale)
    c.height = Math.round(bh * scale)
    renderScene(c.getContext('2d')!, objs, { x: pad - box.x, y: pad - box.y, scale: 1 }, bw, bh, {
      dpr: scale,
      grid: false,
      background: '#ffffff',
      getImg: this.getImg,
    })
    return new Promise((res) => c.toBlob(res, 'image/png'))
  }

  /** Render selected strokes to a high-contrast bitmap for OCR. */
  rasterizeStrokes(strokes: StrokeObj[], targetHeight = 120): HTMLCanvasElement {
    const box = unionRects(strokes.map(bboxOf))!
    const k = Math.min(4, Math.max(0.25, targetHeight / Math.max(box.h, 1)))
    const pad = 24
    const c = document.createElement('canvas')
    c.width = Math.ceil(box.w * k + pad * 2)
    c.height = Math.ceil(box.h * k + pad * 2)
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.setTransform(k, 0, 0, k, pad - box.x * k, pad - box.y * k)
    ctx.strokeStyle = '#000'
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    // uniform thick black ink reads best for OCR regardless of the original colour
    ctx.lineWidth = Math.max(4 / k, 2)
    for (const s of strokes) {
      ctx.beginPath()
      ctx.moveTo(s.pts[0], s.pts[1])
      if (s.pts.length === 2) ctx.lineTo(s.pts[0] + 0.1, s.pts[1])
      for (let i = 2; i < s.pts.length; i += 2) ctx.lineTo(s.pts[i], s.pts[i + 1])
      ctx.stroke()
    }
    return c
  }
}
