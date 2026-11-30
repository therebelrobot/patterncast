import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * When the dev server is reached through a Cloudflare quick tunnel (`npm run dev:tunnel`),
 * Vite must accept the tunnel's host and point its HMR client at port 443 over `wss`, because
 * the tunnel only exposes 443. Plain `npm run dev` is left untouched.
 */
const tunnel = process.env.PATTERNCAST_TUNNEL === '1'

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
  plugins: [react()]
})
