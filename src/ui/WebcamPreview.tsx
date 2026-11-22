import { useEffect, useRef, useState } from 'react'
import { bus } from '../tracking/bus'
import type { TrackingConfig } from '../tracking/config'
import type { GestureController, HandFrame } from '../tracking/gestures'
import type { HandTracker, TrackerStatus } from '../tracking/HandTracker'
import { Icon } from './Icons'

const W = 232
const H = 174

const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11],
  [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
]

const LABEL: Record<TrackerStatus, string> = {
  off: 'Camera off',
  starting: 'Starting camera…',
  loading: 'Loading hand model…',
  searching: 'Show your hand',
  tracking: 'Tracking',
  error: 'Camera error',
}

interface Props {
  tracker: HandTracker
  controller: GestureController
  config: TrackingConfig
  onCalibrate: () => void
  onHide: () => void
}

export function WebcamPreview({ tracker, controller, config, onCalibrate, onHide }: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const statsRef = useRef<HTMLSpanElement>(null)
  const gestureRef = useRef<HTMLSpanElement>(null)
  const stateRef = useRef<HTMLSpanElement>(null)
  const [status, setStatus] = useState<TrackerStatus>('off')
  const [detail, setDetail] = useState('')
  const [mini, setMini] = useState(false)
  const showLandmarks = useRef(config.showLandmarks)
  showLandmarks.current = config.showLandmarks

  // The preview can be hidden while tracking continues; reattach the live stream on remount.
  useEffect(() => {
    const v = videoRef.current
    if (v && tracker.currentStream) {
      v.srcObject = tracker.currentStream
      void v.play().catch(() => undefined)
    }
  }, [tracker])

  useEffect(() => {
    const cv = overlayRef.current!
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    cv.width = W * dpr
    cv.height = H * dpr
    const ctx = cv.getContext('2d')!
    ctx.scale(dpr, dpr)

    bus.frame = (f: HandFrame | null) => {
      ctx.clearRect(0, 0, W, H)
      if (!f || mini || !showLandmarks.current) return
      const p = f.lm
      ctx.lineWidth = 2
      ctx.lineCap = 'round'
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'
      ctx.beginPath()
      for (const [a, b] of BONES) {
        ctx.moveTo(p[a].x * W, p[a].y * H)
        ctx.lineTo(p[b].x * W, p[b].y * H)
      }
      ctx.stroke()
      ctx.fillStyle = '#34c759'
      for (let i = 0; i < 21; i++) {
        ctx.beginPath()
        ctx.arc(p[i].x * W, p[i].y * H, i === 8 || i === 4 ? 4 : 2.2, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    bus.stats = (fps, ms, delegate) => {
      if (statsRef.current) statsRef.current.textContent = `${Math.round(fps)} FPS · ${ms.toFixed(0)} ms · ${delegate}`
    }
    bus.gesture = (label) => {
      if (gestureRef.current) gestureRef.current.textContent = label
    }
    bus.state = (state, score) => {
      if (stateRef.current) stateRef.current.textContent = `${state} · ${score.toFixed(2)}`
    }
    bus.status = (s, d) => {
      setStatus(s)
      setDetail(d ?? '')
      if (s === 'off' || s === 'error') {
        if (statsRef.current) statsRef.current.textContent = '— FPS'
        if (gestureRef.current) gestureRef.current.textContent = ''
        ctx.clearRect(0, 0, W, H)
      }
    }
    return () => {
      bus.frame = bus.stats = bus.gesture = bus.status = bus.state = null
    }
  }, [mini])

  useEffect(() => {
    const el = rootRef.current!
    try {
      const saved = localStorage.getItem('airboard.camPos')
      if (saved) {
        const p = JSON.parse(saved) as { x: number; y: number }
        el.style.left = `${Math.max(8, Math.min(window.innerWidth - 240, p.x))}px`
        el.style.top = `${Math.max(8, Math.min(window.innerHeight - 200, p.y))}px`
        el.style.right = 'auto'
        el.style.bottom = 'auto'
      }
    } catch {
      /* ignore malformed position */
    }
    let drag: { dx: number; dy: number } | null = null
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button')) return
      const r = el.getBoundingClientRect()
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top }
      el.setPointerCapture(e.pointerId)
      el.dataset.dragging = 'true'
    }
    const move = (e: PointerEvent) => {
      if (!drag) return
      const r = el.getBoundingClientRect()
      const x = Math.min(window.innerWidth - r.width - 8, Math.max(8, e.clientX - drag.dx))
      const y = Math.min(window.innerHeight - r.height - 8, Math.max(8, e.clientY - drag.dy))
      el.style.left = `${x}px`
      el.style.top = `${y}px`
      el.style.right = 'auto'
      el.style.bottom = 'auto'
    }
    const up = () => {
      if (drag) {
        try {
          localStorage.setItem('airboard.camPos', JSON.stringify({ x: el.offsetLeft, y: el.offsetTop }))
        } catch {
          /* storage may be unavailable */
        }
      }
      drag = null
      delete el.dataset.dragging
    }
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
  }, [])

  const running = status !== 'off' && status !== 'error'
  const toggleCamera = () => {
    if (running) {
      tracker.stop()
      controller.releaseAll()
    } else void tracker.start(videoRef.current!)
  }

  return (
    <div className="cam surface" ref={rootRef} data-mini={mini}>
      <div className="cam-view" style={{ width: W, height: H, display: mini ? 'none' : undefined }}>
        <div className="cam-mirror">
          <video ref={videoRef} muted playsInline />
          <canvas ref={overlayRef} style={{ width: W, height: H }} />
        </div>
        {!running && (
          <div className="cam-empty">
            <button className="pill-btn primary" onClick={toggleCamera}>
              <Icon name="hand" size={16} /> {status === 'error' ? 'Try again' : 'Start camera'}
            </button>
            <p>{status === 'error' ? detail : 'Draw in the air with your hand'}</p>
          </div>
        )}
        <div className="cam-actions">
          <button className="mini-btn" title="Calibrate" aria-label="Calibrate gestures" onClick={onCalibrate}>
            <Icon name="settings" size={15} />
          </button>
          <button className="mini-btn" title="Hide preview (tracking continues)" aria-label="Hide preview" onClick={onHide}>
            <Icon name="eye" size={15} />
          </button>
          <button className="mini-btn" title="Minimise preview" aria-label="Minimise preview" onClick={() => setMini(true)}>
            <Icon name="minimize" size={15} />
          </button>
        </div>
      </div>
      <div className="cam-foot">
        <div className="cam-row">
          <span className="dot" data-status={status} />
          <span className="cam-status">{status === 'error' ? detail || LABEL.error : LABEL[status]}</span>
          <span className="cam-gesture" ref={gestureRef} />
        </div>
        <div className="cam-row muted">
          <span className="cam-state" ref={stateRef} />
          <span className="spacer" />
          <span ref={statsRef}>— FPS</span>
          {mini && (
            <button className="mini-btn" aria-label="Expand preview" title="Expand preview" onClick={() => setMini(false)}>
              <Icon name="minimize" size={15} />
            </button>
          )}
          {(running || mini) && (
            <button className="mini-btn" title={running ? 'Stop camera' : 'Start camera'} aria-label="Toggle camera" onClick={toggleCamera}>
              <Icon name="power" size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
