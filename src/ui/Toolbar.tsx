import { useRef } from 'react'
import { COLORS, type EngineState, type EraserMode, type Tool } from '../engine/types'
import { Icon, type IconName } from './Icons'

interface Props {
  state: EngineState
  onTool: (t: Tool) => void
  onStyle: (p: { color?: string; width?: number; opacity?: number; fill?: string | null }) => void
  onImage: () => void
  onEraserMode: (m: EraserMode) => void
}

const GROUPS: { tool: Tool; icon: IconName; label: string; key: string }[][] = [
  [
    { tool: 'select', icon: 'select', label: 'Select', key: 'V' },
    { tool: 'lasso', icon: 'lasso', label: 'Lasso', key: 'S' },
  ],
  [
    { tool: 'pen', icon: 'pen', label: 'Ballpoint pen', key: 'P' },
    { tool: 'pencil', icon: 'pencil', label: 'Pencil', key: 'N' },
    { tool: 'marker', icon: 'marker', label: 'Marker', key: 'M' },
    { tool: 'brush', icon: 'brush', label: 'Brush', key: 'B' },
    { tool: 'calligraphy', icon: 'calligraphy', label: 'Calligraphy pen', key: 'C' },
    { tool: 'neon', icon: 'neon', label: 'Neon pen', key: 'G' },
    { tool: 'highlighter', icon: 'highlighter', label: 'Highlighter', key: 'H' },
    { tool: 'laser', icon: 'laser', label: 'Laser pointer', key: 'J' },
    { tool: 'eraser', icon: 'eraser', label: 'Eraser', key: 'E' },
  ],
  [
    { tool: 'line', icon: 'line', label: 'Line', key: 'L' },
    { tool: 'arrow', icon: 'arrow', label: 'Arrow', key: 'A' },
    { tool: 'rect', icon: 'rect', label: 'Rectangle', key: 'R' },
    { tool: 'roundRect', icon: 'roundRect', label: 'Rounded rectangle', key: 'D' },
    { tool: 'ellipse', icon: 'circle', label: 'Ellipse', key: 'O' },
    { tool: 'triangle', icon: 'triangle', label: 'Triangle', key: 'Y' },
    { tool: 'polygon', icon: 'polygon', label: 'Polygon', key: 'Q' },
    { tool: 'connector', icon: 'connector', label: 'Connector', key: 'K' },
  ],
  [
    { tool: 'text', icon: 'text', label: 'Text', key: 'T' },
    { tool: 'sticky', icon: 'sticky', label: 'Sticky note', key: 'U' },
    { tool: 'image', icon: 'image', label: 'Insert image', key: 'I' },
  ],
]

const SHAPE_TOOLS = new Set<Tool>(['line', 'arrow', 'rect', 'roundRect', 'ellipse', 'triangle', 'polygon', 'connector'])
const HAS_SETTINGS = new Set<Tool>([
  'pen', 'pencil', 'marker', 'brush', 'calligraphy', 'neon', 'highlighter', 'laser',
  'eraser', 'line', 'arrow', 'rect', 'roundRect', 'ellipse', 'triangle', 'polygon', 'connector', 'text', 'sticky',
])

export function Toolbar({ state, onTool, onStyle, onImage, onEraserMode }: Props) {
  return (
    <>
      {HAS_SETTINGS.has(state.tool) && (
        <ToolSettings state={state} onStyle={onStyle} onEraserMode={onEraserMode} />
      )}
      <nav className="toolbar surface" aria-label="Tools">
        {GROUPS.map((g, i) => (
          <div className="tool-group" key={i}>
            {g.map((t) => (
              <button
                key={t.tool}
                className="icon-btn"
                data-active={state.tool === t.tool}
                title={`${t.label} (${t.key})`}
                aria-label={t.label}
                aria-pressed={state.tool === t.tool}
                onClick={() => (t.tool === 'image' ? onImage() : onTool(t.tool))}
              >
                <Icon name={t.icon} />
              </button>
            ))}
          </div>
        ))}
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
    <div className="settings surface" key={tool} role="group" aria-label="Tool settings">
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
