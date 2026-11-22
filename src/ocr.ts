import type { StrokeObj } from './engine/types'

/**
 * EXPERIMENTAL handwriting → text.
 *
 * 1. If the browser ships the (still experimental) Handwriting Recognition API we use it –
 *    it works on the actual stroke data and is by far the most accurate.
 * 2. Otherwise we lazily load Tesseract.js from a CDN and OCR a bitmap of the strokes.
 *    Tesseract is a *printed text* OCR engine: expect it to work for neat block capitals
 *    and to struggle with cursive. Nothing is pretended – the UI labels the engine used and
 *    always lets the person correct the text before it replaces the ink.
 * 3. If neither is available (offline, blocked CDN) we throw and the UI falls back to manual entry.
 */

export interface Recognition {
  text: string
  engine: 'Browser handwriting API' | 'Tesseract OCR (experimental)'
}

const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

async function recognizeNative(strokes: StrokeObj[]): Promise<string | null> {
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

async function recognizeTesseract(bitmap: HTMLCanvasElement): Promise<string> {
  const mod: Any = await import(/* @vite-ignore */ TESSERACT_URL)
  const T = mod.default ?? mod
  const job = T.recognize(bitmap, 'eng')
  const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 30000))
  const { data } = await Promise.race([job, timeout])
  return String(data?.text ?? '')
    .replace(/[\r\f]+/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
}

/** Throws if no recogniser could run at all. Returns empty text if it ran but read nothing. */
export async function recognizeHandwriting(strokes: StrokeObj[], bitmap: () => HTMLCanvasElement): Promise<Recognition> {
  const native = await recognizeNative(strokes)
  if (native) return { text: native, engine: 'Browser handwriting API' }
  const text = await recognizeTesseract(bitmap())
  return { text, engine: 'Tesseract OCR (experimental)' }
}
