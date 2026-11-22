import { useEffect, useRef, useState } from 'react'
import type * as React from 'react'
import type { Engine } from '../engine/Engine'
import type { Background, Theme } from '../engine/types'
import { bus } from '../tracking/bus'
import { normaliseBounds, QUALITY_LABEL, saveTrackingConfig, type PerfMode, type Quality, type TrackingConfig } from '../tracking/config'
import { calibratePinch, classify, reachRegion, type HandFrame, type RawGesture } from '../tracking/gestures'
import { metrics, type MetricsSnapshot } from '../tracking/metrics'
import type { BoardManager } from '../storage/boardManager'
import type { BoardMeta } from '../storage/db'
import { Icon, type IconName } from './Icons'

const closeOnScrim = (e: React.PointerEvent, close: () => void) => {
  if (e.target === e.currentTarget) close()
}

/* ───────────────────────── settings ───────────────────────── */

interface SettingsProps {
  engine: Engine
  config: TrackingConfig
  onConfig: (c: TrackingConfig) => void
  onClose: () => void
  onCalibrate: () => void
  onCalibratePinch: () => void
  onBoards: () => void
  onHelp: () => void
  onTutorial: () => void
}

export function SettingsDialog({ engine, config, onConfig, onClose, onCalibrate, onCalibratePinch, onBoards, onHelp, onTutorial }: SettingsProps) {
  const state = engine.getState()
  const [tab, setTab] = useState<'appearance' | 'hand' | 'system'>('appearance')
  const [hud, setHud] = useState(() => {
    try { return localStorage.getItem('airboard.hud') === '1' } catch { return false }
  })
  const patch = (p: Partial<TrackingConfig>) => {
    const next = { ...config, ...p }
    saveTrackingConfig(next)
    onConfig(next)
  }

  return (
    <div className="scrim" onPointerDown={(e) => closeOnScrim(e, onClose)}>
      <div className="sheet settings-sheet surface" role="dialog" aria-label="Settings">
        <header>
          <h2>Settings</h2>
          <button className="icon-btn small" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="tabs">
          {(['appearance', 'hand', 'system'] as const).map((t) => (
            <button key={t} data-active={tab === t} onClick={() => setTab(t)}>
              {t === 'appearance' ? 'Appearance' : t === 'hand' ? 'Hand tracking' : 'System'}
            </button>
          ))}
        </div>
        <div className="sheet-body">
          {tab === 'appearance' && (
            <>
              <Section title="Theme">
                <Choices<Theme>
                  value={state.theme}
                  options={[
                    ['light', 'Light', 'sun'],
                    ['dark', 'Dark', 'moon'],
                  ]}
                  onChange={(v) => engine.setTheme(v)}
                />
              </Section>
              <Section title="Page background">
                <Choices<Background>
                  value={state.background}
                  options={[
                    ['white', 'Plain', 'pen'],
                    ['grid', 'Grid', 'grid'],
                    ['dotted', 'Dots', 'grid'],
                    ['dark', 'Dark', 'moon'],
                    ['custom', 'Custom', 'settings'],
                  ]}
                  onChange={(v) => engine.setBackground(v)}
                />
                {state.background === 'custom' && (
                  <label className="field-row">
                    <span>Colour</span>
                    <input type="color" value={state.customBackground} onChange={(e) => engine.setCustomBackground(e.target.value)} />
                  </label>
                )}
              </Section>
            </>
          )}

          {tab === 'hand' && (
            <>
              <Section title="Hand">
                <label className="field-row">
                  <span>Dominant hand</span>
                  <select value={config.dominantHand} onChange={(e) => patch({ dominantHand: e.target.value as TrackingConfig['dominantHand'] })}>
                    <option value="auto">Either (fastest)</option>
                    <option value="Left">Left</option>
                    <option value="Right">Right</option>
                  </select>
                </label>
                <Toggle label="Mirror camera" checked={config.mirrored} onChange={(v) => patch({ mirrored: v })} />
                <Toggle label="Dwell to click (hover 0.7 s)" checked={config.dwellClick} onChange={(v) => patch({ dwellClick: v })} />
                <Toggle label="Reduce decorative motion" checked={config.reduceMotion} onChange={(v) => patch({ reduceMotion: v })} />
                <Toggle label="Open-palm writing" checked={config.palmWriting} onChange={(v) => patch({ palmWriting: v })} />
                <Toggle label="Double-thumb selection (experimental)" checked={config.doubleThumb} onChange={(v) => patch({ doubleThumb: v })} />
                <Toggle label="Show landmarks in preview" checked={config.showLandmarks} onChange={(v) => patch({ showLandmarks: v })} />
                <Toggle
                  label="Show input diagnostics"
                  checked={hud}
                  onChange={(v) => {
                    try { localStorage.setItem('airboard.hud', v ? '1' : '0') } catch { /* storage disabled */ }
                    setHud(v)
                  }}
                />
              </Section>
              <Section title="Cursor">
                <Slider label="Cursor speed" min={0.2} max={1} step={0.02} value={config.sensitivity} onChange={(v) => patch({ sensitivity: v })} />
                <p className="hint">Lower is slower and more precise. 1.0 uses your full calibrated reach; the screen stays reachable at every speed.</p>
                <Slider
                  label="Jitter smoothing"
                  min={0}
                  max={100}
                  step={1}
                  value={Math.round(((3 - config.minCutoff) / 2.7) * 100)}
                  format={(v) => String(Math.round(v))}
                  onChange={(v) => patch({ minCutoff: Number((3 - (v / 100) * 2.7).toFixed(3)) })}
                />
                <Slider
                  label="Writing smoothness"
                  min={0}
                  max={100}
                  step={1}
                  value={config.writingStability}
                  format={(v) => String(Math.round(v))}
                  onChange={(v) => patch({ writingStability: v })}
                />
                <p className="hint">Applies to the pen only. Higher values steady your handwriting; the cursor keeps its own, more responsive smoothing.</p>
                <Slider label="Stability" min={0.5} max={3} step={0.1} value={config.gestureStability} onChange={(v) => patch({ gestureStability: v })} />
                <Slider
                  label="Responsiveness"
                  min={0.001}
                  max={0.05}
                  step={0.001}
                  value={config.beta}
                  format={(v) => v.toFixed(3)}
                  onChange={(v) => patch({ beta: v })}
                />
                {(() => {
                  const r = reachRegion(config.bounds, config.sensitivity)
                  return <p className="hint">Mapping: gain {r.gainX.toFixed(1)}× / {r.gainY.toFixed(1)}× · reach {r.x0.toFixed(2)}–{r.x1.toFixed(2)}, {r.y0.toFixed(2)}–{r.y1.toFixed(2)}. Gain above 2× means a small hand movement covers a lot of screen.</p>
                })()}
              </Section>
              <Section title="Calibration">
                <button className="pill-btn primary" onClick={onCalibrate}>
                  <Icon name="hand" size={16} /> Calibrate camera & gestures
                </button>
                <button className="pill-btn" onClick={onCalibratePinch}>
                  <Icon name="hand" size={16} /> {config.pinchCalibrated ? 'Recalibrate pinch' : 'Calibrate pinch only'}
                </button>
                <p className="hint">Saved on this device. You only need to redo it if the camera or your setup changes.</p>
                <button className="pill-btn" onClick={onTutorial}>
                  <Icon name="tutorial" size={16} /> Replay getting-started tour
                </button>
              </Section>
            </>
          )}

          {tab === 'system' && (
            <>
              <Section title="Performance">
                <Choices<PerfMode>
                  value={config.perfMode}
                  options={[
                    ['quality', 'High quality', 'sun'],
                    ['balanced', 'Balanced', 'gauge'],
                    ['performance', 'Performance', 'bolt'],
                  ]}
                  onChange={(v) => patch({ perfMode: v })}
                />
                <label className="field-row">
                  <span>Camera quality</span>
                  <select value={config.quality} onChange={(e) => patch({ quality: e.target.value as Quality })}>
                    {(Object.keys(QUALITY_LABEL) as Quality[]).map((q) => (
                      <option key={q} value={q}>
                        {QUALITY_LABEL[q]}
                      </option>
                    ))}
                  </select>
                </label>
                <Toggle label="Adaptive quality" checked={config.adaptive} onChange={(v) => patch({ adaptive: v })} />
                <Toggle label="Performance panel" checked={state.diagnostics} onChange={(v) => engine.setDiagnostics(v)} />
              </Section>
              <Section title="Boards & export">
                <button className="pill-btn" onClick={onBoards}>
                  <Icon name="boards" size={16} /> Manage boards
                </button>
                <div className="button-row">
                  <button className="pill-btn" onClick={() => void exportSvg(engine)}>
                    <Icon name="svg" size={16} /> SVG
                  </button>
                  <button className="pill-btn" onClick={() => engine.exportPDF()}>
                    <Icon name="pdf" size={16} /> PDF
                  </button>
                  <button className="pill-btn" onClick={onHelp}>
                    <Icon name="help" size={16} /> Gestures
                  </button>
                </div>
              </Section>
              <Section title="Privacy">
                <p className="hint">
                  Camera frames are processed on this device only. Nothing is recorded or uploaded. Boards stay in this
                  browser's local storage until you export them.
                </p>
              </Section>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

async function exportSvg(engine: Engine) {
  const svg = await engine.exportSVG()
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'airboard.svg'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="settings-section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

function Choices<T extends string>({ value, options, onChange }: {
  value: T
  options: Array<[T, string, IconName]>
  onChange: (v: T) => void
}) {
  return (
    <div className="choice-grid">
      {options.map(([v, label, icon]) => (
        <button key={v} data-active={value === v} onClick={() => onChange(v)}>
          <Icon name={icon} size={17} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  )
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <i />
    </label>
  )
}

function Slider({ label, min, max, step, value, onChange, format }: {
  label: string
  min: number
  max: number
  step: number
  value: number
  onChange: (v: number) => void
  format?: (v: number) => string
}) {
  return (
    <label className="field-row slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{format ? format(value) : value.toFixed(2)}</output>
    </label>
  )
}

/* ───────────────────────── calibration ───────────────────────── */

type CalStep = 'bounds' | 'cursor' | RawGesture | 'done'
const STEPS: Array<{ id: CalStep; title: string; hint: string }> = [
  { id: 'bounds', title: 'Define your reach', hint: 'Sweep your whole comfortable reach, not just inside the small box. A narrow sweep makes the cursor far too fast.' },
  { id: 'cursor', title: 'Test the cursor', hint: 'Move your index finger around. The dot should follow without lag. Adjust sensitivity later in Settings.' },
  { id: 'pinch', title: 'Pinch', hint: 'Pinch thumb and index together, then open the hand. Repeat three times so we can learn your pinch range.' },
  { id: 'palm', title: 'Open palm', hint: 'Open all five fingers and hold for a moment. Only used if palm writing is enabled.' },
  { id: 'peace', title: 'Peace sign', hint: 'Extend index and middle, fold the others, and move your hand to pan the canvas.' },
  { id: 'none', title: 'Double thumb tap (optional)', hint: 'Tap your thumb toward the index knuckle twice quickly to select. The selection tool always works as a fallback.' },
  { id: 'done', title: 'Ready', hint: 'Calibration is saved on this device.' },
]

export function CalibrationDialog({ config, onConfig, onClose, startStep = 'bounds' }: {
  config: TrackingConfig
  onConfig: (c: TrackingConfig) => void
  onClose: () => void
  startStep?: CalStep
}) {
  const [index, setIndex] = useState(() => Math.max(0, STEPS.findIndex((s) => s.id === startStep)))
  const [progress, setProgress] = useState(0)
  const [seen, setSeen] = useState(false)
  const local = useRef<TrackingConfig>({ ...config })
  const step = STEPS[index]

  useEffect(() => {
    let hits = 0
    let frames = 0
    const start = performance.now()
    let minX = 1
    let minY = 1
    let maxX = 0
    let maxY = 0
    const ratios: number[] = []
    const off = bus.onFrame((f: HandFrame | null) => {
      if (step.id === 'bounds') {
        if (!f) return
        const l = f.lm[8]
        minX = Math.min(minX, l.x)
        maxX = Math.max(maxX, l.x)
        minY = Math.min(minY, l.y)
        maxY = Math.max(maxY, l.y)
        frames++
        const elapsed = performance.now() - start
        const sweep = Math.min((maxX - minX) / 0.4, (maxY - minY) / 0.3, 1)
        setProgress(Math.round(Math.min(1, elapsed / 3000) * sweep * 100))
        // A tiny sweep would map a few centimetres to the whole screen. Require a
        // real reach, then enforce a minimum span so a bad sweep cannot poison
        // the mapping even if tracking spikes recorded a narrow box.
        if (elapsed > 3000 && maxX - minX > 0.32 && maxY - minY > 0.22) {
          const padX = (maxX - minX) * 0.06
          const padY = (maxY - minY) * 0.06
          local.current.bounds = normaliseBounds({
            x0: Math.max(0, minX - padX),
            x1: Math.min(1, maxX + padX),
            y0: Math.max(0, minY - padY),
            y1: Math.min(1, maxY + padY),
          })
          setSeen(true)
        }
        return
      }
      if (step.id === 'cursor') {
        if (f) setSeen(true)
        return
      }
      if (step.id === 'done') return
      if (!f) return
      const th = { enter: local.current.pinchEnter, exit: local.current.pinchExit }
      if (step.id === 'pinch') {
        // Learn this person's actual pinch range rather than assuming a ratio.
        ratios.push(classify(f, false, th).pinch)
        if (ratios.length > 400) ratios.shift()
        const sorted = [...ratios].sort((a, b) => a - b)
        const low = sorted[Math.floor((sorted.length - 1) * 0.08)] ?? 0
        const high = sorted[Math.floor((sorted.length - 1) * 0.92)] ?? 0
        const spread = Math.min(1, Math.max(0, (high - low) / 0.6))
        setProgress(Math.round(Math.min(1, ratios.length / 60) * spread * 100))
        const cal = calibratePinch(ratios)
        if (cal) {
          local.current.pinchEnter = cal.enter
          local.current.pinchExit = cal.exit
          local.current.pinchCalibrated = true
          setSeen(true)
        }
        return
      }
      const raw = classify(f, false, th).gesture
      frames++
      if (raw === step.id) hits++
      if (hits >= 6) setSeen(true)
      setProgress(Math.min(100, Math.round((hits / 6) * 100)))
      void frames
    })
    return off
  }, [step.id])

  const next = () => {
    if (index === STEPS.length - 1) {
      const cfg = { ...local.current }
      saveTrackingConfig(cfg)
      onConfig(cfg)
      onClose()
      return
    }
    setIndex((i) => i + 1)
    setProgress(0)
    setSeen(false)
  }

  return (
    <div className="scrim" onPointerDown={(e) => closeOnScrim(e, onClose)}>
      <div className="sheet cal-sheet surface" role="dialog" aria-label="Calibration">
        <header>
          <h2>Calibrate gestures</h2>
          <button className="icon-btn small" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <div className="cal-step">
          <span className="cal-number">{index + 1} / {STEPS.length}</span>
          <h3>{step.title}</h3>
          <p>{step.hint}</p>
          {step.id === 'bounds' && (
            <div className="cal-box">
              <span className="cal-corner tl" /><span className="cal-corner tr" />
              <span className="cal-corner bl" /><span className="cal-corner br" />
              <Icon name="hand" size={34} />
              <div className="cal-progress"><i style={{ width: `${progress}%` }} /></div>
            </div>
          )}
          {step.id !== 'bounds' && step.id !== 'done' && (
            <div className="cal-progress wide"><i data-active={seen} style={{ width: `${seen ? 100 : progress}%` }} /></div>
          )}
          {seen && step.id !== 'done' && <p className="cal-ok"><Icon name="check" size={15} /> Detected</p>}
          {step.id === 'pinch' && local.current.pinchCalibrated && (
            <p className="hint">Learned pinch: close below {local.current.pinchEnter.toFixed(2)}, release above {local.current.pinchExit.toFixed(2)}.</p>
          )}
        </div>
        <footer>
          <button className="pill-btn" onClick={onClose}>Cancel</button>
          <button className="pill-btn primary" onClick={next} disabled={(step.id === 'bounds' || step.id === 'pinch') && !seen}>
            {index === STEPS.length - 1 ? 'Save' : 'Next'}
          </button>
        </footer>
      </div>
    </div>
  )
}

/* ───────────────────────── diagnostics ───────────────────────── */

export function DiagnosticsPanel({ onClose }: { onClose: () => void }) {
  const [m, setM] = useState<MetricsSnapshot>(() => metrics.snapshot())
  useEffect(() => {
    const id = window.setInterval(() => setM(metrics.snapshot()), 500)
    return () => window.clearInterval(id)
  }, [])
  const row = (label: string, value: string, good?: boolean) => (
    <div className="metric-row" key={label}>
      <span>{label}</span>
      <b data-good={good}>{value}</b>
    </div>
  )
  return (
    <div className="diagnostics surface">
      <header>
        <b><Icon name="gauge" size={15} /> Performance</b>
        <button className="mini-btn" aria-label="Close diagnostics" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </header>
      {row('Hand tracking', `${m.trackFps.toFixed(1)} FPS · min ${m.trackFpsMin.toFixed(1)}`, m.trackFps >= 25)}
      {row('Cursor render', `${m.cursorFps.toFixed(0)} FPS`, m.cursorFps >= 50)}
      {row('Canvas render', `${m.canvasFps.toFixed(0)} paints/s`)}
      <div className="metric-sub">
        {row('Camera frames', `${m.cameraFps.toFixed(1)} FPS`)}
        {row('Paint cost*', `main ${m.mainPaintMs.toFixed(1)} · live ${m.livePaintMs.toFixed(1)} ms`)}
      </div>
      {row('Inference', `${m.inferMs.toFixed(1)} ms · p50 ${m.inferP50.toFixed(1)} · p95 ${m.inferP95.toFixed(1)}`)}
      {row('Capture → detect*', `${m.detectMs.toFixed(0)} ms · p50 ${m.detectP50.toFixed(0)} · p95 ${m.detectP95.toFixed(0)}`)}
      {row('Cursor delay*', `${m.paintDelayMs.toFixed(0)} ms`)}
      {row('Ink jitter', `${m.inkJitterPx.toFixed(1)} px · ${m.inkSpikes} spikes`, m.inkJitterPx <= 2)}
      {row('Dropped', String(m.dropped))}
      {row('Confidence', m.confidence.toFixed(2))}
      {row('State', m.state)}
      {row('Gesture', m.gesture)}
      {row('Mode', `${m.perfMode} · ${m.quality} · ${m.delegate}`)}
      {row('Busy*', `${m.busyPct.toFixed(1)}%`)}
      {row('Heap', m.heapMB ? `${m.heapMB.toFixed(0)} MB` : 'n/a')}
      <p className="hint">
        Tracking FPS counts real inferences only. Cursor/canvas counts are actual paints, not display refresh.
        * estimates — see README.
      </p>
    </div>
  )
}

/* ───────────────────────── boards ───────────────────────── */

export function BoardsDialog({ manager, currentId, onClose }: { manager: BoardManager; currentId: string; onClose: () => void }) {
  const [boards, setBoards] = useState<BoardMeta[]>(manager.list)
  const [editing, setEditing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const refresh = async () => {
    await manager.refresh()
    setBoards([...manager.list])
  }
  useEffect(() => void refresh(), [])
  const act = async (fn: () => Promise<void>) => {
    await fn()
    await refresh()
  }

  return (
    <div className="scrim" onPointerDown={(e) => closeOnScrim(e, onClose)}>
      <div className="sheet boards-sheet surface" role="dialog" aria-label="Boards">
        <header>
          <h2>Boards</h2>
          <button className="icon-btn small" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <button className="pill-btn primary wide-btn" onClick={() => void act(() => manager.create())}>
          <Icon name="plus" size={16} /> New board
        </button>
        <div className="board-list">
          {boards.map((b) => (
            <div className="board-item" key={b.id} data-active={b.id === currentId}>
              <div className="board-thumb">
                {b.thumbnail ? <img src={b.thumbnail} alt="" /> : <Icon name="boards" size={20} />}
              </div>
              {editing === b.id ? (
                <input
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={() => void act(() => manager.rename(b.id, name)).then(() => setEditing(null))}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  }}
                />
              ) : (
                <button className="board-name" onClick={() => void act(() => manager.open(b.id)).then(onClose)}>
                  {b.name}
                </button>
              )}
              <span className="board-date">{new Date(b.updatedAt).toLocaleDateString()}</span>
              <div className="board-actions">
                <button className="mini-btn" title="Rename" onClick={() => { setEditing(b.id); setName(b.name) }}>
                  <Icon name="pen" size={14} />
                </button>
                <button className="mini-btn" title="Duplicate" onClick={() => void act(() => manager.duplicate(b.id))}>
                  <Icon name="duplicate" size={14} />
                </button>
                <button className="mini-btn" title="Delete" onClick={() => void act(() => manager.remove(b.id))}>
                  <Icon name="trash" size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/* ───────────────────────── spatial card ───────────────────────── */

export function SpatialCard({ engine }: { engine: Engine }) {
  const [card, setCard] = useState(() => engine.spatialCard())
  const ref = useRef<HTMLDivElement>(null)
  const hand = useRef({ x: 0.5, y: 0.5 })
  const tilt = useRef({ x: 0, y: 0 })

  useEffect(() => {
    engine.onSpatialChange = () => setCard(engine.spatialCard())
    setCard(engine.spatialCard())
    return () => {
      engine.onSpatialChange = undefined
    }
  }, [engine])

  useEffect(() => bus.onFrame((f) => {
    if (f) hand.current = { x: f.lm[8].x, y: f.lm[8].y }
  }), [])

  useEffect(() => {
    let raf = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const el = ref.current
      const c = engine.spatialCard()
      if (!el || !c) return
      const r = c.rect
      el.style.transform = `translate(${r.x}px, ${r.y}px)`
      el.style.width = `${r.w}px`
      el.style.height = `${r.h}px`
      const tx = Math.max(-14, Math.min(14, (hand.current.x - 0.5) * -28))
      const ty = Math.max(-14, Math.min(14, (hand.current.y - 0.5) * 24))
      tilt.current.x += (tx - tilt.current.x) * 0.12
      tilt.current.y += (ty - tilt.current.y) * 0.12
      el.style.setProperty('--tx', `${tilt.current.x.toFixed(2)}deg`)
      el.style.setProperty('--ty', `${tilt.current.y.toFixed(2)}deg`)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [engine, card])

  if (!card) return null
  const o = card.obj
  return (
    <div className="spatial-root" ref={ref} aria-label="Spatial image">
      <div className="spatial-card" data-back={o.flipY}>
        <div className="spatial-face front">
          <img src={o.src} alt="" draggable={false} />
          <span className="spatial-tag">Spatial</span>
          <button className="mini-btn flip" title="Flip card" onClick={() => engine.flipImage('y')}>
            <Icon name="flip" size={15} />
          </button>
        </div>
        <div className="spatial-face back">
          <div className="back-mark"><Icon name="spatial" size={28} /></div>
          <b>AirBoard</b>
          <span>Spatial view</span>
          <p>Designed reverse face — not a reconstruction of the photo's back.</p>
          <button className="mini-btn flip" title="Flip back" onClick={() => engine.flipImage('y')}>
            <Icon name="flip" size={15} />
          </button>
        </div>
        <i className="edge right" /><i className="edge bottom" />
      </div>
    </div>
  )
}
