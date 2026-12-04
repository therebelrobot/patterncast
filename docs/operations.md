# Running it

What it costs, what keeps the bill small, and what to set **before** opening the app to other
people. The reasoning behind the architecture is in [`research-webrtc.md`](research-webrtc.md);
this is the operational side, and it exists because patterncast is meant to be reachable by
strangers ([#21](https://github.com/therebelrobot/patterncast/issues/21)).

## The model

patterncast is **donate-only**. The code is open (Unlicense), so anyone can run their own; the
public instance stays up on contributions via **[Buy Me a Coffee](https://buymeacoffee.com/patterncastnet)**.
Nothing in the app needs an account or a payment — the support link is just a link out, which keeps
it consistent with *no accounts, nothing stored*.

That shapes the budget: the public instance must cost little enough that donations are a bonus, not
a requirement. Which is exactly why **TURN is the one to cap** — it is the only line that grows
with use, and a donate-only instance cannot absorb unbounded video relay.

## What it costs

Two Cloudflare products. Only one is really metered.

| | Signalling (Worker + Durable Object) | TURN (media relay) |
|---|---|---|
| Billed on | requests, duration, storage | **GB outbound** |
| Rate (Nov 2026) | $0.15 / M requests; $12.50 / M GB-s | **$0.05 / GB** |
| In practice | near zero | the only line that can grow |

Why signalling is near zero:

- **Outgoing WebSocket messages are free**, and **incoming ones bill at 1/20 of a request**
  ([Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)).
- **Duration is billed only while a handler runs** — because the room uses the WebSocket
  **Hibernation API**. An idle room costs nothing. (Calling `accept()` instead of `acceptWebSocket()`
  would bill duration for the whole life of the connection. Don't.)
- **No storage.** The room writes nothing, so the SQLite row billing does not apply.

TURN is the one to watch: **$0.05/real-time GB outbound**, and it is free *only* when used with the
Realtime SFU — which the design deliberately does not use, because the SFU routes all media through
Cloudflare, the opposite of peer-to-peer ([`research-webrtc.md`](research-webrtc.md)). Media relays
only when ICE cannot find a direct path; a 720p stream is ~1 Mbps ≈ 450 MB/hour ≈ **2.2¢/hour**
when it does.

For a donate-only instance, treat TURN as a **capped** resource — a monthly budget, with a graceful
fall back to signalling-only (peer-to-peer, no relay) when it is spent, rather than an open tap.
Self-hosters who want guaranteed relay can run their own TURN.

## Safeguards in the code

- **`RELAY_ENABLED`** — the bill kill switch. Set to `"false"` and the Worker refuses every upgrade
  with `503`.
- **`ALLOWED_ORIGINS`** — a comma-separated origin allow-list. A **soft, browser-only** filter: a
  non-browser client sends no `Origin` and gets through. It stops other sites embedding the
  endpoint, not a determined attacker.
- **Frame-size cap** (64 KiB) — SDP and ICE are small; a larger frame closes the sender (`1009`).
- **Message rate limit** (120 per 10 s per room) — a flood closes the sender (`1008`).
- **Minimum room-name length** (16 chars) — rooms must be high-entropy, so they cannot be guessed
  or squatted.
- **TURN per room** — `/turn` requires the pairing code, the room must still be in its window with
  a peer connected, and it may mint at most four credentials. The count is in the room record and
  is deleted by the same alarm ([#33](https://github.com/therebelrobot/patterncast/issues/33)).
- **`/health`** — a cheap `GET` that says whether the Worker is up and whether the relay is on. It
  sits behind `ALLOWED_ORIGINS` and above the kill switch, so "the door is shut" is distinguishable
  from "the server is gone". The client asks it only when a WebSocket upgrade fails, because a
  failed upgrade carries no status; a healthy answer means the room refused the code, anything else
  means the person is told pairing is unavailable and offered the local camera
  ([#68](https://github.com/therebelrobot/patterncast/issues/68)).

## Before a public deploy — account checklist

**Workers and Durable Objects on the Free plan cannot overage-bill.** The plan's daily limits are
hard stops, and the dashboard offers no dollar spending limit because there is nothing to limit. A
relay with no TURN key therefore has no bill to cap: the worst an abuser can do is exhaust the day's
quota, which `RELAY_ENABLED` can stop. That is the Free-plan trade, stated plainly.

**The day the quota runs out.** The pages are served by Pages, which has its own quota, so the tool
still opens, calibrates and casts on one device. Only pairing stops. The app says so and offers the
local camera rather than reporting the code as expired ([#68](https://github.com/therebelrobot/patterncast/issues/68)).

**TURN is the one billable component.** Do not add `TURN_KEY_ID` / `TURN_KEY_API_TOKEN` to the
Worker until the account is on **Workers Paid** (TURN needs it; STUN-only does not) and both of
these are done:

- [ ] **Spending limits** on Workers and Durable Objects
      ([DO spend management](https://developers.cloudflare.com/durable-objects/platform/spend-management/)).
- [ ] **Billing alerts**, so a spike emails before it is a surprise.

Then, for every deploy:

- [ ] **`ALLOWED_ORIGINS`** set to the real deploy origin.
- [ ] **`RELAY_ENABLED`** stays available as the emergency stop.

## Deploy

### Client

The static bundle is a Cloudflare Pages project, `patterncast`: the landing at `/`, the tool at
`/app/`. Pages answers `/app` with a `308` to `/app/`, so both spellings reach the tool.

- **Every merge to `main` that passes `ci` deploys** through
  [`.github/workflows/deploy-client.yml`](../.github/workflows/deploy-client.yml). It can also be
  dispatched by hand from the Actions tab.
- The workflow needs `CLOUDFLARE_API_TOKEN` with **Cloudflare Pages: Edit** (add that scope to the
  token the Worker deploy uses) and `CLOUDFLARE_ACCOUNT_ID` as repository secrets.
- **`VITE_SIGNAL_URL`** is a repository **variable**, not a secret: the signalling Worker's origin,
  baked in at build time. Unset, the tool ships with pairing disabled rather than pointing at a host
  that is not there.
- By hand: `npm run build && npx wrangler pages deploy dist/client --project-name patterncast`.

To serve it at `patterncast.net`, attach the domain in **Workers & Pages → patterncast → Custom
domains**. The zone currently points at a Squarespace parking page, so that DNS record is the one
the custom domain replaces.

### Signalling Worker

```
npm run worker:deploy
```

or the manual workflow, [`.github/workflows/deploy-worker.yml`](../.github/workflows/deploy-worker.yml),
which needs `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository secrets.

## Self-hosting

The code is the whole product, and there is nothing to migrate — no accounts, no stored data:

- **Client:** `npm run build` produces a static bundle in `dist/client` for any static host
  (Cloudflare Pages, Netlify, S3, a Raspberry Pi). It is static; it has no server.
- **Signalling:** `npm run worker:deploy` (or the manual workflow) deploys the Worker and its
  Durable Objects.
- **TURN:** optional. Run your own (for example coturn) if you want guaranteed relay, or leave it
  out and rely on direct peer-to-peer.

## TURN

TURN credentials are minted by the Worker's `/turn` endpoint, from a key that never leaves its
environment. They are short-lived (an hour), refused while the kill switch is on, and minted only
for a live room: the request carries the pairing code, the room must still be in its ten-minute
window with a peer connected, and it may mint at most four credentials
(`MAX_TURN_MINTS_PER_ROOM`). The count lives in the room's Durable Object record and is deleted by
the same alarm, so it survives a Worker restart without outliving the room.
