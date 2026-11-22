import { useCallback, useEffect, useRef, useState } from 'react'
import { Engine } from './engine/Engine'
import { CursorLayer } from './engine/CursorLayer'
import type { EngineState, TextEditRequest, Tool } from './engine/types'
import { BoardManager } from './storage/boardManager'
import { bus } from './tracking/bus'
import { loadTrackingConfig, type TrackingConfig } from './tracking/config'
import { GestureController } from './tracking/gestures'
import { HandTracker } from './tracking/HandTracker'
import { metrics } from './tracking/metrics'
import { Icon } from './ui/Icons'
import { ConvertDialog, HelpPopover, TextEditor } from './ui/Overlays'
import { BoardsDialog, CalibrationDialog, DiagnosticsPanel, SettingsDialog, SpatialCard } from './ui/Panels'
import { Toolbar } from './ui/Toolbar'
import { Tutorial, tutorialSeen } from './ui/Tutorial'
import { WebcamPreview } from './ui/WebcamPreview'

const TOOL_HINTS: Partial<Record<Tool, string>> = {
  pen: 'Hold pinch to write. Release to finish the stroke.',
  pencil: 'Hold pinch to sketch fine, textured lines.',
  marker: 'Hold pinch to write a broad, opaque line.',
  highlighter: 'Hold pinch to highlight — strokes blend underneath.',
  brush: 'Hold pinch; stroke width follows your speed.',
  calligraphy: 'Hold pinch; line width follows direction.',
  neon: 'Hold pinch to draw a glowing line.',
  laser: 'Hold pinch to point — laser marks fade away.',
  eraser: 'Hold pinch and move over ink to erase. Size is in the panel above.',
  select: 'Point at an object and pinch to select. Drag the handles to resize or rotate.',
  lasso: 'Hold pinch and draw a loop to select several objects.',
  line: 'Hold pinch, drag, then release to place the line.',
  arrow: 'Hold pinch, drag, then release to place the arrow.',
  rect: 'Hold pinch and drag to draw a rectangle.',
  roundRect: 'Hold pinch and drag to draw a rounded rectangle.',
  ellipse: 'Hold pinch and drag to draw an ellipse.',
  triangle: 'Hold pinch and drag to draw a triangle.',
  polygon: 'Hold pinch and drag; thickness sets the number of sides.',
  connector: 'Hold pinch and drag to connect two points.',
  text: 'Pinch where you want text, then type.',
  sticky: 'Pinch to place a sticky note, then type.',
  image: 'Drop an image here, or press I to insert one.',
}

