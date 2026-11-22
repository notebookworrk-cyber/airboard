import { useCallback, useEffect, useRef, useState } from 'react'
import { Engine } from './engine/Engine'
import type { EngineState, TextEditRequest, Tool } from './engine/types'
import { bus } from './tracking/bus'
import { GestureController } from './tracking/gestures'
import { HandTracker } from './tracking/HandTracker'
import { Icon } from './ui/Icons'
import { ConvertDialog, HelpPopover, TextEditor } from './ui/Overlays'
import { Toolbar } from './ui/Toolbar'
import { WebcamPreview } from './ui/WebcamPreview'

const KEY_TOOLS: Record<string, Tool> = {
  v: 'select', p: 'pen', n: 'pencil', m: 'marker', h: 'highlighter', e: 'eraser',
  l: 'line', a: 'arrow', r: 'rect', o: 'circle', t: 'text',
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
  const [es, setEs] = useState<EngineState | null>(null)
  const [textReq, setTextReq] = useState<TextEditRequest | null>(null)
  const [convert, setConvert] = useState(false)
  const [help, setHelp] = useState(false)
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
    eng.onChange = setEs
    eng.onTextEdit = setTextReq
    eng.onNotify = say
    eng.onInteractionStart = () => {
      const a = document.activeElement
      if (a instanceof HTMLTextAreaElement && a.classList.contains('text-editor')) a.blur()
    }
    // floating selection bar follows the selection without any React re-render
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

    const controller = new GestureController(eng)
    controller.onGesture = (l) => bus.gesture?.(l)
    const tracker = new HandTracker({
      onFrame: (f, t) => {
        controller.update(f, t)
        bus.frame?.(f)
      },
      onStatus: (s, d) => {
        bus.status?.(s, d)
        if (s === 'off' || s === 'error') controller.releaseAll()
      },
      onStats: (fps, ms, delegate) => bus.stats?.(fps, ms, delegate),
    })

    // handy for poking at the board from the devtools console
    ;(window as unknown as { __airboard?: Engine }).__airboard = eng

    setEngine(eng)
    setTracking({ tracker, controller })
    setEs(eng.getState())
    return () => {
      tracker.stop()
      eng.destroy()
    }
  }, [say])

  useEffect(() => {
    engine?.onFrameUI?.()
  }, [engine, es?.selectionCount, es?.selectionHasStrokes])

  /* keyboard, paste, drop */
  useEffect(() => {
    if (!engine) return
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.tagName === 'TEXTAREA' || (t instanceof HTMLInputElement && t.type === 'text'))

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
      } else if (mod) return
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        engine.deleteSelection()
      } else if (e.key === 'Escape') {
        engine.clearSelection()
        setConvert(false)
        setHelp(false)
      } else if (e.key === '+' || e.key === '=') engine.zoomBy(1.2)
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
  }, [engine])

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

  return (
    <div className="app">
      <div className="stage" ref={hostRef} data-tool={es?.tool}>
        <canvas ref={mainRef} className="layer" />
        <canvas ref={liveRef} className="layer live" />
      </div>

      {engine && es && tracking && (
        <>
          <div className="top-left surface bar">
            <span className="brand" title="AirBoard">
              <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
                <rect width="32" height="32" rx="8" fill="#007aff" />
                <path d="M9 21c3-8 5-10 7-6s4 2 7-5" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <b>AirBoard</b>
            </span>
            <span className="sep" />
            <button className="icon-btn small" aria-label="Previous page" disabled={es.page === 0} onClick={() => engine.goPage(es.page - 1)}>
              <Icon name="left" size={18} />
            </button>
            <span className="page-count" aria-live="polite">
              {es.page + 1} / {es.pageCount}
            </span>
            <button
              className="icon-btn small"
              aria-label="Next page"
              disabled={es.page === es.pageCount - 1}
              onClick={() => engine.goPage(es.page + 1)}
            >
              <Icon name="right" size={18} />
            </button>
            <button className="icon-btn small" aria-label="New page" title="New page" onClick={() => engine.addPage()}>
              <Icon name="plus" size={18} />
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
            <button className="icon-btn" aria-label="Export PNG" title="Export page as PNG" onClick={exportPng}>
              <Icon name="download" />
            </button>
            <button className="icon-btn" aria-label="Clear canvas" title="Clear canvas (undoable)" onClick={() => engine.clear()}>
              <Icon name="trash" />
            </button>
            <span className="sep" />
            <button className="icon-btn" aria-label="Gesture guide" title="Gesture guide" onClick={() => setHelp(true)}>
              <Icon name="help" />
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
          />

          <WebcamPreview tracker={tracking.tracker} controller={tracking.controller} />

          {es.selectionCount > 0 && (
            <div className="selbar surface" ref={pillRef} data-show="false">
              {es.selectionHasStrokes && (
                <button className="pill-btn flat" title="Experimental handwriting recognition" onClick={() => setConvert(true)}>
                  <Icon name="convert" size={17} /> Convert to text
                </button>
              )}
              <button className="icon-btn small" aria-label="Delete selection" title="Delete" onClick={() => engine.deleteSelection()}>
                <Icon name="trash" size={17} />
              </button>
            </div>
          )}

          {textReq && <TextEditor key={`${textReq.id}-${textReq.x}-${textReq.y}`} engine={engine} req={textReq} onClose={() => setTextReq(null)} />}
          {convert && <ConvertDialog engine={engine} onClose={() => setConvert(false)} />}
          {help && <HelpPopover onClose={() => setHelp(false)} />}
        </>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}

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
