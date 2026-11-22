export type Tool =
  | 'select'
  | 'pen'
  | 'pencil'
  | 'marker'
  | 'highlighter'
  | 'eraser'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'circle'
  | 'text'

export type StrokeTool = 'pen' | 'pencil' | 'marker' | 'highlighter'
export type ShapeTool = 'line' | 'arrow' | 'rect' | 'circle'

export interface ToolStyle {
  color: string
  width: number
  opacity: number
}

export interface StrokeObj {
  type: 'stroke'
  id: string
  tool: StrokeTool
  color: string
  width: number
  opacity: number
  /** flat [x0, y0, x1, y1, ...] in world coordinates */
  pts: number[]
}

export interface ShapeObj {
  type: ShapeTool
  id: string
  color: string
  width: number
  opacity: number
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface TextObj {
  type: 'text'
  id: string
  x: number
  y: number
  text: string
  size: number
  color: string
  opacity: number
}

export interface ImageObj {
  type: 'image'
  id: string
  x: number
  y: number
  w: number
  h: number
  src: string
}

export type Obj = StrokeObj | ShapeObj | TextObj | ImageObj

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
  page: number
  pageCount: number
  zoom: number
  style: ToolStyle
}

export interface TextEditRequest {
  id: string | null
  /** world coordinates of text origin (top-left) */
  x: number
  y: number
  text: string
  size: number
  color: string
}

export type CursorMode = 'hover' | 'down' | 'pan'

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

export const DEFAULT_STYLES: Record<Tool, ToolStyle> = {
  select: { color: '#1d1d1f', width: 3, opacity: 1 },
  pen: { color: '#1d1d1f', width: 3, opacity: 1 },
  pencil: { color: '#3a3a3c', width: 2, opacity: 0.85 },
  marker: { color: '#007aff', width: 9, opacity: 0.95 },
  highlighter: { color: '#ffcc00', width: 18, opacity: 0.4 },
  eraser: { color: '#000000', width: 28, opacity: 1 },
  line: { color: '#1d1d1f', width: 3, opacity: 1 },
  arrow: { color: '#1d1d1f', width: 3, opacity: 1 },
  rect: { color: '#1d1d1f', width: 3, opacity: 1 },
  circle: { color: '#1d1d1f', width: 3, opacity: 1 },
  text: { color: '#1d1d1f', width: 6, opacity: 1 },
}

/** Font size (world px) for the text tool from its "thickness" setting. */
export const textSizeFromWidth = (w: number) => Math.round(14 + w * 3)
