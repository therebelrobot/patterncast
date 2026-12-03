import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * When the dev server is reached through a Cloudflare tunnel (`npm run dev:tunnel`), Vite must
 * accept the tunnel's host and point its HMR client at port 443 over `wss`, because the tunnel
 * only exposes 443. A quick tunnel is `*.trycloudflare.com`; a named tunnel is the hostname in
 * `PATTERNCAST_HOSTNAME`, which the tunnel script normalises before starting Vite. Plain
 * `npm run dev` is left untouched.
 */
const tunnel = process.env.PATTERNCAST_TUNNEL === '1'
const tunnelHostname = process.env.PATTERNCAST_HOSTNAME?.trim()

const allowedHosts = ['.trycloudflare.com']
if (tunnelHostname) allowedHosts.push(tunnelHostname)

export default defineConfig({
  root: 'client',
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
    // Two pages: the landing at `/` and the tool at `/app/`. A landing page is a link you paste
    // to someone; the tool is what it opens onto.
    rollupOptions: {
      input: {
        landing: 'index.html',
        app: 'app/index.html'
      }
    }
  },
  server: {
    allowedHosts,
    hmr: tunnel ? { protocol: 'wss', clientPort: 443 } : undefined
  },
  plugins: [react()]
})
