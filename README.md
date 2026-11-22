# AirBoard

Gesture-controlled whiteboard prototype. React 19 + TypeScript + Vite, MediaPipe Hand Landmarker, two-layer HTML Canvas, IndexedDB.

```bash
npm install
npm run dev      # open the printed URL (localhost works with camera access)
npm run build    # typecheck + production build
npm test         # unit tests for gesture/stroke logic
```

The hand model is vendored in `public/models/`, so tracking itself works offline. The MediaPipe WASM runtime is still loaded from jsDelivr on first camera start, so you need a connection once.

## Gestures

| Gesture | Action |
| --- | --- |
| Index finger | Move cursor (never draws by itself) |
| Thumb + index pinch | Quick pinch = click, hold = draw / erase / drag |
| Open palm (hold ~0.25 s) | Alternative writing gesture — **off by default**, enable in Settings |
| Peace sign ✌︎ | Hold and move to pan the canvas |
| Double thumb tap | Select object / handwriting (experimental, calibratable) |
| Double pinch | Alternative selection shortcut |
| Pinch over a toolbar control | Activates the control instead of drawing behind it |

Gesture priority: tracking lost → peace pan → selection drag → eraser → drawing → cursor. Poses are stabilised across frames and edge-tracked, so holding a gesture cannot re-trigger it. Low confidence and reacquisition suppress drawing.

## Tools

Ballpoint, pencil, marker, brush (speed-dependent width), calligraphy, neon, highlighter, laser (fading, not saved), point/stroke/area eraser, line, arrow, rectangle, rounded rectangle, ellipse, triangle, polygon, connector, text, sticky notes, lasso, image insertion, selection handles (move/resize/rotate), crop, flip, spatial image mode, group/ungroup, layer order, lock, duplicate, copy/paste, undo/redo.

Keyboard: `V S P N M B C G H J E L A R D O Y Q K T U` tools, `I` image, `Space`-drag pan, `Ctrl/⌘`+wheel zoom, `⌘Z` / `⇧⌘Z` undo/redo, `⌘C` / `⌘V` / `⌘D` copy/paste/duplicate, `⌘S` save, `Del` delete, `?` gesture guide.

## Hand tracking

`src/tracking/` contains:

- `HandTracker.ts` — camera, GPU→CPU fallback, per-frame confidence/handedness, adaptive resolution (640 → 480 → 360) driven by measured inference time.
- `gestures.ts` — pinch hysteresis, finger-extension classifier, stabiliser, explicit hand states (`SEARCHING`, `TRACKING`, `LOW_CONFIDENCE`, `TRACKING_LOST`, `REACQUIRING`), double-thumb detector, UI hit-testing.
- `config.ts` — dominant hand, mirror, sensitivity, smoothing, stability, calibration bounds; persisted in localStorage.
- `metrics.ts` — real camera / tracking / render FPS, inference p50+p95, dropped frames, latency estimate, long-task busy estimate, heap.

The diagnostics panel (top-right gauge button) shows measured values. Render FPS on one test machine was ~60; tracking FPS is not reported here because the test browser denied camera access — measure it on your own webcam before trusting the 30 FPS target.

Calibration is available from the webcam card and from Settings → Hand tracking.

## Boards

Boards and pages autosave to IndexedDB (~700 ms debounce, plus on page hide). The board switcher supports create, rename, duplicate, delete and recent boards with thumbnails. Export: PNG, SVG, PDF (via the browser print dialog).

## Handwriting → text (experimental)

`src/ocr.ts` is a modular adapter. It uses the browser Handwriting Recognition API when available; otherwise it lazily loads Tesseract.js from a CDN and OCRs a bitmap of the selected strokes. Strokes are grouped into lines before recognition; line breaks are preserved and each recognised word can be corrected in the dialog. The original ink is kept on the converted text object and can be restored at any time.

Tesseract reads **printed** text, so neat block capitals work far better than cursive. Nothing is silently replaced and no accuracy claim is made without testing on your handwriting.

## Spatial Image Mode

Optional, lightweight CSS 3D presentation for a selected image: perspective tilt driven by hand position, extruded edges, shadow and a flip to a **designed** reverse face. It is a presentation effect, not a reconstruction of the unseen back of the photo.

## Layout

- `src/engine/` — canvas whiteboard, object model, history, selection, transform handles, renderers, export
- `src/tracking/` — camera + MediaPipe loop, calibration, gestures, smoothing, metrics
- `src/ui/` — React UI (high-frequency data bypasses React via `bus`)
- `src/storage/` — IndexedDB persistence and board lifecycle
- `src/ocr.ts` — handwriting recognition adapter

## Browser support

Chromium-based browsers give the best MediaPipe GPU delegate support. Camera access requires `localhost` or HTTPS. `document.elementFromPoint`-based hand clicking and the Handwriting Recognition API are best in Chrome.
