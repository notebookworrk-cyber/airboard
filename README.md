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
| Pinch over a toolbar control | Activates the control instead of drawing behind it; drag on sliders to change values |
| Rest the cursor on a control for 0.7 s | Dwell-clicks it — no pinch needed (on by default, Settings → Hand) |
| Pinch in the bottom toolbar band | The nearest tool is picked by horizontal position, so aiming cannot miss |
| Pinch that moves onto a control | Clicks the control instead of drawing (unless a stroke was already committed) |

Gesture priority: tracking lost → peace pan → selection drag → eraser → drawing → cursor. Poses are stabilised across frames and edge-tracked, so holding a gesture cannot re-trigger it. Low confidence and reacquisition suppress drawing.

A UI click fires **on pinch press**, not on release: releasing an air pinch always drifts, so waiting for a precise release silently dropped most clicks. Moving more than 36 px hands control back to the canvas, which starts ink immediately. In the bottom toolbar band, the nearest tool is chosen by horizontal position alone, ignoring vertical jitter. Elsewhere, hit-testing uses the **exact dot you see**, samples a 10 px neighbourhood, and magnetically snaps to a nearby tool/settings control (44 px capture, 72 px release hysteresis). Sliders are still drag-only and follow the finger's horizontal position.

**Cursor speed** replaces the old sensitivity slider: 0.2 is slow/precise, 1.0 uses the full calibrated reach. Lower speeds expand the effective camera region around its centre, so the dot travels less for the same hand movement **while the whole screen remains reachable**. Calibration now requires a real sweep and enforces a minimum reach, so a small recorded box can no longer multiply tiny hand movements into screen-wide jumps. Settings shows the live gain and reach; a gain above 2× means aiming will be twitchy. Legacy configs saved with the old >1 sensitivity migrate to the new slow default.

**Dwell-to-click** (on by default) fires after 0.7 s of a nearly stationary hover over a control, with a filling ring as feedback. It is independent of the gesture label: a hand that stays classified as `pinch` no longer blocks selection. It is skipped while drawing or just after a press-click, so it cannot double-fire. Disable it in Settings → Hand if stray clicks occur.

A pinch held continuously for 3 s without drawing is force-released so the gesture can re-arm — otherwise a relaxed hand that never opens past the exit threshold would stay in `pinch` forever and never produce another click edge.

**Input diagnostics**: Settings → Hand → "Show input diagnostics" displays a live overlay with the state, raw gesture, pinch ratio, contact ratio (tip gap ÷ index segment), cursor position, the control under the cursor, and the last five activations (`press`, `release`, `dwell`). Use it to tell a targeting problem from a gesture-classification problem.

### 1.3 — per-user pinch calibration and motion

Pinch ratios vary widely between people, cameras and hand angles, so fixed 0.35/0.45 thresholds can leave a hand permanently "pinched". Settings → Hand → **Calibrate pinch only** opens just that wizard step: pinch and release three times, and the 8th/92nd percentiles of your real ratios become the close/release thresholds. The values are saved on the device and shown in the step. The report overlay shows the live thresholds.

A single motion system now covers every interactive icon in the app: fast hover lift, press sink, spring-settled selection, muted disabled state, restrained per-tool activation, and short staggered flyout entrances. All of it uses `transform`/`opacity` only. It is disabled by the OS reduced-motion preference, the new Settings → Hand → **Reduce decorative motion** toggle, and automatically in Performance mode. None of it touches the tracking or cursor loop.

### 1.4 — writing stabiliser (shaky handwriting)

Aiming and inking need different filters. The cursor keeps its responsive One-Euro settings; the pen now uses a second, deliberately stiff stabiliser (`smoothing.ts`) because One-Euro's `beta` opens the filter with speed — exactly when you write. The new path:

- low-cutoff, low-beta One-Euro for ink, so writing speed no longer lets landmark noise into the stroke;
- an innovation gate that snaps to the trusted point on a one-frame landmark spike, with a speed-dependent threshold so fast flicks are never clipped;
- a ~1.5 px deadband for a still hand, and short damped velocity prediction so the extra smoothing does not feel laggy;
- a smoothed/clamped `dt` so variable 15–25 fps inference does not change filter strength every frame;
- monotone cubic interpolation and a 30 ms extrapolation cap, so the dot cannot overshoot a noisy sample.

Ink is now emitted from the cursor's display-rate samples rather than from detection frames, so the line has ~60 points/s density and stops the moment observations go stale. Settings → Hand → **Writing smoothness** (default 70) trades precision for steadiness; the cursor's own sliders are unchanged. The old Responsiveness slider started at 0.2 while the safe default is 0.012 — its range is now 0.001–0.05 and saved 0.2+ values are clamped when loaded.

Diagnostics and the input HUD now show measured rest-level ink jitter (px) and rejected spikes. These are real output measurements, not estimates.

## Tools

Ballpoint, pencil, marker, brush (speed-dependent width), calligraphy, neon, highlighter, laser (fading, not saved), point/stroke/area eraser, line, arrow, rectangle, rounded rectangle, ellipse, triangle, polygon, connector, text, sticky notes, lasso, image insertion, selection handles (move/resize/rotate), crop, flip, spatial image mode, group/ungroup, layer order, lock, duplicate, copy/paste, undo/redo.

