import { useEffect, useRef, useState } from 'react'
import { COLORS, type EngineState, type EraserMode, type TextAlign, type Tool } from '../engine/types'
import { Icon, type IconName } from './Icons'

interface Props {
  state: EngineState
  onTool: (t: Tool) => void
  onStyle: (p: { color?: string; width?: number; opacity?: number; fill?: string | null; align?: TextAlign }) => void
  onImage: () => void
  onEraserMode: (m: EraserMode) => void
}

type Entry = { tool: Tool; icon: IconName; label: string; key: string }

const SELECT: Entry[] = [
  { tool: 'select', icon: 'select', label: 'Select', key: 'V' },
  { tool: 'lasso', icon: 'lasso', label: 'Lasso select', key: 'S' },
]

const PENS: Entry[] = [
  { tool: 'pen', icon: 'pen', label: 'Ballpoint pen', key: 'P' },
  { tool: 'pencil', icon: 'pencil', label: 'Pencil', key: 'N' },
  { tool: 'marker', icon: 'marker', label: 'Marker', key: 'M' },
  { tool: 'highlighter', icon: 'highlighter', label: 'Highlighter', key: 'H' },
  { tool: 'eraser', icon: 'eraser', label: 'Eraser', key: 'E' },
]

const MORE_PENS: Entry[] = [
  { tool: 'brush', icon: 'brush', label: 'Brush', key: 'B' },
  { tool: 'calligraphy', icon: 'calligraphy', label: 'Calligraphy pen', key: 'C' },
  { tool: 'neon', icon: 'neon', label: 'Neon pen', key: 'G' },
  { tool: 'laser', icon: 'laser', label: 'Laser pointer', key: 'J' },
]

const SHAPES: Entry[] = [
  { tool: 'line', icon: 'line', label: 'Line', key: 'L' },
  { tool: 'arrow', icon: 'arrow', label: 'Arrow', key: 'A' },
  { tool: 'rect', icon: 'rect', label: 'Rectangle', key: 'R' },
  { tool: 'roundRect', icon: 'roundRect', label: 'Rounded rectangle', key: 'D' },
  { tool: 'ellipse', icon: 'circle', label: 'Ellipse', key: 'O' },
  { tool: 'triangle', icon: 'triangle', label: 'Triangle', key: 'Y' },
  { tool: 'polygon', icon: 'polygon', label: 'Polygon', key: 'Q' },
  { tool: 'connector', icon: 'connector', label: 'Connector', key: 'K' },
]

const INSERT: Entry[] = [
  { tool: 'text', icon: 'text', label: 'Text', key: 'T' },
  { tool: 'sticky', icon: 'sticky', label: 'Sticky note', key: 'U' },
]

const SHAPE_TOOLS = new Set<Tool>(SHAPES.map((s) => s.tool))
const PEN_TOOLS = new Set<Tool>(MORE_PENS.map((p) => p.tool))
const HAS_SETTINGS = new Set<Tool>([
  ...PENS.map((p) => p.tool), ...MORE_PENS.map((p) => p.tool), ...SHAPES.map((s) => s.tool),
  'text', 'sticky',
])

function ToolButton({ e, active, onClick }: { e: Entry; active: boolean; onClick: () => void }) {
  return (
    <button
      className="icon-btn"
      data-active={active}
      data-tool={e.tool}
      title={`${e.label} (${e.key})`}
      aria-label={e.label}
      aria-pressed={active}
      onClick={onClick}
    >
      <Icon name={e.icon} />
    </button>
  )
}

