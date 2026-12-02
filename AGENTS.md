# Agent notes

Read these before changing anything.

patterncast takes a **pattern PDF** and **casts it onto cloth** at 1:1 through a camera. It is
not a catalogue and it is not a drafting tool: boltbook keeps what you own, dressform drafts,
patterncast projects what you already have onto the fabric you are about to cut.

## The documents

| Document | Owns |
|---|---|
| `docs/v1-plan.md` | What v1 is, in order, and the decisions behind it |
| `docs/research-webrtc.md` | Why the two-device rig works the way it does, with sources |
| `README.md` | The pitch and how to run it |

## Conventions

TypeScript strict, Node 26 (exact pin in `.nvmrc`). Import paths carry no extension. npm.
React + Vite for the client. Unlicense.

**Naming the platform is fine here.** Unlike boltbook, this repo exists *because* of the
signalling platform, so Cloudflare and its products are named plainly. Secrets are not: no API
token, TURN credential or real hostname goes in the repo. The TURN token lives only in the
Worker's environment.

**Mobile-first.** The camera is a phone camera. Design for the phone at the cloth first, with
touch targets and a live view; the desktop is a distant second.

**Units and paper: imperial and Letter by default.** Sewing still works in inches, and the ruler
on the wall is usually an imperial one — which is the ruler the calibration sheet has to be
checked against. The printer is usually loaded with Letter for the same reason, and a sheet laid
out for one paper and printed on the other is scaled by the driver, which silently makes every
measurement on it wrong. Metric and A4 are offered everywhere, never as the default.
`client/units.ts` and `client/sheet.ts` hold the defaults; `test/units.test.ts` and
`test/sheet.test.ts` fail if they change.

## The rules that matter here

- **No accounts, and nothing stored.** The client is static and the signalling Worker is
  ephemeral — it relays opaque blobs and holds no state that outlives a room. If a change
  starts storing a pattern, a video frame or a user, it is wrong.
- **The signalling server is untrusted.** It must never need to parse SDP. Authentication is
  the **QR/link carrying the rig's DTLS fingerprint** — out-of-band, in person — not the
  server checking a code.
- **Media is peer-to-peer by default.** TURN is a fallback candidate ICE picks when direct
  fails, not a phase the connection leaves. Do not build "relay first, then upgrade".
- **Video is sensitive.** It is end-to-end encrypted by DTLS-SRTP; keep it that way, and never
  route it through anything that terminates it.

## Issues before work

A feature or fix starts with an issue, and the v1 plan's items are already filed as issues.
PR bodies link and close them (`Closes #123`).

## PR screenshots

**Any PR that changes `client/` carries screenshots.** A UI change reviewed without a picture is a
review failure, and "the tests pass" is not a substitute. This went wrong on 2026-12-02: three UI
PRs (#16, #19, #25) merged or opened with no visual evidence at all.

- Capture at a **mobile viewport (390×844)** — the phone at the cloth is the target — with
  `playwright-cli`, and show **before and after** where a before exists.
- Attach via an **asset branch** (`pr-assets/<ticket-or-branch>`): git plumbing, parentless, never
  merged, embedded with commit-pinned `?raw=true` URLs. The full recipe is in the global `AGENTS.md`
  under "PR screenshots".
- **Open the image before you claim it.** A screenshot you have not looked at is not evidence.
