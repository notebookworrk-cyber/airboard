import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Engine } from '../engine/Engine'
import { textMetrics } from '../engine/geometry'
import type { TextEditRequest } from '../engine/types'
import { recognizeHandwriting } from '../ocr'
import { Icon } from './Icons'

/* ───────────────────────── in-canvas text editor ───────────────────────── */

export function TextEditor({ engine, req, onClose }: { engine: Engine; req: TextEditRequest; onClose: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const done = useRef(false)
  const scale = engine.worldToScreen({ x: 1, y: 0 }).x - engine.worldToScreen({ x: 0, y: 0 }).x
  const pos = engine.worldToScreen({ x: req.x, y: req.y })
  const fs = req.size * scale

  const fit = () => {
    const el = ref.current
    if (!el) return
    const m = textMetrics(el.value || ' ', req.size)
    el.style.width = `${Math.max(60, m.w * scale + fs)}px`
    el.style.height = `${Math.max(1, el.value.split('\n').length) * fs * 1.28 + 4}px`
  }

  useLayoutEffect(() => {
    const el = ref.current!
    el.value = req.text
    fit()
    el.focus()
    el.select()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const finish = () => {
    if (done.current) return
    done.current = true
    engine.commitText(req, ref.current?.value ?? '')
    onClose()
  }

  return (
    <textarea
      ref={ref}
      className="text-editor"
      spellCheck={false}
      style={{ left: pos.x - 2, top: pos.y - 2, fontSize: fs, color: req.color, lineHeight: 1.28 }}
      onInput={fit}
      onBlur={finish}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
          e.preventDefault()
          finish()
        }
      }}
    />
  )
}

/* ───────────────────────── handwriting → text ───────────────────────── */

type Phase = 'working' | 'ready' | 'failed'

export function ConvertDialog({ engine, onClose }: { engine: Engine; onClose: () => void }) {
  const [phase, setPhase] = useState<Phase>('working')
  const [text, setText] = useState('')
  const [via, setVia] = useState('')
  const [thumb, setThumb] = useState('')
  const taRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const strokes = engine.getSelectedStrokes()
    if (!strokes.length) return onClose()
    setThumb(engine.rasterizeStrokes(strokes, 72).toDataURL())
    let live = true
    recognizeHandwriting(strokes, () => engine.rasterizeStrokes(strokes, 120))
      .then((r) => {
        if (!live) return
        setText(r.text)
        setVia(r.engine)
        setPhase('ready')
      })
      .catch(() => live && setPhase('failed'))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (phase !== 'working') taRef.current?.focus()
  }, [phase])

  const apply = () => {
    engine.replaceSelectionWithText(text)
    onClose()
  }

  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet surface" role="dialog" aria-label="Convert handwriting to text">
        <header>
          <h2>Convert to text</h2>
          <span className="badge">Experimental</span>
        </header>
        {thumb && (
          <div className="ink-thumb">
            <img src={thumb} alt="Selected handwriting" />
          </div>
        )}
        {phase === 'working' && (
          <p className="sheet-note">
            <span className="spinner" /> Reading your handwriting…
          </p>
        )}
        {phase === 'failed' && (
          <p className="sheet-note warn">
            Handwriting recognition isn’t available here — it needs a browser with the Handwriting Recognition API, or an
            internet connection to load the OCR engine. You can type the text yourself and still replace the ink.
          </p>
        )}
        {phase === 'ready' && (
          <p className="sheet-note">
            {text ? 'Recognised with ' : 'Nothing could be read with '}
            <b>{via}</b>. {text ? 'Check it before replacing — handwriting recognition is imperfect.' : 'Type it below instead.'}
          </p>
        )}
        <textarea
          ref={taRef}
          className="sheet-input"
          rows={3}
          placeholder="Text…"
          value={text}
          disabled={phase === 'working'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape') onClose()
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) apply()
          }}
        />
        <footer>
          <button className="pill-btn" onClick={onClose}>
            Cancel
          </button>
          <button className="pill-btn primary" disabled={!text.trim()} onClick={apply}>
            Replace ink with text
          </button>
        </footer>
      </div>
    </div>
  )
}

/* ───────────────────────── gesture guide ───────────────────────── */

const GESTURES: [string, string][] = [
  ['Index finger', 'Move the cursor'],
  ['Thumb + index pinch', 'Click and hold — draw with the current tool'],
  ['Open palm', 'Alternative writing gesture (hold briefly)'],
  ['Peace sign ✌︎', 'Pan the canvas'],
  ['Double pinch', 'Select an object or a handwritten word'],
  ['Pinch + drag on a selection', 'Move it'],
]

export function HelpPopover({ onClose }: { onClose: () => void }) {
  return (
    <div className="scrim clear" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="help surface" role="dialog" aria-label="Gestures">
        <header>
          <h2>Hand gestures</h2>
          <button className="icon-btn small" aria-label="Close" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </header>
        <ul>
          {GESTURES.map(([g, d]) => (
            <li key={g}>
              <b>{g}</b>
              <span>{d}</span>
            </li>
          ))}
        </ul>
        <p className="help-foot">
          Mouse and touch work too. <kbd>Space</kbd>-drag pans, <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + scroll zooms.
        </p>
      </div>
    </div>
  )
}