export function Toolbar({ state, onTool, onStyle, onImage, onEraserMode }: Props) {
  const [open, setOpen] = useState<'pens' | 'shapes' | null>(null)
  const [lastShape, setLastShape] = useState<Entry>(SHAPES[2])
  const root = useRef<HTMLElement>(null)

  useEffect(() => {
    if (SHAPE_TOOLS.has(state.tool)) {
      const found = SHAPES.find((s) => s.tool === state.tool)
      if (found) setLastShape(found)
    }
  }, [state.tool])

  useEffect(() => {
    if (!open) return
    const away = (ev: PointerEvent) => {
      if (!root.current?.contains(ev.target as Node)) setOpen(null)
    }
    const esc = (ev: KeyboardEvent) => ev.key === 'Escape' && setOpen(null)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const pick = (t: Tool) => {
    onTool(t)
    setOpen(null)
  }
  const shapeActive = SHAPE_TOOLS.has(state.tool)
  const penActive = PEN_TOOLS.has(state.tool)

  return (
    <>
      {HAS_SETTINGS.has(state.tool) && (
        <ToolSettings state={state} onStyle={onStyle} onEraserMode={onEraserMode} />
      )}
      <nav className="toolbar surface" aria-label="Tools" ref={root}>
        <div className="tool-group">
          {SELECT.map((e) => <ToolButton key={e.tool} e={e} active={state.tool === e.tool} onClick={() => pick(e.tool)} />)}
        </div>

        <div className="tool-group">
          {PENS.map((e) => <ToolButton key={e.tool} e={e} active={state.tool === e.tool} onClick={() => pick(e.tool)} />)}
          <div className="flyout-anchor">
            <button
              className="icon-btn"
              data-active={penActive}
              title="More pens"
              aria-label="More pens"
              aria-expanded={open === 'pens'}
              onClick={() => setOpen((v) => (v === 'pens' ? null : 'pens'))}
            >
              <Icon name="more" />
            </button>
            {open === 'pens' && (
              <div className="flyout surface" role="menu" aria-label="More pens">
                {MORE_PENS.map((e) => (
                  <ToolButton key={e.tool} e={e} active={state.tool === e.tool} onClick={() => pick(e.tool)} />
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="tool-group">
          <div className="flyout-anchor">
            <button
              className="icon-btn"
              data-active={shapeActive}
              title="Shapes"
              aria-label="Shapes"
              aria-expanded={open === 'shapes'}
              onClick={() => setOpen((v) => (v === 'shapes' ? null : 'shapes'))}
            >
              <Icon name={lastShape.icon} />
            </button>
            {open === 'shapes' && (
              <div className="flyout surface wide" role="menu" aria-label="Shapes">
                {SHAPES.map((e) => (
                  <ToolButton key={e.tool} e={e} active={state.tool === e.tool} onClick={() => pick(e.tool)} />
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="tool-group">
          {INSERT.map((e) => <ToolButton key={e.tool} e={e} active={state.tool === e.tool} onClick={() => pick(e.tool)} />)}
          <button className="icon-btn" title="Insert image (I)" aria-label="Insert image" onClick={onImage}>
            <Icon name="image" />
          </button>
        </div>
      </nav>
    </>
  )
}

function ToolSettings({ state, onStyle, onEraserMode }: Pick<Props, 'state' | 'onStyle' | 'onEraserMode'>) {
  const { tool, style } = state
  const colorRef = useRef<HTMLInputElement>(null)
  const isEraser = tool === 'eraser'
  const isText = tool === 'text' || tool === 'sticky'
  const isShape = SHAPE_TOOLS.has(tool)
  const custom = !COLORS.includes(style.color)
  const [min, max] = isEraser ? [8, 80] : isText ? [1, 24] : [1, 48]
  const widthLabel = isText ? 'Size' : isEraser ? 'Size' : isShape ? 'Border' : 'Thickness'

  return (
    <div className="settings surface" key={tool} role="group" aria-label={`${tool} settings`}>
      {!isEraser && (
        <div className="swatches">
          {COLORS.map((c) => (
            <button
              key={c}
              className="swatch"
              style={{ background: c }}
              data-active={style.color === c}
              aria-label={`Colour ${c}`}
              onClick={() => onStyle({ color: c })}
            />
          ))}
          <button
            className="swatch custom"
            data-active={custom}
            style={custom ? { background: style.color } : undefined}
            aria-label="Custom colour"
            onClick={() => colorRef.current?.click()}
          >
            <input
              ref={colorRef}
              type="color"
              value={style.color}
              onChange={(e) => onStyle({ color: e.target.value })}
              tabIndex={-1}
            />
          </button>
        </div>
      )}
      {isEraser && (
        <div className="segmented" role="group" aria-label="Eraser mode">
          {(['point', 'stroke', 'area'] as EraserMode[]).map((m) => (
            <button key={m} data-active={state.eraserMode === m} onClick={() => onEraserMode(m)}>
              {m}
            </button>
          ))}
        </div>
      )}
      {isShape && (
        <button
          className="pill-btn flat"
          data-active={!!style.fill}
          title="Toggle shape fill"
          onClick={() => onStyle({ fill: style.fill ? null : style.color })}
        >
          Fill {style.fill ? 'on' : 'off'}
        </button>
      )}
      {tool === 'text' && (
        <div className="segmented" role="group" aria-label="Text alignment">
          {(['left', 'center', 'right'] as TextAlign[]).map((a) => (
            <button key={a} data-active={(style.align ?? 'left') === a} onClick={() => onStyle({ align: a })}>
              {a}
            </button>
          ))}
        </div>
      )}
      <label className="slider-row">
        <span>{widthLabel}</span>
        <input
          type="range"
          min={min}
          max={max}
          step={1}
          value={style.width}
          onChange={(e) => onStyle({ width: Number(e.target.value) })}
        />
        <output>{style.width}</output>
      </label>
      {!isEraser && (
        <label className="slider-row">
          <span>Opacity</span>
          <input
            type="range"
            min={10}
            max={100}
            step={5}
            value={Math.round(style.opacity * 100)}
            onChange={(e) => onStyle({ opacity: Number(e.target.value) / 100 })}
          />
          <output>{Math.round(style.opacity * 100)}%</output>
        </label>
      )}
    </div>
  )
}
