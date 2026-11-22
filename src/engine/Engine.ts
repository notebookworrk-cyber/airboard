import {
  bboxOf,
  cloneObj,
  eraseFromStroke,
  hitTest,
  objectCenter,
  rawBBox,
  rectContains,
  rectsIntersect,
  rotateObj,
  scaleObj,
  textMetrics,
  touchesEraser,
  translateObj,
  unionRects,
} from './geometry'
import { drawObject, handlePoints, renderScene } from './render'
import { CursorLayer, type CursorContext } from './CursorLayer'
import { metrics, type PerfMode } from '../tracking/metrics'
import {
  DEFAULT_STYLES,
  isShapeTool,
  isStrokeTool,
  textSizeFromWidth,
  type Background,
  type BoardDoc,
  type CursorMode,
  type EngineState,
  type EraserMode,
  type ImageObj,
  type Obj,
  type Pt,
  type Rect,
  type ShapeObj,
  type ShapeTool,
  type StickyObj,
  type StrokeObj,
  type StrokeTool,
  type TextEditRequest,
  type TextObj,
  type Theme,
  type Tool,
  type ToolStyle,
  type View,
} from './types'

interface Page {
  objects: Obj[]
  past: Obj[][]
  future: Obj[][]
  view: View
  background: Background
  customBackground: string
}

type Drag =
  | { kind: 'draw'; obj: StrokeObj }
  | { kind: 'shape'; obj: ShapeObj }
  | { kind: 'erase'; last: Pt; base: Obj[] }
  | { kind: 'move'; start: Pt; dx: number; dy: number; ids: Set<string> }
  | { kind: 'marquee'; start: Pt; cur: Pt }
  | { kind: 'lasso'; pts: Pt[] }
  | { kind: 'text'; start: Pt; startScreen: Pt; moved: boolean }
  | { kind: 'pan'; last: Pt }
  | { kind: 'resize'; handle: number; rect: Rect; center: Pt; base: Obj[] }
  | { kind: 'rotate'; center: Pt; angle: number; base: Obj[] }
  | { kind: 'crop'; id: string; start: Pt; cur: Pt }

interface Laser {
  obj: StrokeObj
  born: number
}

const MIN_ZOOM = 0.1
const MAX_ZOOM = 8
const ACCENT = '#007aff'
const HISTORY_LIMIT = 100
const LASER_MS = 1400

const newPage = (): Page => ({
  objects: [],
  past: [],
  future: [],
  view: { x: 0, y: 0, scale: 1 },
  background: 'white',
  customBackground: '#ffffff',
})

let idCounter = 0
const newId = () => `${Date.now().toString(36)}${(idCounter++).toString(36)}`

/** Fill in fields added after the prototype's first document format. */
function normalizeObj(o: Obj): Obj {
  const raw = o as unknown as Record<string, unknown>
  const out: Record<string, unknown> = { rot: 0, locked: false, group: null, ...raw }
  if (raw.type === 'stroke' && !out.tool) out.tool = 'pen'
  if (raw.type === 'text' && !out.align) out.align = 'left'
  if (isShapeTool(raw.type as Tool)) {
    if (out.fill === undefined) out.fill = null
    if (out.sides === undefined) out.sides = 6
  }
  if (raw.type === 'sticky') {
    out.w ??= 220
    out.h ??= 160
    out.size ??= 18
    out.bg ??= '#ffcc00'
  }
  if (raw.type === 'image') {
    out.crop ??= null
    out.flipX ??= false
    out.flipY ??= false
    out.spatial ??= false
    out.opacity ??= 1
  }
  return out as unknown as Obj
}

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Whiteboard engine. Owns two stacked canvases:
 *  - `main`: committed objects, redrawn only when the scene or view changes
 *  - `live`: in-progress stroke, selection, handles, hand cursor – cheap to redraw every frame
 * React never sees per-frame events: it only receives coarse `EngineState` updates.
 */
export class Engine {
  onChange?: (s: EngineState) => void
  onTextEdit?: (req: TextEditRequest) => void
  onNotify?: (msg: string) => void
  onFrameUI?: () => void
  onInteractionStart?: () => void
  /** fired when the persisted document changes (debounced by the board manager) */
  onDocumentChange?: () => void
  /** every animation frame – drives the gesture staleness watchdog, not FPS counters */
  onTick?: (t: number) => void
  /** fired when the spatial overlay selection changes */
  onSpatialChange?: () => void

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
  private lasers: Laser[] = []
  private clipboard: Obj[] | null = null
  private boardId = newId()
  private boardName = 'Untitled board'
  private saveStatus: EngineState['saveStatus'] = 'saved'
  private diagnostics = false