Keyboard: `V S P N M B C G H J E L A R D O Y Q K T U` tools, `I` image, `Space`-drag pan, `Ctrl/⌘`+wheel zoom, `⌘Z` / `⇧⌘Z` undo/redo, `⌘C` / `⌘V` / `⌘D` copy/paste/duplicate, `⌘S` save, `Del` delete, `?` gesture guide.

## Hand tracking

`src/tracking/` contains:

- `HandTracker.ts` — camera, GPU→CPU fallback, per-frame confidence/handedness, adaptive resolution (640 → 480 → 360) driven by measured inference time.
- `gestures.ts` — pinch hysteresis, finger-extension classifier, stabiliser, explicit hand states (`SEARCHING`, `TRACKING`, `LOW_CONFIDENCE`, `TRACKING_LOST`, `REACQUIRING`), double-thumb detector, UI hit-testing.
- `config.ts` — dominant hand, mirror, cursor speed, dwell click, learned pinch thresholds, reduce-motion, cursor smoothing, writing smoothness, stability, calibration bounds; persisted in localStorage.
- `smoothing.ts` — One-Euro for the cursor, plus the separate writing stabiliser (low-cutoff filter, spike gate, deadband, damped prediction).
- `metrics.ts` — three independent FPS counters plus tracking-FPS minimum, inference and capture→detect p50/p95, measured ink jitter and spikes, dropped frames, latency estimates, busy estimate and heap.
- `interpolate.ts` — timestamped observation buffer shared by the cursor renderer and the ink emitter. It resamples real detections in time with monotone tangents; interpolated points are never counted as detections.

The diagnostics panel (top-right gauge button) reports **three separate numbers**:

| Row | Meaning |
| --- | --- |
| Hand tracking | Successful `detectForVideo` calls per second. Never inflated by rAF or interpolation. |
| Cursor render | Actual paints of the small cursor canvas (target ≈ 60 on a 60 Hz display). |
| Canvas render | Actual committed-canvas paints per second. Zero while idle is correct. |

It also shows camera presentation FPS, inference p50/p95, capture→detect and cursor-delay estimates (marked `*` — browsers do not expose true capture or display timestamps), dropped frames, state, gesture, quality and heap.

### Performance model

The committed canvas uses dirty-region repainting: an erase or move repaints only the union of affected object bounds (plus a 12 px pad), with a full redraw only when damage exceeds 45 % of the viewport. Background grid/dots use a cached bitmap pattern instead of thousands of `fillRect` calls. The cursor lives in its own small composited canvas and is interpolated from timestamped observations at display rate, with ≤ 60 ms damped extrapolation and a hard 250 ms staleness cutoff that stops drawing and dims the cursor.

Settings → System offers High quality / Balanced / Performance. These change DPR cap, live glow effects and camera resolution; the detection model and confidence thresholds are unchanged.

Calibration is available from the webcam card and from Settings → Hand tracking.

## First-use tutorial

On first launch a skippable, six-step card walks through move → click → write → erase → pan → select. Steps are confirmed by real gesture/stroke events. Replay it from Settings → Hand tracking → "Replay getting-started tour".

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

## Measured performance (in-app Chromium, i7-6500U, no webcam)

Synthetic document of committed strokes, dotted background, dev build:

| Case | Before 1.2 | After 1.2 |
| --- | --- | --- |
| Idle frame interval (400 strokes) | 18.0 ms | 17.0 ms |
| Cursor updates at 30 Hz | 17.0 ms | 16.7 ms (cursor paints 59/s, 0.06 ms each) |
| Erase sweep | 19.4 ms at 400 strokes (p95 33.4 ms) | 17.0 ms at 1600 strokes (p95 16.8 ms) |
| Full-scene redraw, 1600 strokes | 45.5 ms/frame | 17.3 ms/frame (rare: only view/page changes) |
| Clipped redraw, 1600 strokes | — | 1.3 ms/frame |

A 5-minute active writing/erasing soak (synthetic 30 Hz input, alternating tools) averaged **16.65 ms/frame with p95 16.9 ms**; JS heap moved from ~14 MB to ~35 MB with GC sawtooth rather than monotonic growth.

After 1.3, a 46-second synthetic soak (pen → eraser → idle, 30 Hz) measured cursor paint rate **60/s** at **0.11 ms p95**, canvas **9.5 paints/s** averaged over the three phases, heap **52.7 → 52.9 MB** with no growth trend and no long tasks reported. This is a shorter soak than the 5-minute baseline and is **not** a webcam test.

The 1.4 writing stabiliser was checked with **synthetic landmark noise only**: ±2 video px at 30 Hz (≈4–5 screen px of injected shake) produced a 67-point horizontal stroke whose vertical deviation stayed within **399–400 px** (RMS **0.46 px**), and a still hand measured **0.63 px** rest jitter. Tracking loss stopped ink immediately with no growth after re-acquisition. These numbers are from the in-app synthetic frame hook, **not** a webcam; real-camera steadiness and perceived latency remain unverified.

Hand-tracking FPS is not reported here: the embedded test browser denies camera permission on every origin. The 30 FPS tracking target must be verified with a real webcam; the dashboard gives the exact counter to read.

## Browser support

Chromium-based browsers give the best MediaPipe GPU delegate support. Camera access requires `localhost` or HTTPS. `document.elementFromPoint`-based hand clicking and the Handwriting Recognition API are best in Chrome.
