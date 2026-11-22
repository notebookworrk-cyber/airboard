# AirBoard

Webcam gesture-controlled whiteboard prototype. React + TypeScript + Vite, MediaPipe Hand Landmarker, plain Canvas.

```bash
npm install
npm run dev      # open the printed URL (localhost works with camera access)
```

The hand model (~8 MB) and WASM runtime load from Google / jsDelivr on first camera start, so you need to be online once.

## Gestures

| Gesture | Action |
| --- | --- |
| Index finger | Move cursor |
| Thumb + index pinch (hold) | Draw with the current tool |
| Open palm (hold ~0.25 s) | Alternative writing gesture (toggle in the camera card) |
| Peace sign | Pan canvas |
| Double pinch (quick, same spot) | Select object / handwritten word |
| Pinch + drag on a selection | Move it |

Mouse, touch and pen work too. Keys: `V P N M H E L A R T` tools, `O` circle, `I` image, `Space`-drag pan, `Ctrl/⌘`+wheel zoom, `⌘Z` / `⇧⌘Z` undo/redo, `Del` delete.

## Layout

- `src/engine/` – canvas whiteboard (two layers: committed scene + live overlay), tools, history, selection
- `src/tracking/` – camera + MediaPipe loop, One-Euro smoothing, gesture classifier/stabiliser
- `src/ui/` – React UI (never re-renders per camera frame; FPS/landmarks/gesture are written straight to the DOM)
- `src/ocr.ts` – experimental handwriting → text

## Handwriting → text (experimental)

Uses the browser Handwriting Recognition API when present; otherwise loads Tesseract.js from a CDN and OCRs a bitmap of the selected strokes. Tesseract reads printed text, so expect it to work on neat block letters and struggle with cursive. If neither is available the dialog says so and lets you type the text manually. The result is always editable before it replaces the ink.
