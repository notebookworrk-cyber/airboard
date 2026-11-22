import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import mpPkg from './node_modules/@mediapipe/tasks-vision/package.json'

// MediaPipe's WASM runtime must match the installed JS package version.
// Read it from the installed package so a version bump stays consistent.
const mediapipeVersion = (): string => mpPkg.version

export default defineConfig({
  plugins: [react()],
  define: {
    __MP_VERSION__: JSON.stringify(mediapipeVersion()),
  },
  server: { host: true },
})
