import { useRef } from 'react'
import { COLORS, type EngineState, type Tool } from '../engine/types'
import { Icon, type IconName } from './Icons'

interface Props {
  state: EngineState
  onTool: (t: Tool) => void
  onStyle: (p: { color?: string; width?: number; opacity?: number }) => void
  onImage: () => void
}

const GROUPS: { tool: Tool; icon: IconName; label: string; key: string }[][] = [
  [{ tool: 'select', icon: 'select', label: 'Select', key: 'V' }],
  [
    { tool: 'pen', icon: 'pen', label: 'Pen', key: 'P' },
    { tool: 'pencil', icon: 'pencil', label: 'Pencil', key: 'N' },
    { tool: 'marker', icon: 'marker', label: 'Marker', key: 'M' },
    { tool: 'highlighter', icon: 'highlighter', label: 'Highlighter', key: 'H' },
    { tool: 'eraser', icon: 'eraser', label: 'Eraser', key: 'E' },
  ],
  [
    { tool: 'line', icon: 'line', label: 'Line', key: 'L' },
    { tool: 'arrow', icon: 'arrow', label: 'Arrow', key: 'A' },
    { tool: 'rect', icon: 'rect', label: 'Rectangle', key: 'R' },
    { tool: 'circle', icon: 'circle', label: 'Circle', key: 'O' },
  ],
  [{ tool: 'text', icon: 'text', label: 'Text', key: 'T' }],
]

const HAS_SETTINGS = new Set<Tool>([
  'pen', 'pencil', 'marker', 'highlighter', 'eraser', 'line', 'arrow', 'rect', 'circle', 'text',
])

export function Toolbar({ state, onTool, onStyle, onImage }: Props) {
  return (
    <>
      {HAS_SETTINGS.has(state.tool) && <ToolSettings state={state} onStyle={onStyle} />}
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
                onClick={() => onTool(t.tool)}
              >
                <Icon name={t.icon} />
              </button>
            ))}
          </div>
        ))}
        <div className="tool-group">
          <button className="icon-btn" title="Insert image (I)" aria-label="Insert image" onClick={onImage}>
            <Icon name="image" />
          </button>
        </div>
      </nav>
    </>
  )
}

function ToolSettings({ state, onStyle }: Pick<Props, 'state' | 'onStyle'>) {
  const { tool, style } = state
  const colorRef = useRef<HTMLInputElement>(null)
  const isEraser = tool === 'eraser'
  const isText = tool === 'text'
  const custom = !COLORS.includes(style.color)
  const [min, max] = isEraser ? [8, 80] : isText ? [1, 24] : [1, 40]
  const widthLabel = isText ? 'Size' : isEraser ? 'Size' : 'Thickness'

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
