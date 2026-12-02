# AirBoard

Gesture-controlled whiteboard prototype. Draw and erase in the air with a webcam; no controller, no server, no account.

> **Status:** working prototype. 23 unit tests pass; real-camera gesture accuracy has not been formally measured.

## What it does

- Hand landmark tracking via MediaPipe Hand Landmarker, running in the browser.
- Two-layer HTML Canvas: persistent ink layer plus a live cursor/feedback layer.
- Gesture-driven drawing, stroke stabilisation, spike gate and display-rate ink.
- IndexedDB persistence so strokes survive a reload.
- The hand model is vendored in `public/models/`, so tracking works offline after install. The MediaPipe WASM runtime is fetched from a CDN on first camera start, so one network connection is needed initially.

## Stack

React 19 · TypeScript · Vite · `@mediapipe/tasks-vision` · HTML Canvas · IndexedDB · Vitest

## Run

```bash
npm install
npm run dev      # open the printed URL; localhost is treated as a secure context for camera access
```

```bash
npm run build    # typecheck + production build
npm test         # 23 unit tests for gesture and stroke logic
npm run preview
```

## Structure

```
src/           camera pipeline, gesture logic, stroke engine, canvas layers, UI
public/models/ vendored hand landmarker model
tests/         gesture and stroke unit tests
```

## Architecture

```mermaid
flowchart LR
  A[Webcam] --> B[MediaPipe hand landmarks]
  B --> C[Gesture classifier + stabiliser]
  C --> D[Stroke engine]
  D --> E[Ink canvas]
  D --> F[IndexedDB]
```

## Known limitations

- One-hand interaction only; lighting and camera quality strongly affect tracking.
- CDN dependency for the WASM runtime on first start.
- No collaborative or multi-user mode.
- No touch/mouse fallback is documented yet.

## Roadmap

- Touch and mouse fallback input.
- Adjustable gesture thresholds in a settings panel.
- Export to PNG/SVG and shareable sessions.
- Camera-free demo mode for automated screenshots.

## Licence

MIT. See `LICENSE`.
