import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { QUALITY_WIDTH, type Quality, type TrackingConfig } from './config'
import type { HandFrame } from './gestures'
import { metrics } from './metrics'

export type TrackerStatus = 'off' | 'starting' | 'loading' | 'searching' | 'tracking' | 'error'

export interface TrackerEvents {
  /** every processed camera frame; `null` when no hand is visible. NOT routed through React. */
  onFrame: (frame: HandFrame | null, t: number) => void
  /** only when the status text changes */
  onStatus: (status: TrackerStatus, detail?: string) => void
  onStats: (fps: number, ms: number, delegate: string) => void
}

// Vendored so tracking works offline; the CDN is a fallback for other deployments.
const LOCAL_MODEL_URL = '/models/hand_landmarker.task'
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'
const WASM_URL = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${__MP_VERSION__}/wasm`

let filesetPromise: ReturnType<typeof FilesetResolver.forVisionTasks> | null = null
const models = new Map<number, Promise<{ lm: HandLandmarker; delegate: string }>>()

async function loadLandmarker(numHands: number) {
  filesetPromise ??= FilesetResolver.forVisionTasks(WASM_URL)
  const fileset = await filesetPromise
  const make = (delegate: 'GPU' | 'CPU', url: string) =>
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: url, delegate },
      runningMode: 'VIDEO',
      numHands,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    })
  for (const delegate of ['GPU', 'CPU'] as const) {
    for (const url of [LOCAL_MODEL_URL, MODEL_URL]) {
      try {
        return { lm: await make(delegate, url), delegate }
      } catch {
        /* try the next delegate / source */
      }
    }
  }
  throw new Error('hand landmarker unavailable')
}

function modelFor(numHands: number) {
  let p = models.get(numHands)
  if (!p) {
    p = loadLandmarker(numHands).catch((e) => {
      models.delete(numHands)
      throw e
    })
    models.set(numHands, p)
  }
  return p
}

export class HandTracker {
  private stream: MediaStream | null = null
  private video: HTMLVideoElement | null = null
  private running = false
  private runId = 0
  private status: TrackerStatus = 'off'
  private config: TrackingConfig | null = null
  private activeQuality: Quality = 'high'

  constructor(private ev: TrackerEvents) {}

  get currentStream() {
    return this.stream
  }

  get isRunning() {
    return this.running
  }

  /** Rebuild the detector after a hand-preference change. */
  restart() {
    const v = this.video
    if (!v || !this.running) return
    this.stop()
    void this.start(v)
  }

  setConfig(c: TrackingConfig) {
    const prev = this.config
    this.config = c
    this.activeQuality = c.quality
    if (prev && prev.dominantHand !== c.dominantHand) {
      // The detector is rebuilt with the requested number of hands on next start.
      this.ev.onStatus(this.status, 'Hand preference updated — restart the camera to apply')
    }
    void this.applyConstraints()
  }

  private setStatus(s: TrackerStatus, detail?: string) {
    if (s === this.status && !detail) return
    this.status = s
    this.ev.onStatus(s, detail)
  }

  private videoConstraints(): MediaStreamConstraints {
    const width = QUALITY_WIDTH[this.activeQuality]
    return {
      audio: false,
      video: {
        width: { ideal: width },
        height: { ideal: Math.round((width * 3) / 4) },
        frameRate: { ideal: 30, max: 30 },
        facingMode: 'user',
      },
    }
  }

  private async applyConstraints() {
    const track = this.stream?.getVideoTracks()[0]
    if (!track || !track.getConstraints) return
    const width = QUALITY_WIDTH[this.activeQuality]
    try {
      await track.applyConstraints({
        width: { ideal: width },
        height: { ideal: Math.round((width * 3) / 4) },
      })
    } catch {
      /* some drivers reject live constraint changes */
    }
  }

  private changeQuality(q: Quality) {
    if (q === this.activeQuality) return
    this.activeQuality = q
    metrics.setQuality(q)
    void this.applyConstraints()
  }

  async start(video: HTMLVideoElement) {
    if (this.running) return
    this.running = true
    const id = ++this.runId
    this.video = video
    this.activeQuality = this.config?.quality ?? 'high'
    metrics.setQuality(this.activeQuality)
    this.setStatus('starting')

    try {
      this.stream = await navigator.mediaDevices.getUserMedia(this.videoConstraints())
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
    const numHands = this.config?.dominantHand && this.config.dominantHand !== 'auto' ? 2 : 1
    let model: { lm: HandLandmarker; delegate: string }
    try {
      model = await modelFor(numHands)
    } catch {
      this.fail(id, 'Could not load the hand model (check your connection)')
      return
    }
    if (id !== this.runId) return
    metrics.setDelegate(model.delegate)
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
    let slowWindows = 0
    let goodWindows = 0
    this.setStatus('searching')

    const tick = (_now: number, meta?: { mediaTime?: number }) => {
      if (id !== this.runId || !this.running) return
      metrics.markCameraFrame()
      // A hidden tab must not accumulate inference work or a frame backlog.
      if (document.hidden) {
        schedule()
        return
      }
      if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime
        const captureAge = meta && typeof meta.mediaTime === 'number'
          ? Math.max(0, (video.currentTime - meta.mediaTime) * 1000)
          : 0
        const t0 = performance.now()
        const ts = t0 > lastTs ? t0 : lastTs + 1 // MediaPipe needs strictly increasing timestamps
        lastTs = ts
        try {
          const res = lm.detectForVideo(video, ts)
          const t1 = performance.now()
          inferMs += t1 - t0
          frames++
          metrics.markInference(t1 - t0, captureAge)
          const hand = this.pickHand(res.landmarks, res.handedness)
          if (hand) {
            this.setStatus('tracking')
            const cat = res.handedness?.[hand.index]?.[0]
            this.ev.onFrame(
              {
                lm: res.landmarks[hand.index],
                vw: video.videoWidth,
                vh: video.videoHeight,
                score: cat?.score ?? 1,
                handedness: cat?.categoryName === 'Left' || cat?.categoryName === 'Right' ? cat.categoryName : '',
                t: t1,
              },
              t1,
            )
          } else {
            this.setStatus('searching')
            this.ev.onFrame(null, t1)
          }
          if (t1 - windowStart >= 500) {
            const avg = inferMs / Math.max(1, frames)
            this.ev.onStats((frames * 1000) / (t1 - windowStart), avg, delegate)
            if (this.config?.adaptive) {
              if (avg > 42 && this.activeQuality !== 'performance') {
                if (++slowWindows >= 2) {
                  this.changeQuality(this.activeQuality === 'high' ? 'balanced' : 'performance')
                  slowWindows = 0
                }
              } else slowWindows = 0
              if (avg < 18 && this.activeQuality !== 'high') {
                if (++goodWindows >= 8) {
                  this.changeQuality(this.activeQuality === 'performance' ? 'balanced' : 'high')
                  goodWindows = 0
                }
              } else goodWindows = 0
            }
            frames = 0
            inferMs = 0
            windowStart = t1
          }
        } catch {
          metrics.markDropped()
          /* a dropped frame is fine */
        }
      } else metrics.markDropped()
      schedule()
    }

    const schedule = () => {
      if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(tick)
      else requestAnimationFrame(tick)
    }
    schedule()
  }

  private pickHand(landmarks: unknown[], handedness: unknown): { index: number } | null {
    if (!landmarks?.length) return null
    const want = this.config?.dominantHand ?? 'auto'
    if (want === 'auto') return { index: 0 }
    const cats = handedness as Array<Array<{ categoryName?: string }>> | undefined
    const idx = cats?.findIndex((c) => c?.[0]?.categoryName === want) ?? -1
    return { index: idx >= 0 && idx < landmarks.length ? idx : 0 }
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
