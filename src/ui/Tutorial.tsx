import { useEffect, useRef, useState } from 'react'
import type { Engine } from '../engine/Engine'
import { bus } from '../tracking/bus'
import { classify, type HandFrame } from '../tracking/gestures'
import { Icon } from './Icons'

const KEY = 'airboard.tutorial.v1'

export const tutorialSeen = () => {
  try {
    return localStorage.getItem(KEY) === 'done'
  } catch {
    return false
  }
}

export const markTutorialSeen = () => {
  try {
    localStorage.setItem(KEY, 'done')
  } catch {
    /* storage may be unavailable */
  }
}

type Step = {
  title: string
  text: string
  demo: 'move' | 'click' | 'write' | 'erase' | 'pan' | 'select'
  hint: string
}

const STEPS: Step[] = [
  { title: 'Move the cursor', text: 'Extend your index finger and move your hand. The cursor follows it — pointing alone never draws.', demo: 'move', hint: 'Move your index finger' },
  { title: 'Make a click', text: 'Quickly pinch thumb and index together and release. A ripple confirms the click.', demo: 'click', hint: 'Quick pinch and release' },
  { title: 'Write a stroke', text: 'Pick the Pen, then hold the pinch and move your hand. Release to finish the stroke.', demo: 'write', hint: 'Hold pinch and move' },
  { title: 'Erase ink', text: 'Pick the Eraser, hold a pinch and move over the sample stroke. The ring shows the real erase size.', demo: 'erase', hint: 'Hold pinch over a stroke' },
  { title: 'Pan the canvas', text: 'Show a peace sign ✌︎ and move your hand. No ink is created while panning.', demo: 'pan', hint: 'Peace sign and move' },
  { title: 'Select an object', text: 'Tap your thumb toward the index knuckle twice, or pinch on an object with the Select tool, then drag it.', demo: 'select', hint: 'Double thumb tap or pinch' },
]

function Demo({ kind }: { kind: Step['demo'] }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  return (
    <svg width="148" height="62" viewBox="0 0 148 62" color="var(--accent)" aria-hidden>
      {kind === 'move' && (
        <>
          <path d="M18 46h112" stroke="var(--hairline)" strokeDasharray="4 5" />
          <path d="M34 38 46 20l5 13 13 4Z" {...common} fill="var(--accent)" />
          <circle cx="34" cy="38" r="9" {...common} stroke="var(--accent)" />
        </>
      )}
      {kind === 'click' && (
        <>
          <path d="M50 12c-8 10-10 18-4 24" {...common} />
          <path d="M98 12c8 10 10 18 4 24" {...common} />
          <circle cx="74" cy="38" r="5" {...common} fill="var(--accent)" />
          <circle cx="74" cy="38" r="14" {...common} stroke="rgba(0,122,255,0.35)" />
        </>
      )}
      {kind === 'write' && (
        <>
          <path d="M18 48c18-20 30 6 48-14s34 8 60-14" {...common} stroke="#1d1d1f" />
          <path d="M96 10 108 4l12 12-16 8Z" {...common} fill="var(--accent)" />
        </>
      )}
      {kind === 'erase' && (
        <>
          <path d="M20 44c18-18 32 6 50-12s30 8 56-10" {...common} stroke="var(--muted)" />
          <circle cx="78" cy="30" r="17" {...common} stroke="#636366" strokeDasharray="4 4" />
        </>
      )}
      {kind === 'pan' && (
        <>
          <path d="M30 34h88" {...common} />
          <path d="m38 26-8 8 8 8m72-16 8 8-8 8" {...common} />
          <path d="M74 12v40M60 26h28" {...common} stroke="var(--muted)" />
        </>
      )}
      {kind === 'select' && (
        <>
          <rect x="30" y="12" width="88" height="38" rx="6" {...common} strokeDasharray="5 4" />
          <path d="M30 6h12M106 56h12M142 12v12M6 38v12" {...common} stroke="var(--accent)" />
          <circle cx="74" cy="31" r="6" {...common} fill="var(--accent)" />
        </>
      )}
    </svg>
  )
}

export function Tutorial({ engine, onClose }: { engine: Engine; onClose: () => void }) {
  const [step, setStep] = useState(0)
  const [got, setGot] = useState(false)
  const gotRef = useRef(false)
  const baseline = useRef(0)
  const lastPos = useRef<{ x: number; y: number } | null>(null)
  const travelled = useRef(0)
  const pinchUp = useRef(false)

  const succeed = () => {
    if (gotRef.current) return
    gotRef.current = true
    setGot(true)
  }

  useEffect(() => {
    gotRef.current = false
    setGot(false)
    baseline.current = engine.objectCount
    lastPos.current = null
    travelled.current = 0
    pinchUp.current = false

    const offFrame = bus.onFrame((f: HandFrame | null) => {
      const s = STEPS[step].demo
      if (!f || gotRef.current) return
      if (s === 'move') {
        const p = f.lm[8]
        if (lastPos.current) travelled.current += Math.hypot(p.x - lastPos.current.x, p.y - lastPos.current.y)
        lastPos.current = { x: p.x, y: p.y }
        if (travelled.current > 0.22) succeed()
      } else if (s === 'click') {
        const pinching = classify(f, false).gesture === 'pinch'
        if (!pinching && pinchUp.current) succeed()
        pinchUp.current = pinching
      }
    })
    const offGesture = (() => {
      const prev = bus.gesture
      bus.gesture = (label: string) => {
        prev?.(label)
        const s = STEPS[step].demo
        if ((s === 'pan' && label === 'Pan') || (s === 'select' && label.startsWith('Select'))) succeed()
      }
      return () => { bus.gesture = prev }
    })()
    const poll = window.setInterval(() => {
      if (gotRef.current) return
      const s = STEPS[step].demo
      const count = engine.objectCount
      if (s === 'write' && engine.getState().tool === 'pen' && count > baseline.current) succeed()
      if (s === 'erase' && engine.getState().tool === 'eraser' && count < baseline.current) succeed()
      if (s === 'select' && engine.getState().selectionCount > 0) succeed()
    }, 160)

    return () => {
      offFrame()
      offGesture()
      window.clearInterval(poll)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, engine])

  const finish = () => {
    markTutorialSeen()
    onClose()
  }
  const next = () => {
    if (step === STEPS.length - 1) finish()
    else setStep((s) => s + 1)
  }
  const cur = STEPS[step]

  return (
    <div className="tutorial surface" role="dialog" aria-label="Getting started with AirBoard">
      <header>
        <span className="tut-title">Getting started</span>
        <span className="tut-count">{step + 1} / {STEPS.length}</span>
      </header>
      <h3>{cur.title}</h3>
      <p>{cur.text}</p>
      <div className="tut-demo"><Demo kind={cur.demo} /></div>
      <p className="tut-ok">{got ? <><Icon name="check" size={14} /> Gesture recognised</> : <>{cur.hint}…</>}</p>
      <div className="tut-dots">
        {STEPS.map((_, i) => <i key={i} data-on={i === step} data-done={i < step} />)}
      </div>
      <footer>
        <button className="pill-btn flat" onClick={finish}>Skip tutorial</button>
        <button className="pill-btn primary" onClick={next}>
          {step === STEPS.length - 1 ? 'Finish' : got ? 'Next' : 'Skip step'}
        </button>
      </footer>
    </div>
  )
}
