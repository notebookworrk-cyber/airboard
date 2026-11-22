import type { StrokeObj } from './engine/types'

/**
 * EXPERIMENTAL handwriting → text.
 *
 * 1. The browser Handwriting Recognition API (where available) consumes real stroke data.
 * 2. Otherwise Tesseract.js is loaded on demand from a CDN and reads a bitmap.
 *    Tesseract is a printed-text engine: neat block capitals work, cursive usually does not.
 * 3. No engine available → the dialog offers manual entry. Nothing is silently replaced.
 *
 * The adapter boundary is intentional: a better handwriting model can replace either
 * backend without touching the UI or the engine.
 */

export interface Recognition {
  text: string
  engine: 'Browser handwriting API' | 'Tesseract OCR (experimental)'
  lines: string[]
  words: string[]
}

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

function splitWords(text: string) {
  return text
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean)
}

async function nativeFor(strokes: StrokeObj[]): Promise<string | null> {
  const nav = navigator as Any
  if (!('createHandwritingRecognizer' in nav) || !('HandwritingStroke' in window)) return null
  try {
    const support = await nav.queryHandwritingRecognizerSupport?.({ languages: ['en'] })
    if (!support?.languages) return null
    const rec = await nav.createHandwritingRecognizer({ languages: ['en'] })
    const drawing = rec.startDrawing({ recognitionType: 'text', inputType: 'mouse', alternatives: 1 })
    let t = 0
    for (const s of strokes) {
      const hs = new (window as Any).HandwritingStroke()
      for (let i = 0; i < s.pts.length; i += 2) hs.addPoint({ x: s.pts[i], y: s.pts[i + 1], t: (t += 8) })
      drawing.addStroke(hs)
      t += 120
    }
    const preds = await drawing.getPrediction()
    drawing.clear?.()
    rec.finish?.()
    return preds?.[0]?.text?.trim() || null
  } catch {
    return null
  }
}

async function recognizeNative(strokes: StrokeObj[], lines: StrokeObj[][]): Promise<string | null> {
  const whole = await nativeFor(strokes)
  if (whole) return whole
  if (lines.length < 2) return null
  const parts: string[] = []
  for (const line of lines) parts.push((await nativeFor(line)) ?? '')
  return parts.some(Boolean) ? parts.join('\n') : null
}

let tesseractPromise: Promise<Any> | null = null
function tesseract() {
  tesseractPromise ??= import(/* @vite-ignore */ TESSERACT_URL).then((mod) => mod.default ?? mod).catch((e) => {
    tesseractPromise = null
    throw e
  })
  return tesseractPromise
}

function clean(text: string) {
  return String(text ?? '')
    .replace(/[\r\f]+/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
}

async function recognizeTesseract(bitmap: (target?: StrokeObj[]) => HTMLCanvasElement, lines: StrokeObj[][]): Promise<string> {
  const T = await tesseract()
  if (lines.length > 1) {
    const parts: string[] = []
    for (const line of lines) {
      const job = T.recognize(bitmap(line), 'eng', { tessedit_pageseg_mode: '7' })
      const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 30000))
      const { data } = await Promise.race([job, timeout])
      parts.push(clean(String(data?.text ?? '')))
    }
    return parts.join('\n')
  }
  const job = T.recognize(bitmap(), 'eng', { tessedit_pageseg_mode: '6' })
  const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 30000))
  const { data } = await Promise.race([job, timeout])
  return clean(String(data?.text ?? ''))
}

/** Throws if no recogniser could run at all. */
export async function recognizeHandwriting(
  strokes: StrokeObj[],
  bitmap: (target?: StrokeObj[]) => HTMLCanvasElement,
  lines: StrokeObj[][] = [],
): Promise<Recognition> {
  const native = await recognizeNative(strokes, lines)
  if (native) {
    const text = clean(native)
    return { text, engine: 'Browser handwriting API', lines: text.split('\n'), words: splitWords(text) }
  }
  const text = await recognizeTesseract(bitmap, lines)
  return { text, engine: 'Tesseract OCR (experimental)', lines: text.split('\n'), words: splitWords(text) }
}
