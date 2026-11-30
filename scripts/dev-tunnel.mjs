import { spawn } from 'node:child_process'

/**
 * Dev server + Cloudflare quick tunnel, in one command, for testing on a phone.
 *
 * `getUserMedia` needs a secure context, so a phone cannot use `http://<lan-ip>:5173`. A quick
 * tunnel gives an HTTPS URL with no account and no DNS. This starts both, waits for the dev
 * server, then prints the phone URL. Ctrl-C stops both.
 *
 * Requires `cloudflared` on PATH (`brew install cloudflared`).
 *
 *   node scripts/dev-tunnel.mjs                 dev server + tunnel
 *   node scripts/dev-tunnel.mjs --tunnel-only   tunnel only (dev already running)
 *
 * Protocol: cloudflared's own default is `auto` (QUIC, falling back to HTTP/2) and QUIC is
 * faster — but QUIC needs UDP egress to Cloudflare's edge, which VPNs and locked-down networks
 * block. When that happens `auto` sits retrying QUIC rather than falling back promptly, and
 * Cloudflare serves a 530 that reads as "the tunnel is broken". HTTP/2 over TCP always works,
 * so it is the default here. Set CLOUDFLARED_PROTOCOL=auto (or =quic) to opt in.
 */

const PORT = Number(process.env.PORT ?? 5173)
const DEV_URL = `http://localhost:${PORT}`
const PROTOCOL = process.env.CLOUDFLARED_PROTOCOL ?? 'http2'
const tunnelOnly = process.argv.includes('--tunnel-only')

/** @type {import('node:child_process').ChildProcess[]} */
const children = []
let stopping = false

function stop(code) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGTERM')
  process.exit(code)
}

process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

async function waitForServer(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return true
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  return false
}

if (tunnelOnly) {
  console.log(`tunnel only — make sure \`PATTERNCAST_TUNNEL=1 npm run dev\` is running on ${DEV_URL}`)
} else {
  const dev = spawn('vite', ['--port', String(PORT), '--strictPort'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, PATTERNCAST_TUNNEL: '1' }
  })
  children.push(dev)
  dev.on('exit', (code) => {
    console.error(`dev server exited (${code ?? 0})`)
    stop(code ?? 0)
  })
}

if (!(await waitForServer(DEV_URL, 30_000))) {
  console.error(`the dev server did not come up at ${DEV_URL} — is it running?`)
  stop(1)
}

const tunnel = spawn(
  'cloudflared',
  ['tunnel', '--no-autoupdate', '--protocol', PROTOCOL, '--url', DEV_URL],
  { stdio: ['ignore', 'pipe', 'pipe'] }
)
children.push(tunnel)

tunnel.on('error', (error) => {
  console.error(
    error.code === 'ENOENT'
      ? 'cloudflared is not installed — run `brew install cloudflared`.'
      : `could not start cloudflared: ${error.message}`
  )
  stop(1)
})

let printed = false
const onOutput = (chunk) => {
  const text = String(chunk)
  process.stderr.write(text)
  if (printed) return
  const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)
  if (match) {
    printed = true
    console.log(`\n  open this on your phone:  ${match[0]}\n`)
  }
}
tunnel.stdout.on('data', onOutput)
tunnel.stderr.on('data', onOutput)
tunnel.on('exit', (code) => {
  console.error(`tunnel exited (${code ?? 0})`)
  stop(code ?? 0)
})
