import { spawn, spawnSync } from 'node:child_process'
import { resolveTunnel } from './tunnel-config.ts'

/**
 * Dev server + Cloudflare tunnel, in one command, for testing on a phone.
 *
 * `getUserMedia` needs a secure context, so a phone cannot use `http://<lan-ip>:5173`.
 *
 * Two modes, chosen by `PATTERNCAST_HOSTNAME`:
 *
 *   (unset)          a quick tunnel: a fresh `*.trycloudflare.com` URL each run, no account and
 *                    no DNS.
 *   dev.example.com  a named tunnel at that hostname, stable across runs. The first run creates
 *                    the tunnel (`PATTERNCAST_TUNNEL_NAME`, default `patterncast-dev`) and routes
 *                    the hostname, which needs a one-time `cloudflared tunnel login`. Set
 *                    `PATTERNCAST_TUNNEL_TOKEN` instead to run a remotely-managed tunnel whose
 *                    ingress is already configured in the Cloudflare dashboard.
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

let tunnelConfig
try {
  tunnelConfig = resolveTunnel(process.env)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}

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

/** Run a one-shot cloudflared command and return its result, or stop with a readable error. */
function cloudflared(args) {
  const result = spawnSync('cloudflared', args, { encoding: 'utf8' })
  if (result.error) {
    console.error(
      result.error.code === 'ENOENT'
        ? 'cloudflared is not installed — run `brew install cloudflared`.'
        : `could not run cloudflared: ${result.error.message}`
    )
    stop(1)
  }
  return result
}

/**
 * Make sure a named tunnel and its DNS record exist. Both need the `cert.pem` written by
 * `cloudflared tunnel login`, so a first run without it stops with the one-time step.
 */
function provisionNamedTunnel({ name, hostname }) {
  const listed = cloudflared(['tunnel', 'list', '--output', 'json'])
  if (listed.status !== 0) {
    console.error((listed.stderr || listed.stdout).trim())
    console.error(
      '\nPATTERNCAST_HOSTNAME needs a named Cloudflare tunnel. Run `cloudflared tunnel login` ' +
        'once (it opens a browser), then re-run this command. The hostname’s zone must be in ' +
        'that Cloudflare account.'
    )
    stop(1)
  }

  let tunnels = []
  try {
    tunnels = JSON.parse(listed.stdout)
  } catch {
    // `list` can print a banner before the JSON; treat it as "unknown" and let create decide.
  }

  const exists = Array.isArray(tunnels) && tunnels.some((tunnel) => tunnel.name === name)
  if (!exists) {
    console.log(`creating tunnel ${name}…`)
    const created = cloudflared(['tunnel', 'create', name])
    if (created.status !== 0) {
      const output = `${created.stdout}\n${created.stderr}`.trim()
      if (!/already exists/i.test(output)) {
        console.error(output)
        stop(1)
      }
    }
  }

  const routed = cloudflared(['tunnel', 'route', 'dns', name, hostname])
  if (routed.status !== 0) {
    const output = `${routed.stdout}\n${routed.stderr}`.trim()
    if (/already exists/i.test(output)) {
      console.warn(
        `DNS for ${hostname} already exists — leaving it as is. If it does not point at tunnel ` +
          `${name}, update the record in Cloudflare.`
      )
    } else {
      console.error(output)
      console.error(
        `\ncould not route ${hostname} to tunnel ${name}. Is that hostname’s zone in the ` +
          'Cloudflare account you logged in to?'
      )
      stop(1)
    }
  } else {
    console.log(`routed ${hostname} → tunnel ${name}`)
  }
}

if (tunnelOnly) {
  const env = ['PATTERNCAST_TUNNEL=1']
  if (tunnelConfig.mode === 'named') env.push(`PATTERNCAST_HOSTNAME=${tunnelConfig.hostname}`)
  console.log(`tunnel only — make sure \`${env.join(' ')} npm run dev\` is running on ${DEV_URL}`)
} else {
  const devEnv = { ...process.env, PATTERNCAST_TUNNEL: '1' }
  // Vite only needs the host to allow; give it the normalised one, not whatever was typed.
  if (tunnelConfig.mode === 'named') devEnv.PATTERNCAST_HOSTNAME = tunnelConfig.hostname
  const dev = spawn('vite', ['--port', String(PORT), '--strictPort'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: devEnv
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

let tunnelArgs
if (tunnelConfig.mode === 'named' && !tunnelConfig.token) {
  provisionNamedTunnel(tunnelConfig)
  tunnelArgs = [
    'tunnel',
    '--no-autoupdate',
    '--protocol',
    PROTOCOL,
    'run',
    '--url',
    DEV_URL,
    tunnelConfig.name
  ]
} else if (tunnelConfig.mode === 'named') {
  // The dashboard owns the ingress (public hostname → http://localhost:PORT); the token is all
  // this machine needs.
  tunnelArgs = [
    'tunnel',
    '--no-autoupdate',
    '--protocol',
    PROTOCOL,
    'run',
    '--token',
    tunnelConfig.token
  ]
} else {
  tunnelArgs = ['tunnel', '--no-autoupdate', '--protocol', PROTOCOL, '--url', DEV_URL]
}

const tunnel = spawn('cloudflared', tunnelArgs, { stdio: ['ignore', 'pipe', 'pipe'] })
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
if (tunnelConfig.mode === 'named') {
  printed = true
  console.log(`\n  open this on your phone:  https://${tunnelConfig.hostname}\n`)
}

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