  private dirtyMain = true
  private dirtyRects: Rect[] = []
  private dirtyLive = true
  private dirtyUI = true
  private raf = 0
  private lastEmittedZoom = -1
  private detach: (() => void) | null = null
  private cursorLayer: CursorLayer | null = null
  private perfMode: PerfMode = 'quality'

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
    this.dpr = Math.min(window.devicePixelRatio || 1, this.dprCap())
    for (const c of [this.main, this.live]) {
      c.width = Math.floor(this.w * this.dpr)
      c.height = Math.floor(this.h * this.dpr)
      c.style.width = `${this.w}px`
      c.style.height = `${this.h}px`
    }
    this.invalidate(true, true, true)
  }

  private dprCap() {
    return this.perfMode === 'quality' ? 2 : this.perfMode === 'balanced' ? 1.5 : 1
  }

  get size() {
    return { w: this.w, h: this.h }
  }

  attachCursorLayer(layer: CursorLayer) {
    this.cursorLayer?.destroy()
    this.cursorLayer = layer
  }

  get hasCursorLayer() {
    return !!this.cursorLayer
  }

  get objectCount() {
    return this.page.objects.length
  }

  setPerfMode(mode: PerfMode) {
    if (mode === this.perfMode) return
    this.perfMode = mode
    metrics.setPerfMode(mode)
    this.dpr = Math.min(window.devicePixelRatio || 1, this.dprCap())
    const r = this.main.getBoundingClientRect()
    this.main.width = Math.floor(r.width * this.dpr)
    this.main.height = Math.floor(r.height * this.dpr)
    this.live.width = this.main.width
    this.live.height = this.main.height
    this.invalidate(true, true, true)
  }

  cursorVisual(): CursorContext {
    const st = this.styles[this.tool]
    const radius = (this.tool === 'eraser' ? this.styles.eraser.width / 2 : st.width / 2) * this.view.scale
    return {
      tool: this.tool,
      color: st.color,
      eraserRadiusPx: radius,
      selected: this.selection.size > 0,
      effects: this.perfMode === 'quality' ? 'full' : this.perfMode === 'balanced' ? 'reduced' : 'minimal',
    }
  }

  flashCursorClick() {
    this.cursorLayer?.flashClick()
  }

  /** The dot the user actually sees — used for elementFromPoint targeting. */
  currentCursorPoint(): Pt | null {
    return this.cursorLayer?.currentPoint() ?? null
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now()
    this.onTick?.(now)
    if (this.lasers.length) {
      const before = this.lasers.length
      this.lasers = this.lasers.filter((l) => now - l.born < LASER_MS)
      if (this.lasers.length !== before) this.dirtyLive = true
      if (this.lasers.length) this.dirtyLive = true
    }
    this.cursorLayer?.tick(now)
    if (this.dirtyMain || this.dirtyRects.length) {
      const rect = this.consumeDirtyRect()
      this.dirtyMain = false
      this.renderMain(rect)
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

  /** Union queued damage into one clipped repaint; fall back to a full redraw if it is large. */
  private consumeDirtyRect(): Rect | null {
    if (this.dirtyMain) {
      this.dirtyRects.length = 0
      return null
    }
    if (!this.dirtyRects.length) return null
    const u = unionRects(this.dirtyRects)
    this.dirtyRects.length = 0
    if (!u || u.w * u.h > this.w * this.h * 0.45) return null
    return { x: u.x - 12, y: u.y - 12, w: u.w + 24, h: u.h + 24 }
  }

  private screenRect(world: Rect): Rect {
    const v = this.view
    return { x: world.x * v.scale + v.x, y: world.y * v.scale + v.y, w: world.w * v.scale, h: world.h * v.scale }
  }

  private invalidate(main: boolean, live = true, ui = false, rect?: Rect) {
    if (main) {
      if (rect && !this.dirtyMain) this.dirtyRects.push(rect)
      else this.dirtyMain = true
    }
    if (live) this.dirtyLive = true
    if (ui) this.dirtyUI = true
  }

  /* ───────────────────────── state ───────────────────────── */

  getState(): EngineState {
    const p = this.page
    const sel = this.selectedObjects()
    return {
      tool: this.tool,
      canUndo: p.past.length > 0,
      canRedo: p.future.length > 0,
      selectionCount: this.selection.size,
      selectionHasStrokes: sel.some((o) => o.type === 'stroke'),
      selectionHasImage: sel.some((o) => o.type === 'image'),
      selectionHasText: sel.some((o) => o.type === 'text' || o.type === 'sticky'),
      selectionLocked: sel.some((o) => o.locked),
      page: this.pageIndex,
      pageCount: this.pages.length,
      zoom: this.view.scale,
      style: this.styles[this.tool],
      theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
      background: p.background,
      customBackground: p.customBackground,
      eraserMode: this.eraserMode,
      boardName: this.boardName,
      saveStatus: this.saveStatus,
      docVersion: this.docVersion,
      diagnostics: this.diagnostics,
    }
  }

  private docVersion = 0
  private eraserMode: EraserMode = 'point'

  private emit() {
    this.lastEmittedZoom = Math.round(this.view.scale * 100)
    this.onChange?.(this.getState())
  }

  private documentChanged() {
    this.docVersion++
    this.onDocumentChange?.()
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
    if (patch.align && this.selection.size) {
      const ids = this.selection
      const next = this.page.objects.map((o) =>
        ids.has(o.id) && o.type === 'text' ? { ...o, align: patch.align! } : o,
      )
      if (next.some((o, i) => o !== this.page.objects[i])) this.commit(next)
    }
    this.invalidate(false, true)
    this.emit()
  }

  setEraserMode(mode: EraserMode) {
    this.eraserMode = mode
    this.emit()
  }

  setTheme(t: Theme) {
    document.documentElement.dataset.theme = t
    this.invalidate(true, true)
    this.emit()
  }

  setBackground(bg: Background) {
    this.page.background = bg
    this.invalidate(true, true, true)
    this.emit()
    this.documentChanged()
  }

  setCustomBackground(color: string) {
    this.page.customBackground = color
    this.page.background = 'custom'
    this.invalidate(true, true, true)
    this.emit()
    this.documentChanged()
  }

  setBoardName(name: string) {
    this.boardName = name
    this.emit()
    this.documentChanged()
  }

  setSaveStatus(s: EngineState['saveStatus']) {
    if (this.saveStatus === s) return
    this.saveStatus = s
    this.emit()
  }

  setDiagnostics(on: boolean) {
    this.diagnostics = on
    this.emit()
  }

  get currentStyle() {
    return this.styles[this.tool]
  }

  get boardIdValue() {
    return this.boardId
  }

  /* ───────────────────────── history ───────────────────────── */

  private commit(next: Obj[], dirty?: Rect) {
    const p = this.page
    p.past.push(p.objects)
    if (p.past.length > HISTORY_LIMIT) p.past.shift()
    p.future = []
    p.objects = next
    this.invalidate(true, true, true, dirty ? this.screenRect(dirty) : undefined)
    this.emit()
    this.documentChanged()
    this.onSpatialChange?.()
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
    this.documentChanged()
    this.onSpatialChange?.()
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
    this.documentChanged()
    this.onSpatialChange?.()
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
    this.documentChanged()
    this.onSpatialChange?.()
  }

  duplicatePage() {
    const p = this.page
    const copy: Page = {
      objects: p.objects.map((o) => cloneObj(o, newId(), 0, 0)),
      past: [],
      future: [],
      view: { ...p.view },
      background: p.background,
      customBackground: p.customBackground,
    }
    this.pages.splice(this.pageIndex + 1, 0, copy)
    this.pageIndex++
    this.invalidate(true, true, true)
    this.emit()
    this.documentChanged()
    this.onSpatialChange?.()
  }

  goPage(i: number) {
    if (i < 0 || i >= this.pages.length || i === this.pageIndex) return
    this.cancelDrag()
    this.selection.clear()
    this.pageIndex = i
    this.invalidate(true, true, true)
    this.emit()
    this.onSpatialChange?.()
  }

  deletePage() {
    if (this.pages.length <= 1) return
    this.cancelDrag()
    this.selection.clear()
    this.pages.splice(this.pageIndex, 1)
    this.pageIndex = Math.min(this.pageIndex, this.pages.length - 1)
    this.invalidate(true, true, true)
    this.emit()
    this.documentChanged()
    this.onSpatialChange?.()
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

  private get selectionLocked() {
    return this.selectedObjects().some((o) => o.locked)
  }

  getSelection() {
    return this.selectedObjects()
  }

  private selectionBounds(): Rect | null {
    return unionRects(this.selectedObjects().map(bboxOf))
  }

  /** Selection rectangle in screen pixels (for DOM overlays / handles). */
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
    if (emit) {
      this.emit()
      this.onSpatialChange?.()
    }
  }

  selectAll() {
    this.selection = new Set(this.page.objects.filter((o) => !o.locked).map((o) => o.id))
    this.invalidate(false, true, true)
    this.emit()
    this.onSpatialChange?.()
  }

  deleteSelection() {
    if (!this.selection.size) return
    const sel = this.selection
    this.selection = new Set()
    this.commit(this.page.objects.filter((o) => !sel.has(o.id)))
  }

  duplicateSelection() {
    const sel = this.selectedObjects()
    if (!sel.length) return
    const copies = sel.map((o) => cloneObj(o, newId()))
    this.selection = new Set(copies.map((o) => o.id))
    this.commit([...this.page.objects, ...copies])
  }

  copySelection() {
    const sel = this.selectedObjects()
    this.clipboard = sel.length ? sel.map((o) => cloneObj(o, newId(), 0, 0)) : null
    if (this.clipboard) this.onNotify?.('Copied')
  }

  paste() {
    if (!this.clipboard?.length) return
    const center = this.screenToWorld({ x: this.w / 2, y: this.h / 2 })
    const box = unionRects(this.clipboard.map(bboxOf))!
    const dx = center.x - (box.x + box.w / 2)
    const dy = center.y - (box.y + box.h / 2)
    const copies = this.clipboard.map((o) => cloneObj(o, newId(), dx, dy))
    this.selection = new Set(copies.map((o) => o.id))
    this.commit([...this.page.objects, ...copies])
  }

  groupSelection() {
    const sel = this.selectedObjects()
    if (sel.length < 2) return
    const same = sel[0].group && sel.every((o) => o.group === sel[0].group)
    const g = same ? null : newId()
    const ids = new Set(sel.map((o) => o.id))
    this.commit(this.page.objects.map((o) => (ids.has(o.id) ? { ...o, group: g } : o)))
  }

  ungroupSelection() {
    const sel = this.selectedObjects()
    if (!sel.length) return
    const ids = new Set(sel.map((o) => o.id))
    this.commit(this.page.objects.map((o) => (ids.has(o.id) ? { ...o, group: null } : o)))
  }

  toggleLock() {
    const sel = this.selectedObjects()
    if (!sel.length) return
    const lock = !sel.every((o) => o.locked)
    const ids = new Set(sel.map((o) => o.id))
    this.commit(this.page.objects.map((o) => (ids.has(o.id) ? { ...o, locked: lock } : o)))
  }

  bringForward() {
    const ids = new Set(this.selection)
    const arr = [...this.page.objects]
    for (let i = arr.length - 2; i >= 0; i--) {
      if (ids.has(arr[i].id) && !ids.has(arr[i + 1].id)) {
        ;[arr[i], arr[i + 1]] = [arr[i + 1], arr[i]]
      }
    }
    this.commit(arr)
  }

  sendBackward() {
    const ids = new Set(this.selection)
    const arr = [...this.page.objects]
    for (let i = 1; i < arr.length; i++) {
      if (ids.has(arr[i].id) && !ids.has(arr[i - 1].id)) {
        ;[arr[i], arr[i - 1]] = [arr[i - 1], arr[i]]
      }
    }
    this.commit(arr)
  }

  toggleSpatial() {
    const sel = this.selectedObjects()
    const images = sel.filter((o): o is ImageObj => o.type === 'image')
    if (!images.length) return
    const on = !images.every((o) => o.spatial)
    const ids = new Set(images.map((o) => o.id))
    this.commit(this.page.objects.map((o) => (ids.has(o.id) && o.type === 'image' ? { ...o, spatial: on } : o)))
  }

  flipImage(axis: 'x' | 'y') {
    const ids = new Set(this.selectedObjects().filter((o) => o.type === 'image').map((o) => o.id))
    if (!ids.size) return
    this.commit(
      this.page.objects.map((o) => {
        if (!ids.has(o.id) || o.type !== 'image') return o
        return axis === 'x' ? { ...o, flipX: !o.flipX } : { ...o, flipY: !o.flipY }
      }),
    )
  }

  setCrop(id: string, crop: ImageObj['crop']) {
    this.commit(this.page.objects.map((o) => (o.id === id && o.type === 'image' ? { ...o, crop } : o)))
  }

  startCrop() {
    const sel = this.selectedObjects()
    if (sel.length !== 1 || sel[0].type !== 'image') return
    const o = sel[0] as ImageObj
    const wp = this.screenToWorld({ x: this.w / 2, y: this.h / 2 })
    this.drag = { kind: 'crop', id: o.id, start: wp, cur: wp }
    this.onNotify?.('Drag a rectangle on the image to crop')
    this.invalidate(false, true)
  }

  restoreHandwriting() {
    const sel = this.selectedObjects().filter((o): o is TextObj => o.type === 'text' && !!o.origin?.length)
    if (!sel.length) return
    const ids = new Set(sel.map((o) => o.id))
    const restore = sel.flatMap((o) => o.origin!)
    this.commit([...this.page.objects.filter((o) => !ids.has(o.id)), ...restore])
    this.onNotify?.('Original handwriting restored')
  }

  private topHit(wp: Pt, tolPx: number): Obj | null {
    const tol = tolPx / this.view.scale
    const objs = this.page.objects
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i]
      if (o.locked) continue
      if (hitTest(o, wp, tol)) return o
    }
    return null
  }

  /**
   * Select the object under the screen point. With `cluster`, a hit stroke pulls in
   * neighbouring strokes so a handwritten word/line is selected as one unit.
   */
  selectAt(sp: Pt, cluster: boolean, tolPx = 14): boolean {
    const hit = this.topHit(this.screenToWorld(sp), tolPx)
    this.selection = new Set()
    if (hit) {
      if (hit.group) {
        for (const o of this.page.objects) if (o.group === hit.group) this.selection.add(o.id)
      } else this.selection.add(hit.id)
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
    this.onSpatialChange?.()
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
    const t: TextObj = {
      type: 'text',
      id: newId(),
      rot: 0,
      locked: false,
      group: null,
      x: box.x,
      y: box.y,
      text: text.trim(),
      size,
      color,
      opacity: 1,
      align: this.styles.text.align ?? 'left',
      origin: strokes,
    }
    this.selection = new Set([t.id])
    this.commit([...this.page.objects.filter((o) => !ids.has(o.id)), t])
  }

  /* ───────────────────────── text ───────────────────────── */

  private requestTextEdit(id: string | null, x: number, y: number, sticky = false) {
    const existing = id ? this.page.objects.find((o) => o.id === id) : undefined
    const st = this.styles.text
    const isSticky = sticky || existing?.type === 'sticky'
    const text = existing?.type === 'sticky' || existing?.type === 'text' ? existing.text : ''
    this.onTextEdit?.({
      id,
      x: existing && 'x' in existing ? existing.x : x,
      y: existing && 'y' in existing ? existing.y : y,
      text,
      size:
        existing && 'size' in existing
          ? existing.size
          : isSticky
            ? 18
            : textSizeFromWidth(st.width),
      color: existing && 'color' in existing ? existing.color : st.color,
      sticky: isSticky,
    })
  }

  commitText(req: TextEditRequest, value: string) {
    const text = value.replace(/\s+$/g, '')
    if (req.id) {
      const cur = this.page.objects.find((o) => o.id === req.id)
      if (!cur || (cur.type !== 'text' && cur.type !== 'sticky')) return
      if (cur.text === text) return
      if (!text.trim()) {
        this.selection.delete(req.id)
        this.commit(this.page.objects.filter((o) => o.id !== req.id))
      } else this.commit(this.page.objects.map((o) => (o.id === req.id ? { ...o, text } : o)))
      return
    }
    if (!text.trim()) return
    const st = this.styles.text
    if (req.sticky) {
      const o: StickyObj = {
        type: 'sticky',
        id: newId(),
        rot: 0,
        locked: false,
        group: null,
        x: req.x,
        y: req.y,
        w: 220,
        h: 160,
        text,
        size: req.size,
        color: st.color,
        bg: this.styles.sticky.fill ?? '#ffcc00',
        opacity: 1,
      }
      this.selection = new Set([o.id])
      this.commit([...this.page.objects, o])
      return
    }
    const t: TextObj = {
      type: 'text',
      id: newId(),
      rot: 0,
      locked: false,
      group: null,
      x: req.x,
      y: req.y,
      text,
      size: req.size,
      color: st.color,
      opacity: st.opacity,
      align: st.align ?? 'left',
    }
    this.selection = new Set([t.id])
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
      const maxDim = 1600
      const k = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight))
      const c = document.createElement('canvas')
      c.width = Math.round(img.naturalWidth * k)
      c.height = Math.round(img.naturalHeight * k)
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
      const keepAlpha = /png|gif|webp|svg/.test(file.type)
      const src = c.toDataURL(keepAlpha ? 'image/png' : 'image/jpeg', 0.9)
      const vw = (this.w / this.view.scale) * 0.55
      const vh = (this.h / this.view.scale) * 0.55
      const s = Math.min(1, vw / c.width, vh / c.height)
      const o: ImageObj = {
        type: 'image',
        id: newId(),
        rot: 0,
        locked: false,
        group: null,
        x: this.w / 2 / this.view.scale - (c.width * s) / 2,
        y: this.h / 2 / this.view.scale - (c.height * s) / 2,
        w: c.width * s,
        h: c.height * s,
        src,
        crop: null,
        flipX: false,
        flipY: false,
        spatial: false,
        opacity: 1,
      }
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

  /** DOM overlay data for Spatial Image Mode. */
  spatialCard(): { obj: ImageObj; rect: Rect } | null {
    if (this.selection.size !== 1) return null
    const o = this.page.objects[0] && this.selection.has(this.page.objects[0].id) ? this.page.objects[0] : this.selectedObjects()[0]
    if (!o || o.type !== 'image' || !o.spatial) return null
    const bb = bboxOf(o)
    const tl = this.worldToScreen({ x: bb.x, y: bb.y })
    return { obj: o, rect: { x: tl.x, y: tl.y, w: bb.w * this.view.scale, h: bb.h * this.view.scale } }
  }

  /* ───────────────────────── input (virtual pointer) ───────────────────────── */

  private cancelDrag() {
    if (!this.drag) return
    if (this.drag.kind === 'erase' && this.page.objects !== this.drag.base) this.finishErase(this.drag)
    if (this.drag.kind === 'draw' && this.drag.obj.tool === 'laser') this.pushLaser(this.drag.obj)
    this.drag = null
    this.invalidate(true, true, true)
    this.onSpatialChange?.()
  }

  private finishErase(d: Extract<Drag, { kind: 'erase' }>) {
    const p = this.page
    if (p.objects === d.base) return
    p.past.push(d.base)
    if (p.past.length > HISTORY_LIMIT) p.past.shift()
    p.future = []
    this.emit()
    this.documentChanged()
  }

  private pushLaser(obj: StrokeObj) {
    if (obj.pts.length < 2) return
    this.lasers.push({ obj, born: performance.now() })
    if (this.lasers.length > 8) this.lasers.shift()
  }

  /** Index of a selection handle under a screen point, or -1. */
  private hitHandle(sp: Pt): number {
    if (this.selection.size !== 1) return -1
    const r = this.selectionScreenRect()
    if (!r) return -1
    const hp = handlePoints(r)
    const all = [...hp.points, hp.rotate]
    for (let i = 0; i < all.length; i++) {
      if (Math.hypot(sp.x - all[i].x, sp.y - all[i].y) <= 9) return i
    }
    return -1
  }

  pointerDown(sp: Pt) {
    this.onInteractionStart?.()
    if (this.drag) this.pointerUp()
    const wp = this.screenToWorld(sp)

    if (this.tool === 'select' && !this.selectionLocked) {
      const handle = this.hitHandle(sp)
      if (handle >= 0) {
        const base = this.selectedObjects()
        const rect = this.selectionBounds()!
        const c = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }
        if (handle === 8) {
          this.drag = { kind: 'rotate', center: c, angle: Math.atan2(wp.y - c.y, wp.x - c.x), base }
        } else {
          this.drag = { kind: 'resize', handle, rect, center: c, base }
        }
        this.invalidate(false, true)
        return
      }
    }

    if (this.selection.size) {
      const sb = this.selectionBounds()
      if (sb && rectContains(sb, wp, 8 / this.view.scale) && !isStrokeTool(this.tool) && !isShapeTool(this.tool) && this.tool !== 'eraser') {
        this.drag = { kind: 'move', start: wp, dx: 0, dy: 0, ids: new Set(this.selection) }
        this.invalidate(false, true)
        return
      }
      if (this.tool !== 'select' && this.tool !== 'lasso') this.clearSelection()
    }

    switch (this.tool) {
      case 'select': {
        const hit = this.topHit(wp, 8)
        if (hit) {
          if (!this.selection.has(hit.id)) {
            this.selection = new Set()
            if (hit.group) for (const o of this.page.objects) if (o.group === hit.group) this.selection.add(o.id)
            else this.selection.add(hit.id)
            this.emit()
            this.onSpatialChange?.()
          }
          this.drag = { kind: 'move', start: wp, dx: 0, dy: 0, ids: new Set(this.selection) }
        } else {
          this.clearSelection()
          this.drag = { kind: 'marquee', start: wp, cur: wp }
        }
        break
      }
      case 'lasso':
        this.drag = { kind: 'lasso', pts: [wp] }
        break
      case 'pen':
      case 'pencil':
      case 'marker':
      case 'brush':
      case 'calligraphy':
      case 'neon':
      case 'highlighter':
      case 'laser': {
        const st = this.styles[this.tool]
        this.drag = {
          kind: 'draw',
          obj: {
            type: 'stroke',
            id: newId(),
            rot: 0,
            locked: false,
            group: null,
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
      case 'roundRect':
      case 'ellipse':
      case 'triangle':
      case 'polygon':
      case 'connector': {
        const st = this.styles[this.tool]
        this.drag = {
          kind: 'shape',
          obj: {
            type: this.tool as ShapeTool,
            id: newId(),
            rot: 0,
            locked: false,
            group: null,
            color: st.color,
            width: st.width,
            opacity: st.opacity,
            fill: st.fill,
            sides: this.tool === 'polygon' ? Math.max(3, Math.min(12, Math.round(st.width))) : Math.max(4, st.width * 3),
            x1: wp.x,
            y1: wp.y,
            x2: wp.x,
            y2: wp.y,
          },
        }
        break
      }
      case 'eraser': {
        if (this.eraserMode === 'stroke') {
          const hit = this.topHit(wp, 8 / this.view.scale)
          if (hit) this.commit(this.page.objects.filter((o) => o.id !== hit.id))
          return
        }
        if (this.eraserMode === 'area') {
          this.drag = { kind: 'marquee', start: wp, cur: wp }
          return
        }
        const d: Extract<Drag, { kind: 'erase' }> = { kind: 'erase', last: wp, base: this.page.objects }
        this.drag = d
        this.eraseSegment(wp, wp)
        break
      }
      case 'sticky':
      case 'text':
        this.drag = { kind: 'text', start: wp, startScreen: sp, moved: false }
        break
      case 'image':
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
      case 'move': {
        d.dx = wp.x - d.start.x
        d.dy = wp.y - d.start.y
        const boxes = this.selectedObjects()
          .filter((o) => d.ids.has(o.id))
          .flatMap((o) => {
            const b = bboxOf(o)
            return [b, { x: b.x + d.dx, y: b.y + d.dy, w: b.w, h: b.h }]
          })
        const damage = unionRects(boxes)
        this.invalidate(true, true, true, damage ? this.screenRect(damage) : undefined)
        return
      }
      case 'marquee':
        d.cur = wp
        break
      case 'lasso':
        d.pts.push(wp)
        break
      case 'crop':
        d.cur = wp
        break
      case 'text':
        if (Math.hypot(sp.x - d.startScreen.x, sp.y - d.startScreen.y) > 6) d.moved = true
        break
      case 'pan':
        this.panBy(sp.x - d.last.x, sp.y - d.last.y)
        d.last = sp
        break
      case 'resize': {
        const anchor = this.resizeAnchor(d)
        const fx = Math.max(0.05, Math.abs(wp.x - anchor.x) / Math.max(1, Math.abs(d.rect.w)))
        const fy = Math.max(0.05, Math.abs(wp.y - anchor.y) / Math.max(1, Math.abs(d.rect.h)))
        const before = d.base.map(bboxOf)
        this.previewResize(d, wp, fx, fy)
        const damage = unionRects([...before, ...this.selectedObjects().map(bboxOf)])
        this.invalidate(true, true, false, damage ? this.screenRect(damage) : undefined)
        return
      }
      case 'rotate': {
        const a = Math.atan2(wp.y - d.center.y, wp.x - d.center.x)
        const delta = a - d.angle
        const before = d.base.map(bboxOf)
        this.page.objects = this.page.objects.map((o) => {
          const b = d.base.find((x) => x.id === o.id)
          return b ? { ...o, rot: b.rot + delta } : o
        })
        const damage = unionRects([...before, ...this.selectedObjects().map(bboxOf)])
        this.invalidate(true, true, false, damage ? this.screenRect(damage) : undefined)
        return
      }
    }
    this.invalidate(false, true)
  }

  private resizeAnchor(d: Extract<Drag, { kind: 'resize' }>): Pt {
    const { rect, handle } = d
    // The anchor is the handle opposite the one being dragged.
    const x = handle === 0 || handle === 1 || handle === 6 || handle === 7 ? rect.x + rect.w : rect.x
    const y = handle === 0 || handle === 1 || handle === 2 ? rect.y + rect.h : rect.y
    return { x: handle === 1 || handle === 5 ? rect.x + rect.w / 2 : x, y: handle === 3 || handle === 7 ? rect.y + rect.h / 2 : y }
  }

  private previewResize(d: Extract<Drag, { kind: 'resize' }>, wp: Pt, fx: number, fy: number) {
    const anchor = this.resizeAnchor(d)
    void wp
    const edgeX = d.handle === 1 || d.handle === 5
    const edgeY = d.handle === 3 || d.handle === 7
    this.page.objects = this.page.objects.map((o) => {
      const b = d.base.find((x) => x.id === o.id)
      if (!b) return o
      const sx = edgeX ? 1 : fx
      const sy = edgeY ? 1 : fy
      const scaled = scaleObj(b, sx, sy)
      const bc = objectCenter(b)
      const nc = { x: anchor.x + (bc.x - anchor.x) * sx, y: anchor.y + (bc.y - anchor.y) * sy }
      return translateObj(scaled, nc.x - bc.x, nc.y - bc.y)
    })
  }

  pointerUp(trimPts = 0) {
    const d = this.drag
    if (!d) return
    this.drag = null
    switch (d.kind) {
      case 'draw': {
        const p = d.obj.pts
        if (trimPts > 0 && p.length > 2 + trimPts * 2) p.length -= trimPts * 2
        if (d.obj.tool === 'laser') this.pushLaser(d.obj)
        else this.commit([...this.page.objects, d.obj], bboxOf(d.obj))
        break
      }
      case 'shape': {
        const o = d.obj
        if (Math.hypot(o.x2 - o.x1, o.y2 - o.y1) * this.view.scale > 3) {
          this.commit([...this.page.objects, o], bboxOf(o))
        }
        break
      }
      case 'erase':
        this.finishErase(d)
        break
      case 'move':
        if (Math.abs(d.dx) + Math.abs(d.dy) > 0.01) {
          this.commit(this.page.objects.map((o) => (d.ids.has(o.id) ? translateObj(o, d.dx, d.dy) : o)))
        }
        break
      case 'resize':
      case 'rotate': {
        // previewResize / rotate already mutated the working copy; push one history entry
        const p = this.page
        p.past.push(d.base)
        if (p.past.length > HISTORY_LIMIT) p.past.shift()
        p.future = []
        this.emit()
        this.documentChanged()
        break
      }
      case 'crop': {
        const o = this.page.objects.find((x) => x.id === d.id)
        if (o?.type === 'image') {
          const img = this.getImg(o)
          if (img) {
            const sx = Math.min(d.start.x, d.cur.x)
            const sy = Math.min(d.start.y, d.cur.y)
            const sw = Math.abs(d.cur.x - d.start.x)
            const sh = Math.abs(d.cur.y - d.start.y)
            if (sw > 8 && sh > 8) {
              const crop = {
                x: Math.max(0, ((sx - o.x) / o.w) * (o.crop?.w ?? img.naturalWidth) + (o.crop?.x ?? 0)),
                y: Math.max(0, ((sy - o.y) / o.h) * (o.crop?.h ?? img.naturalHeight) + (o.crop?.y ?? 0)),
                w: Math.max(1, (sw / o.w) * (o.crop?.w ?? img.naturalWidth)),
                h: Math.max(1, (sh / o.h) * (o.crop?.h ?? img.naturalHeight)),
              }
              const ratio = o.w / o.h
              const fitted = { ...crop, w: Math.min(crop.w, (o.crop?.w ?? img.naturalWidth) - crop.x), h: Math.min(crop.h, (o.crop?.h ?? img.naturalHeight) - crop.y) }
              fitted.h = Math.min(fitted.h, fitted.w / ratio, (o.crop?.h ?? img.naturalHeight) - fitted.y)
              fitted.w = Math.min(fitted.w, fitted.h * ratio, (o.crop?.w ?? img.naturalWidth) - fitted.x)
              this.setCrop(o.id, fitted)
            }
          }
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
        if (this.tool === 'eraser') {
          const keep = this.page.objects.filter((o) => !o.locked && !rectsIntersect(bboxOf(o), r))
          if (keep.length !== this.page.objects.length) this.commit(keep)
        } else {
          this.selection = new Set(
            r.w * this.view.scale > 3 || r.h * this.view.scale > 3
              ? this.page.objects.filter((o) => !o.locked && rectsIntersect(bboxOf(o), r)).map((o) => o.id)
              : [],
          )
          this.emit()
          this.onSpatialChange?.()
        }
        break
      }
      case 'lasso': {
        const box = unionRects(d.pts.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })))!
        this.selection = new Set(
          this.page.objects.filter((o) => !o.locked && rectsIntersect(bboxOf(o), box)).map((o) => o.id),
        )
        this.emit()
        this.onSpatialChange?.()
        break
      }
      case 'text':
        if (!d.moved) this.requestTextEdit(null, d.start.x, d.start.y, this.tool === 'sticky')
        break
      case 'pan':
        break
    }
    this.invalidate(true, true, true)
    this.onSpatialChange?.()
  }

  /** A quick tap (used by the hand controller for "click" without drawing). */
  tap(sp: Pt) {
    if (this.tool === 'select' || this.tool === 'lasso') this.selectAt(sp, false)
    else if (this.tool === 'text' || this.tool === 'sticky') {
      const wp = this.screenToWorld(sp)
      this.requestTextEdit(null, wp.x, wp.y, this.tool === 'sticky')
    }
  }

  /** One call per real tracking observation. Does NOT dirty the committed canvas. */
  setCursor(sp: Pt | null, mode: CursorMode = 'hover', confidence = 1) {
    this.cursor = sp ? { x: sp.x, y: sp.y, mode } : null
    this.cursorLayer?.pose(sp, mode, confidence)
  }

  private eraseSegment(a: Pt, b: Pt) {
    const r = this.styles.eraser.width / 2
    const out: Obj[] = []
    let changed = false
    let damage: Rect | null = null
    const note = (o: Obj) => {
      damage = damage ? unionRects([damage, bboxOf(o)])! : bboxOf(o)
    }
    for (const o of this.page.objects) {
      if (o.locked) {
        out.push(o)
        continue
      }
      if (o.type === 'stroke') {
        const pieces = eraseFromStroke(o, a, b, r, newId)
        if (pieces) {
          changed = true
          note(o)
          for (const p of pieces) note(p)
          out.push(...pieces)
        } else out.push(o)
      } else if (touchesEraser(o, a, b, r)) {
        changed = true
        note(o)
      } else out.push(o)
    }
    if (changed) {
      this.page.objects = out
      this.pruneSelection()
      this.invalidate(true, true, true, damage ? this.screenRect(damage) : undefined)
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
        if (sel.length === 1 && (sel[0].type === 'text' || sel[0].type === 'sticky')) {
          this.requestTextEdit(sel[0].id, 0, 0)
        }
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

  private background(): { color: string; pattern: 'grid' | 'dotted' | null; gridColor: string } {
    const dark = this.getState().theme === 'dark'
    const gridColor = dark ? 'rgba(255,255,255,0.12)' : '#d2d2d7'
    switch (this.page.background) {
      case 'dark':
        return { color: '#171719', pattern: null, gridColor }
      case 'grid':
        return { color: dark ? '#202024' : '#ffffff', pattern: 'grid', gridColor }
      case 'dotted':
        return { color: dark ? '#202024' : '#ffffff', pattern: 'dotted', gridColor }
      case 'custom':
        return { color: this.page.customBackground, pattern: null, gridColor }
      default:
        return { color: dark ? '#171719' : '#ffffff', pattern: null, gridColor }
    }
  }

  private hiddenObjects(): Set<string> {
    const card = this.spatialCard()
    return card ? new Set([card.obj.id]) : new Set()
  }

  private renderMain(clip: Rect | null = null) {
    const t0 = performance.now()
    const d = this.drag?.kind === 'move' ? this.drag : null
    const bg = this.background()
    renderScene(this.mctx, this.page.objects, this.view, this.w, this.h, {
      dpr: this.dpr,
      background: bg.color,
      pattern: bg.pattern,
      patternColor: bg.gridColor,
      getImg: this.getImg,
      moving: d ? { ids: d.ids, dx: d.dx, dy: d.dy } : undefined,
      hidden: this.hiddenObjects(),
      clip: clip ?? undefined,
      effects: this.perfMode === 'performance' ? 'minimal' : this.perfMode === 'balanced' ? 'reduced' : 'full',
    })
    metrics.markCanvasPaint('main', performance.now() - t0)
  }

  private renderLive() {
    const t0 = performance.now()
    const c = this.lctx
    const { dpr, view } = this
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, this.w * dpr, this.h * dpr)

    const k = dpr * view.scale
    c.setTransform(k, 0, 0, k, dpr * view.x, dpr * view.y)
    const d = this.drag
    const liveEffects = this.perfMode === 'performance' ? 'minimal' : 'reduced'
    if (d && (d.kind === 'draw' || d.kind === 'shape')) drawObject(c, d.obj, this.getImg, false, liveEffects)

    // laser strokes fade out without entering the document
    const now = performance.now()
    for (const l of this.lasers) {
      const age = (now - l.born) / LASER_MS
      c.save()
      c.globalAlpha = Math.max(0, 1 - age) * l.obj.opacity
      drawObject(c, l.obj, this.getImg, false, 'minimal')
      c.restore()
    }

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
      if (this.selection.size === 1 && !this.selectionLocked) {
        const hp = handlePoints(sel)
        c.fillStyle = '#ffffff'
        c.strokeStyle = ACCENT
        c.lineWidth = 1.5
        for (const p of hp.points) {
          c.beginPath()
          c.roundRect(p.x - 4, p.y - 4, 8, 8, 2)
          c.fill()
          c.stroke()
        }
        c.beginPath()
        c.moveTo(hp.rotate.x, hp.points[0].y)
        c.lineTo(hp.rotate.x, hp.rotate.y + 5)
        c.stroke()
        c.beginPath()
        c.arc(hp.rotate.x, hp.rotate.y, 6, 0, Math.PI * 2)
        c.fill()
        c.stroke()
      }
    }

    if (d?.kind === 'marquee' || d?.kind === 'crop') {
      const a = this.worldToScreen(d.start)
      const b = this.worldToScreen(d.cur)
      c.fillStyle = d.kind === 'crop' ? 'rgba(0,122,255,0.12)' : 'rgba(0,122,255,0.08)'
      c.strokeStyle = ACCENT
      c.lineWidth = 1
      c.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
      c.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
    }
    if (d?.kind === 'lasso' && d.pts.length > 1) {
      c.beginPath()
      d.pts.forEach((p, i) => {
        const s = this.worldToScreen(p)
        if (i === 0) c.moveTo(s.x, s.y)
        else c.lineTo(s.x, s.y)
      })
      c.closePath()
      c.fillStyle = 'rgba(0,122,255,0.08)'
      c.fill()
      c.strokeStyle = ACCENT
      c.setLineDash([5, 4])
      c.stroke()
      c.setLineDash([])
    }

    metrics.markCanvasPaint('live', performance.now() - t0)
  }

  /* ───────────────────────── document / export ───────────────────────── */

  getDocument(): BoardDoc {
    return {
      version: 1,
      id: this.boardId,
      name: this.boardName,
      pages: this.pages.map((p) => ({
        objects: p.objects.map((o) => ({ ...o })),
        view: { ...p.view },
        background: p.background,
        customBackground: p.customBackground,
      })),
      updatedAt: Date.now(),
      thumbnail: null,
    }
  }

  loadDocument(doc: BoardDoc) {
    this.cancelDrag()
    this.boardId = doc.id
    this.boardName = doc.name
    this.pages = doc.pages.map((p) => ({
      objects: p.objects.map(normalizeObj),
      past: [],
      future: [],
      view: { ...p.view },
      background: p.background ?? 'white',
      customBackground: p.customBackground ?? '#ffffff',
    }))
    if (!this.pages.length) this.pages = [newPage()]
    this.pageIndex = 0
    this.selection.clear()
    this.imgs.clear()
    this.lasers = []
    this.invalidate(true, true, true)
    this.emit()
    this.onSpatialChange?.()
  }

  async ensureImages() {
    const pending: Promise<unknown>[] = []
    for (const o of this.page.objects) {
      if (o.type !== 'image') continue
      const img = this.imgs.get(o.id) ?? (this.getImg(o), this.imgs.get(o.id)!)
      if (img && !(img.complete && img.naturalWidth)) {
        pending.push(new Promise((res) => ((img.onload = res), (img.onerror = res))))
      }
    }
    await Promise.all(pending)
  }

  async exportPNG(): Promise<Blob | null> {
    const objs = this.page.objects.filter((o) => o.type !== 'image' || !o.spatial)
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
    const bg = this.background()
    renderScene(c.getContext('2d')!, objs, { x: pad - box.x, y: pad - box.y, scale: 1 }, bw, bh, {
      dpr: scale,
      background: bg.color === '#ffffff' ? '#ffffff' : '#ffffff',
      pattern: null,
      getImg: this.getImg,
    })
    return new Promise((res) => c.toBlob(res, 'image/png'))
  }

  async exportSVG(): Promise<string> {
    await this.ensureImages()
    const box = unionRects(this.page.objects.map(bboxOf)) ?? { x: 0, y: 0, w: this.w, h: this.h }
    const pad = 32
    const w = Math.ceil(box.w + pad * 2)
    const h = Math.ceil(box.h + pad * 2)
    const parts: string[] = []
    const ox = pad - box.x
    const oy = pad - box.y
    for (const o of this.page.objects) {
      if (o.type === 'stroke' && o.tool === 'laser') continue
      const rot = o.rot ? ` transform="rotate(${(o.rot * 180) / Math.PI} ${objectCenter(o).x + ox} ${objectCenter(o).y + oy})"` : ''
      const op = ` opacity="${o.opacity}"`
      if (o.type === 'stroke') {
        const d = o.pts.map((v, i) => `${i % 2 ? 'L' : i ? ' ' : 'M'}${v + (i % 2 ? oy : ox)}`).join(' ')
        parts.push(`<path d="${d}" stroke="${o.color}" stroke-width="${o.width}" stroke-linecap="round" fill="none"${op}${rot}/>`)
      } else if (o.type === 'image') {
        parts.push(`<image href="${o.src}" x="${o.x + ox}" y="${o.y + oy}" width="${o.w}" height="${o.h}"${rot}/>`)
      } else if (o.type === 'text') {
        const align = o.align ?? 'left'
        const w = textMetrics(o.text, o.size).w
        const anchor = align === 'center' ? o.x + ox + w / 2 : align === 'right' ? o.x + ox + w : o.x + ox
        const at = align === 'left' ? '' : ` text-anchor="${align}"`
        const lines = o.text.split('\n').map((line, i) =>
          `<text x="${anchor}" y="${o.y + oy + o.size + i * o.size * 1.28}" font-size="${o.size}" fill="${o.color}"${at}>${escapeXml(line)}</text>`,
        )
        parts.push(`<g${op}${rot}>${lines.join('')}</g>`)
      } else if (o.type === 'sticky') {
        parts.push(
          `<g${rot}><rect x="${o.x + ox}" y="${o.y + oy}" width="${o.w}" height="${o.h}" rx="6" fill="${o.bg}"/>` +
            `<text x="${o.x + ox + 14}" y="${o.y + oy + o.size + 16}" font-size="${o.size}" fill="${o.color}">${escapeXml(o.text)}</text></g>`,
        )
      } else if (o.type !== 'line' && o.type !== 'arrow' && o.type !== 'connector') {
        const x = Math.min(o.x1, o.x2) + ox
        const y = Math.min(o.y1, o.y2) + oy
        const bw2 = Math.abs(o.x2 - o.x1)
        const bh2 = Math.abs(o.y2 - o.y1)
        const fill = o.fill ? ` fill="${o.fill}" fill-opacity="0.35"` : ' fill="none"'
        let shape = ''
        if (o.type === 'rect' || o.type === 'roundRect') {
          shape = `<rect x="${x}" y="${y}" width="${bw2}" height="${bh2}" rx="${o.type === 'roundRect' ? o.sides : 0}"${fill}/>`
        } else if (o.type === 'ellipse') {
          shape = `<ellipse cx="${x + bw2 / 2}" cy="${y + bh2 / 2}" rx="${bw2 / 2}" ry="${bh2 / 2}"${fill}/>`
        } else {
          const pts: string[] = []
          const n = o.type === 'triangle' ? 3 : o.sides
          for (let i = 0; i < n; i++) {
            const a = -Math.PI / 2 + (i * Math.PI * 2) / n
            pts.push(`${x + bw2 / 2 + Math.cos(a) * bw2 / 2},${y + bh2 / 2 + Math.sin(a) * bh2 / 2}`)
          }
          shape = `<polygon points="${pts.join(' ')}"${fill}/>`
        }
        parts.push(`<g stroke="${o.color}" stroke-width="${o.width}"${op}${rot}>${shape}</g>`)
      } else {
        parts.push(
          `<line x1="${o.x1 + ox}" y1="${o.y1 + oy}" x2="${o.x2 + ox}" y2="${o.y2 + oy}" stroke="${o.color}" stroke-width="${o.width}"${op}${rot}/>`,
        )
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="#ffffff"/>${parts.join('')}</svg>`
  }

  exportPDF() {
    const w = window.open('', '_blank')
    if (!w) {
      this.onNotify?.('Allow pop-ups to export PDF')
      return
    }
    void this.exportSVG().then((svg) => {
      w.document.write(
        `<!doctype html><html><head><title>${escapeXml(this.boardName)}</title><style>@page{margin:12mm}body{margin:0}svg{max-width:100%}</style></head><body>${svg}<script>window.onload=()=>window.print()<\/script></body></html>`,
      )
      w.document.close()
    })
  }

  renderThumbnail(): string {
    const objs = this.page.objects.filter((o) => o.type !== 'image' || !o.spatial)
    const c = document.createElement('canvas')
    c.width = 240
    c.height = 150
    const ctx = c.getContext('2d')!
    const bg = this.background()
    if (!objs.length) {
      ctx.fillStyle = bg.color
      ctx.fillRect(0, 0, 240, 150)
      return c.toDataURL('image/jpeg', 0.6)
    }
    const box = unionRects(objs.map(bboxOf))!
    const scale = Math.min(220 / box.w, 130 / box.h)
    const view: View = { x: 12 - box.x * scale, y: 10 - box.y * scale, scale }
    renderScene(ctx, objs, view, 240, 150, {
      dpr: 1,
      background: '#ffffff',
      pattern: null,
      getImg: this.getImg,
    })
    return c.toDataURL('image/jpeg', 0.6)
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
    ctx.fillStyle = '#000'
    ctx.lineWidth = Math.max(4 / k, 2)
    for (const s of strokes) {
      ctx.save()
      if (s.rot) {
        const cen = objectCenter(s)
        ctx.translate(cen.x, cen.y)
        ctx.rotate(s.rot)
        ctx.translate(-cen.x, -cen.y)
      }
      ctx.beginPath()
      ctx.moveTo(s.pts[0], s.pts[1])
      if (s.pts.length === 2) ctx.lineTo(s.pts[0] + 0.1, s.pts[1])
      for (let i = 2; i < s.pts.length; i += 2) ctx.lineTo(s.pts[i], s.pts[i + 1])
      ctx.stroke()
      ctx.restore()
    }
    return c
  }

  /** Strokes grouped into text lines for word-aware recognition. */
  strokeLines(strokes: StrokeObj[]): StrokeObj[][] {
    const sorted = [...strokes].sort((a, b) => {
      const ab = rawBBox(a)
      const bb = rawBBox(b)
      return ab.y - bb.y || ab.x - bb.x
    })
    const lines: StrokeObj[][] = []
    let current: StrokeObj[] = []
    let band: Rect | null = null
    for (const s of sorted) {
      const b = rawBBox(s)
      if (!band) {
        band = { ...b }
        current = [s]
        continue
      }
      const lineH = Math.max(band.h, b.h)
      const overlaps = b.y <= band.y + band.h + lineH * 0.45 && b.y + b.h >= band.y - lineH * 0.45
      if (overlaps) {
        band = unionRects([band, b])!
        current.push(s)
      } else {
        lines.push(current)
        band = { ...b }
        current = [s]
      }
    }
    if (current.length) lines.push(current)
    return lines
  }
}