const KEY_TOOLS: Record<string, Tool> = {
  v: 'select', s: 'lasso', p: 'pen', n: 'pencil', m: 'marker', b: 'brush', c: 'calligraphy',
  g: 'neon', h: 'highlighter', j: 'laser', e: 'eraser', l: 'line', a: 'arrow', r: 'rect',
  d: 'roundRect', o: 'ellipse', y: 'triangle', q: 'polygon', k: 'connector', t: 'text', u: 'sticky',
}

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLCanvasElement>(null)
  const liveRef = useRef<HTMLCanvasElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  const toastTimer = useRef(0)

  const [engine, setEngine] = useState<Engine | null>(null)
  const [tracking, setTracking] = useState<{ tracker: HandTracker; controller: GestureController } | null>(null)
  const [manager, setManager] = useState<BoardManager | null>(null)
  const [config, setConfig] = useState<TrackingConfig>(() => loadTrackingConfig())
  const [es, setEs] = useState<EngineState | null>(null)
  const [textReq, setTextReq] = useState<TextEditRequest | null>(null)
  const [convert, setConvert] = useState(false)
  const [help, setHelp] = useState(false)
  const [settings, setSettings] = useState(false)
  const [calibrate, setCalibrate] = useState(false)
  const [pinchOnly, setPinchOnly] = useState(false)
  const [boards, setBoards] = useState(false)
  const [preview, setPreview] = useState(true)
  const [tutorial, setTutorial] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const say = useCallback((msg: string) => {
    setToast(msg)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 2600)
  }, [])

  /* engine + tracker lifecycle */
  useEffect(() => {
    const eng = new Engine(mainRef.current!, liveRef.current!)
    eng.attach(hostRef.current!)
    const cursorLayer = new CursorLayer(hostRef.current!, () => eng.cursorVisual())
    eng.attachCursorLayer(cursorLayer)
    // Density comes from the cursor's rAF samples, not from detection frames.
    cursorLayer.setInkSink((p) => eng.pointerMove(p))
    eng.onChange = setEs
    eng.onTextEdit = setTextReq
    eng.onNotify = say
    eng.onInteractionStart = () => {
      const a = document.activeElement
      if (a instanceof HTMLTextAreaElement && a.classList.contains('text-editor')) a.blur()
    }
    eng.onFrameUI = () => {
      const el = pillRef.current
      if (!el) return
      const r = eng.selectionScreenRect()
      if (!r) {
        el.dataset.show = 'false'
        return
      }
      const w = el.offsetWidth || 160
      let y = r.y - 60
      if (y < 76) y = r.y + r.h + 20
      y = Math.min(window.innerHeight - 150, Math.max(76, y))
      const x = Math.min(window.innerWidth - w - 12, Math.max(12, r.x + r.w / 2 - w / 2))
      el.style.transform = `translate(${x}px, ${y}px)`
      el.dataset.show = 'true'
    }

    const controller = new GestureController(eng, config)
    controller.onGesture = (l) => {
      bus.gesture?.(l)
      metrics.setGesture(l)
    }
    controller.onState = (s, score) => bus.state?.(s, score)
    eng.onTick = (t) => controller.tick(t)
    const tracker = new HandTracker({
      onFrame: (f, t) => {
        controller.update(f, t)
        bus.emitFrame(f)
      },
      onStatus: (s, d) => {
        bus.status?.(s, d)
        if (s === 'off' || s === 'error') controller.releaseAll()
      },
      onStats: (fps, ms, delegate) => bus.stats?.(fps, ms, delegate),
    })
    tracker.setConfig(config)

    ;(window as unknown as { __airboard?: Engine }).__airboard = eng
    // Devtools handle for testing the gesture pipeline without a camera.
    ;(window as unknown as { __airboardTracking?: unknown }).__airboardTracking = { controller, tracker, metrics }

    const bm = new BoardManager(eng)
    bm.bindPageLifecycle()
    void bm.init().then(() => setManager(bm))

    setEngine(eng)
    setTracking({ tracker, controller })
    setEs(eng.getState())
    return () => {
      tracker.stop()
      cursorLayer.destroy()
      eng.destroy()
    }
    // config is applied through the effect below; read once at construction.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [say])

  const previousHand = useRef(config.dominantHand)
  useEffect(() => {
    if (!tracking) return
    tracking.controller.setConfig(config)
    tracking.tracker.setConfig(config)
    engine?.setPerfMode(config.perfMode)
    if (previousHand.current !== config.dominantHand) {
      previousHand.current = config.dominantHand
      if (tracking.tracker.isRunning) tracking.tracker.restart()
    }
  }, [config, tracking, engine])

  useEffect(() => {
    const reduced = config.perfMode === 'performance' || config.reduceMotion
    document.documentElement.dataset.motion = reduced ? 'reduced' : 'full'
  }, [config.perfMode, config.reduceMotion])

  useEffect(() => {
    if (!tutorialSeen()) {
      const t = window.setTimeout(() => setTutorial(true), 600)
      return () => window.clearTimeout(t)
    }
  }, [])

  const tool = es?.tool
  useEffect(() => {
    if (!tool) return
    setHint(TOOL_HINTS[tool] ?? null)
    const t = window.setTimeout(() => setHint(null), 4200)
    return () => window.clearTimeout(t)
  }, [tool])

  useEffect(() => {
    engine?.onFrameUI?.()
  }, [engine, es?.selectionCount, es?.selectionHasStrokes, es?.selectionHasImage])

  /* keyboard, clipboard, paste, drop */
  useEffect(() => {
    if (!engine) return
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement &&
      (t.tagName === 'TEXTAREA' || t instanceof HTMLInputElement && ['text', 'color', 'range', 'number'].includes(t.type))

    const down = (e: KeyboardEvent) => {
      if (typing(e.target)) return
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (e.code === 'Space') {
        e.preventDefault()
        engine.spaceDown = true
        hostRef.current?.classList.add('panning')
        return
      }
      if (mod && k === 'z') {
        e.preventDefault()
        e.shiftKey ? engine.redo() : engine.undo()
      } else if (mod && k === 'y') {
        e.preventDefault()
        engine.redo()
      } else if (mod && k === 'a') {
        e.preventDefault()
        engine.selectAll()
      } else if (mod && k === 'c') {
        e.preventDefault()
        engine.copySelection()
      } else if (mod && k === 'v') {
        e.preventDefault()
        engine.paste()
      } else if (mod && k === 'd') {
        e.preventDefault()
        engine.duplicateSelection()
      } else if (mod && k === 's') {
        e.preventDefault()
        void manager?.saveNow()
      } else if (mod) return
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        engine.deleteSelection()
      } else if (e.key === 'Escape') {
        engine.clearSelection()
        setConvert(false)
        setHelp(false)
        setSettings(false)
        setCalibrate(false)
        setBoards(false)
      } else if (e.key === '?' || (e.shiftKey && k === '/')) setHelp(true)
      else if (e.key === '+' || e.key === '=') engine.zoomBy(1.2)
      else if (e.key === '-') engine.zoomBy(1 / 1.2)
      else if (e.key === '0') engine.resetView()
      else if (k === 'i') fileRef.current?.click()
      else if (KEY_TOOLS[k]) engine.setTool(KEY_TOOLS[k])
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        engine.spaceDown = false
        hostRef.current?.classList.remove('panning')
      }
    }
    const paste = (e: ClipboardEvent) => {
      if (typing(e.target)) return
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'))
      if (f) {
        e.preventDefault()
        void engine.addImageFile(f)
      }
    }
    const over = (e: DragEvent) => e.preventDefault()
    const drop = (e: DragEvent) => {
      e.preventDefault()
      const f = [...(e.dataTransfer?.files ?? [])].find((x) => x.type.startsWith('image/'))
      if (f) void engine.addImageFile(f)
    }
    const blur = () => (engine.spaceDown = false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('paste', paste)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('paste', paste)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
      window.removeEventListener('blur', blur)
    }
  }, [engine, manager])

  const exportPng = async () => {
    if (!engine || !es) return
    const blob = await engine.exportPNG()
    if (!blob) return say('Nothing to export yet')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `airboard-page-${es.page + 1}.png`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    say('Exported as PNG')
  }

  const updateConfig = (c: TrackingConfig) => setConfig(c)

  return (
    <div className="app" data-preview={preview}>
      <div className="stage" ref={hostRef} data-tool={es?.tool}>
        <canvas ref={mainRef} className="layer" />
        <canvas ref={liveRef} className="layer live" />
      </div>

      {engine && es && tracking && (
        <>
          <div className="top-left surface bar">
            <button className="brand" title="Boards" onClick={() => setBoards(true)}>
              <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
                <rect width="32" height="32" rx="8" fill="#007aff" />
                <path d="M9 21c3-8 5-10 7-6s4 2 7-5" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <b>AirBoard</b>
            </button>
            <span className="sep" />
            <input
              className="board-name-input"
              value={es.boardName}
              aria-label="Board name"
              onChange={(e) => engine.setBoardName(e.target.value)}
              onBlur={() => void manager?.saveNow()}
            />
            <span className="save-dot" data-status={es.saveStatus} title={`${es.saveStatus}`} />
            <span className="sep" />
            <button className="icon-btn small" aria-label="Previous page" disabled={es.page === 0} onClick={() => engine.goPage(es.page - 1)}>
              <Icon name="left" size={18} />
            </button>
            <span className="page-count" aria-live="polite">
              {es.page + 1} / {es.pageCount}
            </span>
            <button className="icon-btn small" aria-label="Next page" disabled={es.page === es.pageCount - 1} onClick={() => engine.goPage(es.page + 1)}>
              <Icon name="right" size={18} />
            </button>
            <button className="icon-btn small" title="New page" aria-label="New page" onClick={() => engine.addPage()}>
              <Icon name="plus" size={18} />
            </button>
            <button className="icon-btn small" title="Duplicate page" aria-label="Duplicate page" onClick={() => engine.duplicatePage()}>
              <Icon name="duplicate" size={16} />
            </button>
            {es.pageCount > 1 && (
              <button className="icon-btn small" aria-label="Delete page" title="Delete this page" onClick={() => engine.deletePage()}>
                <Icon name="trash" size={16} />
              </button>
            )}
          </div>

          <div className="top-right surface bar">
            <button className="icon-btn" aria-label="Undo" title="Undo (⌘Z)" disabled={!es.canUndo} onClick={() => engine.undo()}>
              <Icon name="undo" />
            </button>
            <button className="icon-btn" aria-label="Redo" title="Redo (⇧⌘Z)" disabled={!es.canRedo} onClick={() => engine.redo()}>
              <Icon name="redo" />
            </button>
            <span className="sep" />
            <button className="icon-btn" aria-label="Export PNG" title="Export page as PNG" onClick={() => void exportPng()}>
              <Icon name="download" />
            </button>
            <button className="icon-btn" aria-label="Clear canvas" title="Clear canvas (undoable)" onClick={() => engine.clear()}>
              <Icon name="trash" />
            </button>
            <span className="sep" />
            {!preview && (
              <button className="icon-btn" aria-label="Show camera" title="Show camera" onClick={() => setPreview(true)}>
                <Icon name="eye" />
              </button>
            )}
            <button className="icon-btn" aria-label="Performance" title="Performance panel" data-active={es.diagnostics} onClick={() => engine.setDiagnostics(!es.diagnostics)}>
              <Icon name="gauge" />
            </button>
            <button className="icon-btn" aria-label="Gesture guide" title="Gesture guide" onClick={() => setHelp(true)}>
              <Icon name="help" />
            </button>
            <button className="icon-btn" aria-label="Settings" title="Settings" onClick={() => setSettings(true)}>
              <Icon name="settings" />
            </button>
          </div>

          <div className="zoom surface bar">
            <button className="icon-btn small" aria-label="Zoom out" onClick={() => engine.zoomBy(1 / 1.2)}>
              <Icon name="minus" size={18} />
            </button>
            <button className="zoom-val" title="Reset zoom (0)" onClick={() => engine.resetView()}>
              {Math.round(es.zoom * 100)}%
            </button>
            <button className="icon-btn small" aria-label="Zoom in" onClick={() => engine.zoomBy(1.2)}>
              <Icon name="plus" size={18} />
            </button>
          </div>

          <Toolbar
            state={es}
            onTool={(t) => engine.setTool(t)}
            onStyle={(p) => engine.setStyle(p)}
            onImage={() => fileRef.current?.click()}
            onEraserMode={(m) => engine.setEraserMode(m)}
          />

          {preview && <WebcamPreview tracker={tracking.tracker} controller={tracking.controller} config={config} onCalibrate={() => setCalibrate(true)} onHide={() => setPreview(false)} />}
          <SpatialCard engine={engine} />

          {es.selectionCount > 0 && (
            <div className="selbar surface" ref={pillRef} data-show="false">
              {es.selectionHasStrokes && (
                <button className="pill-btn flat" title="Experimental handwriting recognition" onClick={() => setConvert(true)}>
                  <Icon name="convert" size={17} /> Convert to text
                </button>
              )}
              {es.selectionHasText && (
                <button className="icon-btn small" title="Restore original handwriting" aria-label="Restore handwriting" onClick={() => engine.restoreHandwriting()}>
                  <Icon name="restore" size={17} />
                </button>
              )}
              <button className="icon-btn small" title="Duplicate (⌘D)" aria-label="Duplicate selection" onClick={() => engine.duplicateSelection()}>
                <Icon name="duplicate" size={17} />
              </button>
              <button className="icon-btn small" title="Group" aria-label="Group" onClick={() => engine.groupSelection()}>
                <Icon name="group" size={17} />
              </button>
              <button className="icon-btn small" title="Ungroup" aria-label="Ungroup" onClick={() => engine.ungroupSelection()}>
                <Icon name="ungroup" size={17} />
              </button>
              <button className="icon-btn small" title="Bring forward" aria-label="Bring forward" onClick={() => engine.bringForward()}>
                <Icon name="layers" size={17} />
              </button>
              <button className="icon-btn small" title="Send backward" aria-label="Send backward" onClick={() => engine.sendBackward()}>
                <Icon name="layers" size={17} />
              </button>
              <button className="icon-btn small" title={es.selectionLocked ? 'Unlock' : 'Lock'} aria-label="Lock or unlock" onClick={() => engine.toggleLock()}>
                <Icon name={es.selectionLocked ? 'lock' : 'unlock'} size={17} />
              </button>
              {es.selectionHasImage && (
                <>
                  <button className="icon-btn small" title="Crop image" aria-label="Crop image" onClick={() => engine.startCrop()}>
                    <Icon name="crop" size={17} />
                  </button>
                  <button className="icon-btn small" title="Flip image" aria-label="Flip image" onClick={() => engine.flipImage('x')}>
                    <Icon name="flip" size={17} />
                  </button>
                  <button className="icon-btn small" title="Spatial image mode" aria-label="Spatial image mode" onClick={() => engine.toggleSpatial()}>
                    <Icon name="spatial" size={17} />
                  </button>
                </>
              )}
              <button className="icon-btn small" aria-label="Delete selection" title="Delete" onClick={() => engine.deleteSelection()}>
                <Icon name="trash" size={17} />
              </button>
            </div>
          )}

          {textReq && <TextEditor key={`${textReq.id}-${textReq.x}-${textReq.y}`} engine={engine} req={textReq} onClose={() => setTextReq(null)} />}
          {convert && <ConvertDialog engine={engine} onClose={() => setConvert(false)} />}
          {help && <HelpPopover onClose={() => setHelp(false)} />}
          {settings && (
            <SettingsDialog
              engine={engine}
              config={config}
              onConfig={updateConfig}
              onClose={() => setSettings(false)}
              onCalibrate={() => { setSettings(false); setPinchOnly(false); setCalibrate(true) }}
              onCalibratePinch={() => { setSettings(false); setPinchOnly(true); setCalibrate(true) }}
              onBoards={() => { setSettings(false); setBoards(true) }}
              onHelp={() => { setSettings(false); setHelp(true) }}
              onTutorial={() => { setSettings(false); setTutorial(true) }}
            />
          )}
          {calibrate && (
            <CalibrationDialog
              config={config}
              onConfig={updateConfig}
              onClose={() => setCalibrate(false)}
              startStep={pinchOnly ? 'pinch' : 'bounds'}
            />
          )}
          {boards && manager && <BoardsDialog manager={manager} currentId={engine.boardIdValue} onClose={() => setBoards(false)} />}
          {es.diagnostics && <DiagnosticsPanel onClose={() => engine.setDiagnostics(false)} />}
          {hint && !tutorial && (
            <div className="hint-chip" role="status">
              <b>{es.tool.charAt(0).toUpperCase() + es.tool.slice(1)}</b>
              <span>{hint}</span>
            </div>
          )}
          {tutorial && <Tutorial engine={engine} onClose={() => setTutorial(false)} />}
        </>
      )}

      {toast && <div className="toast" role="status">{toast}</div>}

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void engine?.addImageFile(f)
          e.target.value = ''
        }}
      />
    </div>
  )
}
