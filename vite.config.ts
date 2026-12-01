import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * When the dev server is reached through a Cloudflare quick tunnel (`npm run dev:tunnel`),
 * Vite must accept the tunnel's host and point its HMR client at port 443 over `wss`, because
 * the tunnel only exposes 443. Plain `npm run dev` is left untouched.
 */
const tunnel = process.env.PATTERNCAST_TUNNEL === '1'

/**
 * `js-aruco2` is CommonJS that exports through a top-level `this` (`this.AR = AR`, `this.CV = CV`).
 * Node and esbuild load it, but Rolldown does not recognise the files as CommonJS and the
 * production build fails — or, worse, rewrites `this` to `undefined`. Appending the ordinary
 * CommonJS exports the modules meant to set makes the bundler agree with Node, without touching
 * `node_modules`.
 */
const JS_ARUCO2_SHIMS: ReadonlyArray<{ readonly file: RegExp; readonly line: string }> = [
  { file: /js-aruco2[\\/]src[\\/]aruco\.js$/, line: 'module.exports.AR = AR;' },
  { file: /js-aruco2[\\/]src[\\/]cv\.js$/, line: 'module.exports.CV = CV;' }
]

function jsArucoCommonJs(): Plugin {
  return {
    name: 'patterncast:js-aruco2-commonjs',
    enforce: 'pre',
    transform(code, id) {
      for (const shim of JS_ARUCO2_SHIMS) {
        if (shim.file.test(id) && !code.includes(shim.line)) {
          return { code: `${code}\n${shim.line}\n`, map: null }
        }
      }
      return null
    }
  }
}

export default defineConfig({
  root: 'client',
  build: {
    outDir: '../dist/client',
    emptyOutDir: true
  },
  server: {
    allowedHosts: ['.trycloudflare.com'],
    hmr: tunnel ? { protocol: 'wss', clientPort: 443 } : undefined
  },
  plugins: [jsArucoCommonJs(), react()]
})
