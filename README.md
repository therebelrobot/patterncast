<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/patterncast-lockup-reverse.svg">
  <source media="(prefers-color-scheme: light)" srcset="brand/patterncast-lockup.svg">
  <img src="brand/patterncast-lockup.svg" alt="patterncast" width="300">
</picture>

**Open a pattern, cast it onto cloth at 1:1.**

A phone camera turns a paper pattern into a cutting guide on the fabric itself — line-only,
at true scale. No account, no install, and nothing uploaded.

[![ci](https://github.com/therebelrobot/patterncast/actions/workflows/ci.yml/badge.svg)](https://github.com/therebelrobot/patterncast/actions/workflows/ci.yml) [![licence: Unlicense](https://img.shields.io/badge/licence-Unlicense-007ec6?labelColor=555555)](LICENSE) [![node: 26.13.1](https://img.shields.io/badge/node-26.13.1-97ca00?labelColor=555555)](.nvmrc)

</div>

---

patterncast opens a PDF sewing pattern, reduces it to a **line-only** drawing, and casts it onto a
fabric surface through a camera at **1:1 physical scale**.

A single phone can do it. Two devices do it better: one holds the camera over the cloth, the other
is in your hand at the fabric — paired over WebRTC, so the camera stays put while you work.

No account, no install, no login. The client is static; the only server is a small signalling
Worker that relays opaque blobs for a minute and then gets out of the way.

## Status

**v1 is here.** Open a pattern, print a true-size calibration sheet, and cast it onto cloth at 1:1
through the camera — as a cutting guide, honest about its limits
([#4](https://github.com/therebelrobot/patterncast/issues/4)). Two devices do it better: one holds
the camera over the cloth, the other is in your hand with the live view and the overlay, paired over
WebRTC and authenticated by fingerprint ([#6](https://github.com/therebelrobot/patterncast/issues/6),
[#7](https://github.com/therebelrobot/patterncast/issues/7)). The plan is in
[`docs/v1-plan.md`](docs/v1-plan.md), and each item was an issue. What comes after v1 is
sequenced in [`docs/features.md`](docs/features.md).

Not in v1: multi-viewer, any storage, and sending the pattern to the rig — the device in your hand
is the one with the pattern on it.

The landing page lives at **[/](https://patterncast.net/)** and the tool one step in at
**[/app/](https://patterncast.net/app/)**. The landing is static HTML with no JavaScript — the only
thing it fetches is its own stylesheet and the wordmark — so pasting the link to someone costs
nothing and explains what they are being asked to open.

## How it is meant to work

1. **Ingest** — open a pattern PDF, pull the vector outlines, render line-only (no fills, no
   paper background).
2. **Calibrate** — print a sheet carrying a machine-readable fiducial, registration marks and
   a printed ruler strip, so the camera can solve scale and a person can check 1:1 by hand.
3. **Cast** — the camera reads the sheet, solves the pose, and overlays the line-only pattern
   on the cloth at true scale.
4. **Pair** — the rig shows a one-time code as a QR/link and as twelve characters. The handheld
   scans or types it and lands in the same room, because the room is derived from the code. The
   link also carries the rig's DTLS fingerprint, so the handheld can prove *which* peer it is
   talking to — and a typed code falls back to comparing eight characters by eye. Either way the
   signalling server never has to be trusted ([`docs/pairing.md`](docs/pairing.md)).
5. **Stream** — WebRTC media, peer-to-peer where it can be, relayed only when it must be.

## Why it works this way

The reasoning, with sources, is in [`docs/research-webrtc.md`](docs/research-webrtc.md). The
short version: signalling is always server-mediated and the server can be an untrusted black
box; media is peer-to-peer by default; TURN is a fallback, not a phase; and the media is
end-to-end encrypted by mandate, so the pairing code protects admission, not the stream.

## Repository layout

| Path | What lives there |
|---|---|
| `client/` | the landing page at `/` and the React + Vite app at `/app/` — ingest, calibrate, cast, pair |
| `worker/` | the signalling Worker and its Durable Object (`Room`) |
| `shared/` | the protocol and the pairing ticket both sides derive from one code |
| `brand/` | the mark, wordmark, lockups, icon set and social avatar |
| `docs/` | the plan, the research, operations, and the brand |
| `scripts/` | build helpers — brand SVGs, pdf.js assets, the dev tunnel |
| `test/` | unit tests, for the client and the Worker |

## Run it locally

Node 26 (`.nvmrc`), TypeScript, React + Vite for the client, a Cloudflare Worker for signalling.

```
npm install
npm run dev        # landing at /, the tool at /app/
npm run typecheck
npm test
npm run build
```

The signalling Worker lives in `worker/` (wrangler is installed):

```
npm run worker:dev       # run the Worker and its Durable Objects locally
npm run worker:deploy    # deploy to a Cloudflare account
```

Pairing needs the client to know where that Worker is, so point it there at build time:

```
VITE_SIGNAL_URL=http://localhost:8787 npm run dev
```

With no `VITE_SIGNAL_URL`, everything except pairing works and the Pair step says so.

`npm test` runs the Worker's tests too, against the real runtime (workerd) through `miniflare`:
two peers join a room and exchange frames, a third is turned away, a non-JSON frame arrives
verbatim, a room has to be the derivation of the code presented with it, it pairs exactly once,
and the TURN endpoint offers STUN alone until a key is configured.

### Testing on a phone

`getUserMedia` needs a secure context, so a phone cannot use `http://<lan-ip>:5173`. A
Cloudflare tunnel gives an HTTPS URL:

```
npm run dev:tunnel     # dev server + tunnel; prints the phone URL
```

Open the printed URL on the phone. Ctrl-C stops both. Needs `cloudflared` on PATH
(`brew install cloudflared`). `npm run tunnel` starts only the tunnel, if the dev server is
already running (start that with `PATTERNCAST_TUNNEL=1 npm run dev` so its HMR points at the
tunnel).

**Quick tunnel (default).** With no configuration this is a Cloudflare quick tunnel: no account,
no DNS, and a **brand-new `*.trycloudflare.com` hostname every run**. A local resolver may have
cached a negative answer for it before Cloudflare published the record; if the phone cannot
resolve the URL right after it prints, wait a minute (the cache is short-lived) — the tunnel is
up.

**Stable hostname.** Set `PATTERNCAST_HOSTNAME` to serve the tunnel at a hostname you control:

```
PATTERNCAST_HOSTNAME=dev.patterncast.net npm run dev:tunnel
```

The hostname's zone must be in a Cloudflare account you can log in to. The first run needs
`cloudflared tunnel login` once (it opens a browser); after that the script creates a tunnel
named `patterncast-dev`, routes the hostname to it, and reuses both on later runs. Set
`PATTERNCAST_TUNNEL_NAME` to use a different tunnel name.

If the tunnel is managed in the Cloudflare dashboard instead, set its token and the hostname it
is published on:

```
PATTERNCAST_HOSTNAME=dev.example.com PATTERNCAST_TUNNEL_TOKEN=... npm run dev:tunnel
```

The dashboard's public hostname must then point at `http://localhost:5173`; the script runs
`cloudflared tunnel run --token` and leaves local DNS alone.

For `npm run tunnel` (tunnel only), pass the same variables to the dev server it talks to:
`PATTERNCAST_TUNNEL=1 PATTERNCAST_HOSTNAME=dev.patterncast.net npm run dev`.

Known gaps in the named path are tracked separately: an existing DNS record is not checked to
point at the tunnel ([#37](https://github.com/therebelrobot/patterncast/issues/37)), and the
provisioning steps have no automated test ([#38](https://github.com/therebelrobot/patterncast/issues/38)).

The tunnel uses **HTTP/2** by default. QUIC is faster but needs UDP egress to Cloudflare's
edge, which VPNs and locked-down networks block — when that happens the tunnel silently
serves a 530. Set `CLOUDFLARED_PROTOCOL=auto` (or `quic`) to use the faster transport.

This is for development, not the deployment; see [Run your own](#run-your-own) for the
production setup.

## Run your own

patterncast is two pieces: a **static client** with no server, and a **signalling Worker** with
one Durable Object per room. Either can be hosted anywhere — the steps below are the Cloudflare
path, which is what the hosted instance uses.

You need Node 26 (`.nvmrc`), npm, and a Cloudflare account. Authenticate `wrangler` once with
`npx wrangler login`, or put `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the
environment (that is also how CI deploys).

```
npm install
npm run build          # → dist/client, a static bundle
```

### 1. The client (static)

The client has no server, so it runs on Cloudflare Pages or any static host (Netlify, S3, a
Raspberry Pi). To put it on Pages:

```
npx wrangler pages deploy dist/client --project-name patterncast
```

Or connect the repository in the Pages dashboard, with build command `npm run build` and output
directory `dist/client`.

`getUserMedia` needs a secure context, so serve it over HTTPS — a Pages URL is HTTPS by default.

### 2. The signalling Worker

One Worker, one Durable Object per room, on the WebSocket Hibernation API. It relays opaque
blobs and holds nothing that outlives a room.

```
npm run worker:deploy
```

The Worker is **`patterncast-signal`** ([`worker/wrangler.toml`](worker/wrangler.toml)). Its routes
are `/room/<id>?code=<code>` and `/turn`; its guards are the frame-size cap, the message rate
limit, the ten-minute pairing window, the two-peer cap and a room that must be the derivation of
the code presented with it. The rig ([#7](https://github.com/therebelrobot/patterncast/issues/7))
is still open, so a pair is established and authenticated but no media crosses yet.

Prefer CI? [`.github/workflows/deploy-worker.yml`](.github/workflows/deploy-worker.yml) is manual
and needs `CLOUDFLARE_API_TOKEN` (Workers Scripts:Edit) and `CLOUDFLARE_ACCOUNT_ID` as repository
secrets; run it from the Actions tab.

### 3. Before it is public

Set these in [`worker/wrangler.toml`](worker/wrangler.toml):

- **`ALLOWED_ORIGINS`** — your client's deploy origin, for example `https://patterncast.example`.
  A **soft, browser-only** filter: a non-browser client sends no `Origin` and gets through, so it
  stops other sites embedding your endpoint, not a determined attacker.
- **`RELAY_ENABLED`** — leave it `"true"`. Set it to `"false"` and the Worker refuses every upgrade
  with `503`; it is the bill kill switch.

Set these in the **Cloudflare dashboard**, not the repo:

- [ ] **Spending limits** on Workers and on Durable Objects.
- [ ] **Billing alerts**, so a spike emails before it is a surprise.
- [ ] **Workers Paid plan** — only if you enable TURN (see below). Signalling alone runs on the
      free plan.

### 4. TURN (optional)

Media is peer-to-peer by default. TURN is a **fallback** candidate ICE reaches for only when a
direct path fails — not a phase the connection leaves — and it is the one line that grows with use
($0.05/GB outbound). On a donate-only instance, cap it and fall back to signalling-only (P2P, no
relay) when the budget is spent. If you want guaranteed relay, run your own, for example
[coturn](https://github.com/coturn/coturn).

The Worker mints short-lived credentials from a key that never reaches a client. Create a TURN key
in the Cloudflare dashboard (Realtime → TURN Server), then set two Worker secrets:

```
npx wrangler secret put TURN_KEY_ID       --config worker/wrangler.toml
npx wrangler secret put TURN_KEY_API_TOKEN --config worker/wrangler.toml
```

With neither set, `/turn` returns Cloudflare's STUN server and nothing else. `RELAY_ENABLED=false`
turns credential minting off with the rest of the relay, which is the bill kill switch.

### What it costs

Signalling is near zero: outgoing WebSocket messages are free, incoming ones bill at 1/20 of a
request, duration is billed only while a handler runs (the hibernation API keeps an idle room
free), and the room stores nothing. TURN is the only line that can grow. The rates, the reasoning
and the safeguards are in [`docs/operations.md`](docs/operations.md).

## Docs

| Document | What it answers |
|---|---|
| [`docs/v1-plan.md`](docs/v1-plan.md) | what v1 is, in order, and the decisions behind it |
| [`docs/features.md`](docs/features.md) | the features after v1, sequenced by dependency |
| [`docs/research-webrtc.md`](docs/research-webrtc.md) | why the rig works this way, with sources |
| [`docs/pairing.md`](docs/pairing.md) | the code, the fingerprint, the window, and what the Worker keeps |
| [`docs/operations.md`](docs/operations.md) | cost, safeguards, and the account checklist |
| [`docs/brand.md`](docs/brand.md) | the mark, its rules, and how to use it |
| [`docs/dependencies.md`](docs/dependencies.md) | every dependency, its licence, and why it is there |

## Related

- **boltbook** — the fabric and pattern library this grew out of. Its "export to patterncast"
  action hands a stored pattern PDF straight over.

## Support

patterncast is free and open ([Unlicense](LICENSE)) — no account, nothing stored, no tracking. If
it is useful to you, you can [buy me a coffee](https://buymeacoffee.com/patterncastnet) to help
keep the hosted instance up.

Everything needed to run your own is here: the client is a static bundle, the signalling Worker is
one `wrangler deploy`, and there is no data to migrate.

## Licence

[Unlicense](LICENSE).
