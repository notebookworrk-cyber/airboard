export type Tool =
  | 'select'
  | 'pen'
  | 'pencil'
  | 'marker'
  | 'brush'
  | 'calligraphy'
  | 'neon'
  | 'highlighter'
  | 'laser'
  | 'eraser'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'roundRect'
  | 'ellipse'
  | 'triangle'
  | 'polygon'
  | 'connector'
  | 'text'
  | 'sticky'
  | 'lasso'
  | 'image'

export type StrokeTool = 'pen' | 'pencil' | 'marker' | 'brush' | 'calligraphy' | 'neon' | 'highlighter' | 'laser'
export type ShapeTool = 'line' | 'arrow' | 'rect' | 'roundRect' | 'ellipse' | 'triangle' | 'polygon' | 'connector'
export type EraserMode = 'point' | 'stroke' | 'area'
export type Background = 'white' | 'dark' | 'grid' | 'dotted' | 'custom'
export type Theme = 'light' | 'dark'

export type TextAlign = 'left' | 'center' | 'right'

export interface ToolStyle {
  color: string
  width: number
  opacity: number
  /** shape fill; null means outline only */
  fill: string | null
  /** text block alignment */
  align?: TextAlign
}

interface BaseObj {
  id: string
  /** rotation in radians about the object centre */
  rot: number
  locked: boolean
  group: string | null
}

export interface StrokeObj extends BaseObj {
  type: 'stroke'
  tool: StrokeTool
  color: string
  width: number
  opacity: number
  /** flat [x0, y0, x1, y1, ...] in world coordinates */
  pts: number[]
}

export interface ShapeObj extends BaseObj {
  type: ShapeTool
  color: string
  width: number
  opacity: number
  fill: string | null
  x1: number
  y1: number
  x2: number
  y2: number
  /** polygon sides / rounded rectangle radius, driven by the thickness slider */
  sides: number
}

export interface TextObj extends BaseObj {
  type: 'text'
  x: number
  y: number
  text: string
  size: number
  color: string
  opacity: number
  align: TextAlign
  /** original ink kept so a conversion can be undone without the history stack */
  origin?: StrokeObj[]
}

export interface StickyObj extends BaseObj {
  type: 'sticky'
  x: number
  y: number
  w: number
  h: number
  text: string
  size: number
  color: string
  bg: string
  opacity: number
}

export interface ImageObj extends BaseObj {
  type: 'image'
  x: number
  y: number
  w: number
  h: number
  src: string
  crop: { x: number; y: number; w: number; h: number } | null
  flipX: boolean
  flipY: boolean
  spatial: boolean
  opacity: number
}

export type Obj = StrokeObj | ShapeObj | TextObj | StickyObj | ImageObj

export interface View {
  x: number
  y: number
  scale: number
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface Pt {
  x: number
  y: number
}

export interface EngineState {
  tool: Tool
  canUndo: boolean
  canRedo: boolean
  selectionCount: number
  selectionHasStrokes: boolean
  selectionHasImage: boolean
  selectionHasText: boolean
  selectionLocked: boolean
  page: number
  pageCount: number
  zoom: number
  style: ToolStyle
  theme: Theme
  background: Background
  customBackground: string
  eraserMode: EraserMode
  boardName: string
  saveStatus: 'saved' | 'saving' | 'error'
  docVersion: number
  diagnostics: boolean
}

export interface TextEditRequest {
  id: string | null
  x: number
  y: number
  text: string
  size: number
  color: string
  sticky: boolean
}

export type CursorMode = 'hover' | 'down' | 'pan' | 'ui' | 'eraser'

export interface BoardDoc {
  version: 1
  id: string
  name: string
  pages: Array<{
    objects: Obj[]
    view: View
    background: Background
    customBackground: string
  }>
  updatedAt: number
  thumbnail: string | null
}

export const COLORS = [
  '#1d1d1f',
  '#ff3b30',
  '#ff9500',
  '#ffcc00',
  '#34c759',
  '#007aff',
  '#af52de',
  '#8e8e93',
]

const style = (color: string, width: number, opacity = 1, fill: string | null = null): ToolStyle => ({
  color,
  width,
  opacity,
  fill,
})

export const DEFAULT_STYLES: Record<Tool, ToolStyle> = {
  select: style('#1d1d1f', 3),
  pen: style('#1d1d1f', 3),
  pencil: style('#3a3a3c', 2, 0.85),
  marker: style('#007aff', 9, 0.95),
  brush: style('#007aff', 12),
  calligraphy: style('#1d1d1f', 10),
  neon: style('#34c759', 8),
  highlighter: style('#ffcc00', 18, 0.4),
  laser: style('#ff3b30', 8, 0.85),
  eraser: style('#000000', 28),
  line: style('#1d1d1f', 3),
  arrow: style('#1d1d1f', 3),
  rect: style('#1d1d1f', 3),
  roundRect: style('#1d1d1f', 3),
  ellipse: style('#1d1d1f', 3),
  triangle: style('#1d1d1f', 3),
  polygon: style('#1d1d1f', 3, 1, null),
  connector: style('#1d1d1f', 3),
  text: style('#1d1d1f', 6),
  sticky: style('#1d1d1f', 5, 1, '#ffcc00'),
  lasso: style('#1d1d1f', 3),
  image: style('#1d1d1f', 3),
}

/** Font size (world px) for the text tool from its "thickness" setting. */
export const textSizeFromWidth = (w: number) => Math.round(14 + w * 3)

export const isStrokeTool = (t: Tool): t is StrokeTool =>
  t === 'pen' || t === 'pencil' || t === 'marker' || t === 'brush' || t === 'calligraphy' ||
  t === 'neon' || t === 'highlighter' || t === 'laser'

export const isShapeTool = (t: Tool): t is ShapeTool =>
  t === 'line' || t === 'arrow' || t === 'rect' || t === 'roundRect' || t === 'ellipse' ||
  t === 'triangle' || t === 'polygon' || t === 'connector'

export const isDrawingTool = (t: Tool) => isStrokeTool(t) || isShapeTool(t)
