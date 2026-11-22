import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import type { HandFrame } from './gestures'

export type TrackerStatus = 'off' | 'starting' | 'loading' | 'searching' | 'tracking' | 'error'

export interface TrackerEvents {
  /** every processed camera frame; `null` when no hand is visible. NOT routed through React. */
  onFrame: (frame: HandFrame | null, t: number) => void
  /** only when the status text changes */
  onStatus: (status: TrackerStatus, detail?: string) => void
  /** about twice a second */
  onStats: (fps: number, inferenceMs: number, delegate: string) => void
}

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${__MP_VERSION__}/wasm`

// 640×480 @ 30: plenty for hand landmarks, and cheap to upload to the GPU
const CAMERA: MediaStreamConstraints = {
  audio: false,
  video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 }, facingMode: 'user' },
}

let landmarkerPromise: Promise<{ lm: HandLandmarker; delegate: string }> | null = null

async function loadLandmarker() {
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL)
  const make = (delegate: 'GPU' | 'CPU') =>
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'VIDEO',
      // one hand keeps palm detection off the hot path once a hand is locked
      numHands: 1,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    })
  try {
    return { lm: await make('GPU'), delegate: 'GPU' }
  } catch {
    return { lm: await make('CPU'), delegate: 'CPU' }
  }
}

export class HandTracker {
  private stream: MediaStream | null = null
  private video: HTMLVideoElement | null = null
  private running = false
  private runId = 0
  private status: TrackerStatus = 'off'

  constructor(private ev: TrackerEvents) {}

  private setStatus(s: TrackerStatus, detail?: string) {
    if (s === this.status && !detail) return
    this.status = s
    this.ev.onStatus(s, detail)
  }

  async start(video: HTMLVideoElement) {
    if (this.running) return
    this.running = true
    const id = ++this.runId
    this.video = video
    this.setStatus('starting')

    try {
      this.stream = await navigator.mediaDevices.getUserMedia(CAMERA)
    } catch (e) {
      const name = (e as DOMException).name
      this.fail(
        id,
        name === 'NotAllowedError'
          ? 'Camera permission was denied'
          : name === 'NotFoundError'
            ? 'No camera found'
            : 'Could not start the camera',
      )
      return
    }
    if (id !== this.runId) return this.stopStream()
    video.srcObject = this.stream
    try {
      await video.play()
    } catch {
      /* autoplay races are harmless – the muted video starts anyway */
    }

    this.setStatus('loading')
    let model: { lm: HandLandmarker; delegate: string }
    try {
      landmarkerPromise ??= loadLandmarker()
      model = await landmarkerPromise
    } catch {
      landmarkerPromise = null
      this.fail(id, 'Could not load the hand model (check your connection)')
      return
    }
    if (id !== this.runId) return
    this.loop(id, video, model.lm, model.delegate)
  }

  private fail(id: number, msg: string) {
    if (id !== this.runId) return
    this.stopStream()
    this.running = false
    this.setStatus('error', msg)
  }

  private loop(id: number, video: HTMLVideoElement, lm: HandLandmarker, delegate: string) {
    let lastVideoTime = -1
    let lastTs = 0
    let frames = 0
    let inferMs = 0
    let windowStart = performance.now()
    this.setStatus('searching')

    const tick = () => {
      if (id !== this.runId || !this.running) return
      if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime
        const t0 = performance.now()
        const ts = t0 > lastTs ? t0 : lastTs + 1 // MediaPipe needs strictly increasing timestamps
        lastTs = ts
        try {
          const res = lm.detectForVideo(video, ts)
          const t1 = performance.now()
          inferMs += t1 - t0
          frames++
          const pts = res.landmarks[0]
          if (pts) {
            this.setStatus('tracking')
            this.ev.onFrame({ lm: pts, vw: video.videoWidth, vh: video.videoHeight }, t1)
          } else {
            this.setStatus('searching')
            this.ev.onFrame(null, t1)
          }
          if (t1 - windowStart >= 500) {
            this.ev.onStats((frames * 1000) / (t1 - windowStart), inferMs / frames, delegate)
            frames = 0
            inferMs = 0
            windowStart = t1
          }
        } catch {
          /* a dropped frame is fine */
        }
      }
      schedule()
    }

    const schedule = () => {
      if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(tick)
      else requestAnimationFrame(tick)
    }
    schedule()
  }

  private stopStream() {
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    if (this.video) this.video.srcObject = null
  }

  stop() {
    this.runId++
    this.running = false
    this.stopStream()
    this.ev.onFrame(null, performance.now())
    this.setStatus('off')
  }
}
