# patterncast

Open a PDF sewing pattern, reduce it to a **line-only** drawing, and cast it onto a fabric
surface through a camera at **1:1 physical scale**.

A single phone can do it. Two devices do it better: one holds the camera over the cloth, the
other is in your hand at the fabric — paired over WebRTC, so the camera stays put while you
work.

No account, no install, no login. The client is static; the only server is a small signalling
Worker that relays opaque blobs for a minute and then gets out of the way.

## Status

**Phase 1 works; Phase 2 is starting.** Open a pattern, print a true-size calibration sheet, and
cast it onto cloth at 1:1 through the camera — as a cutting guide, honest about its limits (#4).
The two-device rig is underway: the signalling Worker (#5) is here, and pairing and the rig follow.
The plan is in [`docs/v1-plan.md`](docs/v1-plan.md), and each item is an issue.

## How it is meant to work

1. **Ingest** — open a pattern PDF, pull the vector outlines, render line-only (no fills, no
   paper background).
2. **Calibrate** — print a sheet carrying a machine-readable fiducial, registration marks and
   a printed ruler strip, so the camera can solve scale and a person can check 1:1 by hand.
3. **Cast** — the camera reads the sheet, solves the pose, and overlays the line-only pattern
   on the cloth at true scale.
4. **Pair** — a second device joins the room by scanning a QR/link that carries the room, a
   code, and the rig's DTLS fingerprint.
5. **Stream** — WebRTC media, peer-to-peer where it can be, relayed only when it must be.

## Why it works this way

The reasoning, with sources, is in [`docs/research-webrtc.md`](docs/research-webrtc.md). The
short version: signalling is always server-mediated and the server can be an untrusted black
box; media is peer-to-peer by default; TURN is a fallback, not a phase; and the media is
end-to-end encrypted by mandate, so the pairing code protects admission, not the stream.

## Development

Node 26 (`.nvmrc`), TypeScript, React + Vite for the client, a Cloudflare Worker for
signalling.

```
npm install
npm run dev        # client
npm run typecheck
npm test
npm run build
```

The signalling Worker lives in `worker/` (wrangler is installed):

```
npm run worker:dev       # run the Worker and its Durable Objects locally
npm run worker:deploy    # deploy to a Cloudflare account
```

`npm test` runs the Worker's tests too, against the real runtime (workerd) through `miniflare`:
two peers join a room and exchange frames, a third is turned away, and a non-JSON frame arrives
verbatim. Deploys go through `.github/workflows/deploy-worker.yml` (manual — it needs
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository secrets).

### Testing on a phone

`getUserMedia` needs a secure context, so a phone cannot use `http://<lan-ip>:5173`. A
Cloudflare quick tunnel gives an HTTPS URL with no account and no DNS:

```
npm run dev:tunnel     # dev server + tunnel; prints the phone URL
```

Open the printed `https://*.trycloudflare.com` URL on the phone. Ctrl-C stops both. Needs
`cloudflared` on PATH (`brew install cloudflared`). `npm run tunnel` starts only the tunnel,
if the dev server is already running (start that with `PATTERNCAST_TUNNEL=1 npm run dev` so
its HMR points at the tunnel).

The tunnel uses **HTTP/2** by default. QUIC is faster but needs UDP egress to Cloudflare's
edge, which VPNs and locked-down networks block — when that happens the tunnel silently
serves a 530. Set `CLOUDFLARED_PROTOCOL=auto` (or `quic`) to use the faster transport.

Each run gets a **brand-new hostname**, and a local DNS resolver may have cached a negative
answer for it before Cloudflare published the record. If the phone cannot resolve the URL
right after it prints, wait a minute (the cache is short-lived) — the tunnel itself is up.

This is for development, not the deployment — a named tunnel bound to a real hostname is a
separate setup.

## Related

- **boltbook** — the fabric and pattern library this grew out of. Its "export to patterncast"
  action hands a stored pattern PDF straight over.

## Support

patterncast is free and open ([Unlicense](LICENSE)) — no account, nothing stored, no tracking. If
it is useful to you, you can [buy me a coffee](https://buymeacoffee.com/patterncastnet) to help
keep the hosted instance up.

Everything needed to run your own is here too: [`docs/operations.md`](docs/operations.md) covers
building the client, deploying the signalling Worker, and the cost and safeguard notes.

## Licence

[Unlicense](LICENSE).
