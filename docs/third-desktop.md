# The third shared desktop (#62)

Written 2026-12-31 for [#62](https://github.com/therebelrobot/patterncast/issues/62). This note
settles the questions that gate the room-model change; implementation follows in the issues linked
below.

**Question.** The pattern stitch, layer choice and scale are desk jobs, and checking the rig's
framing is easier on a screen across the room than on a handheld at arm's length. How can a third,
shared desktop take part in a paired room without weakening the rig's fingerprint check, turning
the product into multi-viewer software, or storing anything?

**Answer.** Add one **desktop** role to the same room, authorised by the **handheld** through the
short-fingerprint comparison the app already uses. The desktop prepares the pattern and sends it to
the handheld once (**send-and-forget**); for camera setup it receives **periodic stills** directly
from the rig, not a live video stream. The smallest first step is the desktop role with an approved
join and the pattern handoff ([#167](https://github.com/therebelrobot/patterncast/issues/167));
stills follow in [#168](https://github.com/therebelrobot/patterncast/issues/168). Live video on
the desktop is left undone in [#169](https://github.com/therebelrobot/patterncast/issues/169).

Nothing here changes the founding rules: no accounts, nothing stored, the signalling Worker is
untrusted and never parses SDP, media and data stay peer-to-peer and DTLS-encrypted, the phone at
the cloth remains the primary device, and imperial units and Letter stay the defaults.

## What the room does today

The two-peer cap is structural, not a UI setting:

- [`worker/src/roomGate.ts`](../worker/src/roomGate.ts) sets `MAX_PEERS = 2`; `admit()` opens the
  10-minute window on the first join (`openedAt`), and the room sets `pairedAt` on the second join.
  After that, every join is refused for the rest of the window — even one peer leaving does not
  reopen the room.
- The Worker's `Room` stores only `openedAt`, `pairedAt` and the TURN mint counter in
  [`RoomRecord`](../worker/src/roomGate.ts), deleted by the window alarm. That is the whole of
  "nothing stored".
- `webSocketMessage` forwards every frame verbatim to every other socket, and `webSocketError`/
  `webSocketClose` send a roleless `peer-left`. The relayed `hello` carries `{room, role,
  fingerprint}`, but roles are only `'rig' | 'handheld'` in
  [`shared/protocol.ts`](../shared/protocol.ts).
- [`client/session.ts`](../client/session.ts) holds one session at module level. The QR/link path
  verifies the rig's fingerprint automatically; the typed-code path shows
  `shortFingerprint()` (8 characters) on the handheld for the person to compare with the rig's
  screen, and both paths then require the SDP `a=fingerprint` to match
  (`sdpMatchesFingerprint` in [`shared/ticket.ts`](../shared/ticket.ts)).
- [`client/rtc.ts`](../client/rtc.ts) opens one `RTCPeerConnection` for the video track and
  exchanges only `offer` / `answer` / `candidate` envelopes. There is no data channel yet.
- The pattern lives in `App` state on the handheld ([`client/App.tsx`](../client/App.tsx)) and
  calibration lives there too; nothing is persisted.

## The room with three peers

Three roles, at most one of each, in the same room derived from the same 12-character code:

```
            signalling Worker (routes envelopes only; never reads SDP/ICE)
           /                         |                          \
      rig (camera)  ◄── video ──►  handheld (cast)  ◄── signalling ──►  desktop
           ▲                                                              ▲
           └───────────── data channel: stills ───────────────────────────┘
      handheld ◄──────────── data channel: pattern handoff ───────────────► desktop
```

- **Rig ↔ handheld** is unchanged: one peer connection carrying the camera video, fingerprint
  verified as today.
- **Handheld ↔ desktop** is data-only, opened after the handheld approves the desktop; the
  assembled pattern travels over it.
- **Rig ↔ desktop** is data-only, opened after the desktop has matched the rig's short fingerprint;
  stills for camera setup travel over it.
- Media and data never pass through the Worker; the Worker only relays signalling envelopes. The
  desktop never receives the camera track, so there is no second encoder on the rig and no second
  video decoder on the desktop.

The Worker is still untrusted. Its only new job is routing: a top-level `to` peer id on relayed
envelopes and a role on presence notices. Both are sent on the room URL query
(`?code=…&role=desktop&peer=<random>`) and kept on the socket's attachment (not in storage, gone
when the socket closes); the Worker never parses `hello` either. It still forwards `payload` — SDP
and ICE — verbatim and unread. The devices authenticate each other, so a lying Worker can delay or
drop a connection but cannot make one device trust the wrong key.

Role on the query is routing and slot accounting, never authentication: anyone with the code can
claim the role, which is why the fingerprint approval below is what actually admits the device.

## Decision 1 — does the desktop receive video?

**Periodic stills, direct from the rig, not live video.** The desktop's camera-setup view shows the
latest still, its age, and a **Refresh** control. While that view is open, the rig captures one
still from its existing camera stream every 2 seconds (up to 1280×720 WebP/JPEG, bounded size) and
sends it over the rig↔desktop data channel; closing the view stops capture. Nothing is recorded,
and stills are never stored.

| Option | What the desktop gets | Cost | Verdict |
|---|---|---|---|
| **A. Second live video stream (rig mesh)** | Continuous live picture | Double the rig's upload (~2× 2.5 Mbps), second encoder on the rig, second decoder and render loop on the desktop, continuous viewers of the cloth | Not chosen |
| **B. Handheld relays stills** | Periodic stills via the handheld | Adds a hop and handheld CPU, couples the desktop's camera view to the cast device, desktop cannot verify the rig directly | Rejected |
| **C. Periodic stills directly rig → desktop** | A 2-second-old still on demand | One small still every 2 s while the view is open (~0.25–0.6 Mbps average, bursty), no second video path, direct DTLS data channel | **Chosen** |

**What C loses, plainly:** no live motion while someone moves or focuses the rig, up to two seconds
between refreshed frames (the **Refresh** button shortens the wait by one frame), and no view of
the handheld's overlay or marker detection. The camera-setup job is static placement — is the cloth
in frame, is the marker visible, is the framing right — which stills answer. If real use shows
live motion is needed, that is [#169](https://github.com/therebelrobot/patterncast/issues/169),
with its own cost measurement before anything ships.

## Decision 2 — how does the desktop authenticate?

**The desktop joins with the room code, the handheld approves it by comparing short fingerprints,
and every new peer connection keeps its SDP `a=fingerprint` check.** No new secret or password.

1. The desktop opens the app at `#/desktop`, enters the 12-character code shown on the rig or
   handheld, and joins the room. It has its own per-session DTLS identity, as the other roles do.
2. The Worker admits the socket only if the rig and handheld are both connected and the window is
   open (see Decision 4). Their `hello` frames are relayed as today.
3. The handheld shows an **Approve desktop** prompt with the desktop's short fingerprint (from its
   `hello`) and its own short fingerprint. The desktop shows both short fingerprints it sees. The
   person matches the characters on the handheld in their hand with the desktop screen and taps
   **Approve** or **Deny**. Nothing — no pattern, no data channel, no offer — is accepted before
   that approval.
4. The handheld accepts the desktop's offer only if its SDP `a=fingerprint` equals the fingerprint
   the person approved; the desktop accepts the handheld's answer only if its SDP `a=fingerprint`
   equals the handheld fingerprint shown. A mismatch is refused, exactly as on the manual-code
   path today.
5. For the rig↔desktop stills link, the desktop shows the rig's short fingerprint from the rig's
   `hello` and the person compares it with the rig's screen; the desktop refuses an offer whose
   SDP `a=fingerprint` does not match. The rig↔handheld QR/fingerprint check is untouched.

| What | Out of band | Checked by | When |
|---|---|---|---|
| Rig ↔ handheld | QR/link fingerprint, or person matches short fingerprints | handheld (and SDP check) | unchanged, on pairing |
| Handheld ↔ desktop | person matches short fingerprints on handheld and desktop | both ends, plus SDP `a=fingerprint` | on desktop join and on rejoin |
| Rig ↔ desktop (stills) | person matches rig's short fingerprint on desktop and rig screen | desktop, plus SDP `a=fingerprint` | before the first still |

**Why not the alternatives:** a typed secondary code from the handheld adds another code to read
and type and still leaves the handheld unverified on the desktop; a second one-time rig ticket
needs interaction with the rig screen while it sits across the room (the exact trip this feature
avoids) and adds a second bearer secret without strengthening the fingerprint anchor. Reusing the
existing short-fingerprint compare keeps one authentication pattern across the app.

## Decision 3 — who holds the pattern?

**The desktop prepares, sends once, and forgets.** The handheld remains the cast's pattern owner.

- The desktop opens its own PDF/SVG and uses the existing ingest controls — page assembly, layer
  choice, scale — on a large screen. It does not hold a calibration or draw an overlay.
- **Send to cast** sends one `RTCDataChannel` message with the assembled outline and the metadata
  the cast already uses (pattern dimensions and `mmPerPx`; millimetre geometry, no unit or locale
  preference). The desktop waits for the handheld's acknowledgement, clears its in-memory pattern,
  and thereafter holds nothing.
- On the handheld, the received pattern replaces the current one only after the person confirms
  (**Use desktop pattern** / **Keep current**); with no pattern loaded it is adopted directly. A
  malformed or oversized message is rejected and the current pattern is left alone.
- The pattern stays in memory on the handheld exactly as a locally opened one does. It is never
  sent to the Worker, never written to `localStorage`, IndexedDB or Cache, and is dropped when the
  room ends or the page closes.

Alternatives considered: the desktop as permanent pattern owner and streaming the cast (adds a
network dependency to the overlay and makes the handheld depend on the desktop staying up), and
mirroring the handheld's pattern to the desktop (backwards — desktop prep is the point). Sending
once and forgetting keeps "nothing stored" easiest to prove and lets the desktop leave without
affecting the cast.

## Decision 4 — what happens on departure and rejoin?

Roles are at most one each; the room admits at most three sockets, and a fourth is always refused
with `409 room is full`. The window stays 10 minutes from the rig's first join. The admission rules
are:

| Join | Admitted when | Notes |
|---|---|---|
| Rig | Window not open yet (or open, no other peer) | Opens the window and alarm, as today |
| Handheld | Window open, rig present, not yet paired | Sets `pairedAt`, as today |
| Desktop | Window open, **paired** rig and handheld both connected, and no desktop connected | Does not change the record; refused before the pair exists |
| Fourth peer / second desktop while one is connected | Never | `409 room is full` |

Departure rules:

- **Desktop leaves or drops:** the Worker sends a role-tagged presence notice; the handheld shows
  "Desktop disconnected", closes only the desktop data channel, and keeps the rig↔handheld cast and
  pattern untouched. The desktop may rejoin while the window is open, the pair is still connected
  and no other desktop is connected — and must be approved by the handheld again, because a rejoin
  is a new connection with a new fingerprint. No stored identity is kept to tell desktops apart.
- **Handheld leaves:** the pair ends as it does today (`peer-left`, cast ends, no rejoin on the same
  code). The rig and desktop are told the pair ended; the desktop closes, clears its pattern and
  says the pair ended. The room stays paired so the code cannot be reused.
- **Rig leaves:** the rig↔handheld cast ends and the desktop's camera-setup view reports the rig is
  not connected; it never leaves a stale still looking live.
- **Window expires:** new joins, including a desktop rejoin, are refused (`410 pairing window
  closed`). Existing live connections are not changed by this note; the room record is still
  deleted by the alarm.

`RoomRecord` does not grow: it still holds only `openedAt`, `pairedAt` and `turnMints`. Which role
is connected is socket state, gone when the socket closes.

## Decision 5 — what is the desktop UI?

The desktop is a separate entry (`#/desktop`), not a fourth step in the three-step phone flow and
not a second cast UI:

1. **Join** — the 12-character code field, the fingerprint comparison and the waiting/approved/denied
   state.
2. **Prepare** — PDF/SVG open, assembly grid, layer choice and scale using the existing ingest
   controls, with **Send to cast** and its acknowledged/cleared state. No overlay, no calibration,
   no camera.
3. **Camera setup** — the latest still with its age, **Refresh**, and waiting/stale/rig-gone states.
   No overlay, no camera controls, no recording, no download.

The handheld gains three small pieces inside Cast: the **Approve desktop** prompt, the
connected/disconnected desktop status, and the **Use desktop pattern** confirmation. Pairing stays
inside Cast's source sheet; the desktop screen is reached by opening `#/desktop` on the computer.

## Smallest first step and sizes

- **Step 1 — desktop role, approved join and send-and-forget handoff: [#167](https://github.com/therebelrobot/patterncast/issues/167)
  (M).** It changes the room model and delivers the main desk job (prepare and hand to cast) with
  no new media path, reusing the ingest pipeline. This is the smallest change that proves the
  design.
- **Step 2 — rig stills for camera setup: [#168](https://github.com/therebelrobot/patterncast/issues/168)
  (S).** Adds the desktop↔rig data channel and the still capture path once the role and approval
  exist.
- **Deferred — live video on the desktop: [#169](https://github.com/therebelrobot/patterncast/issues/169).**

Overall the feature is **L** ([`features.md`](features.md)), split so each step can ship and be
reviewed on its own.

## Failure behaviour

- **Code expired or spent:** join refused as today — "That code expired, or already in use" — with
  the next move to start a new rig code.
- **Desktop tries to join before the pair exists or after either peer left:** refused with "Wait
  until the rig and handheld are connected, then join with their code."
- **Handheld denies the desktop:** no data channel or offer is accepted; the desktop says the
  handheld did not approve it.
- **Fingerprint mismatch (desktop↔handheld or rig↔desktop):** nothing connects; the message names
  the fingerprint, same as the existing pairing refusals.
- **Desktop leaves mid-handoff:** the send fails; the handheld keeps the pattern it had, because it
  swaps only after a complete validated message.
- **Handheld or rig leaves while the desktop is connected:** the desktop is told the pair ended,
  closes its links and clears the pattern; the surviving pair behaves as today.
- **Pattern message malformed or too large:** rejected, current pattern kept, reason shown.
- **Browser without a usable data channel:** the desktop can still prepare but cannot send; it says
  so plainly rather than falling back to a server or storage.
- **Rig camera unavailable or rig gone:** camera setup says the rig is not connected; a still that
  stops arriving leaves the last one marked stale with its timestamp.
- **No pattern on the handheld:** unchanged — the cast offers **Open a pattern**, and a desktop
  handoff fills the same path.

## What stays true

- **No accounts, nothing stored:** still no account, room table, or persisted pattern/identity; the
  only stored room record is the same two timestamps plus TURN counter, deleted by the alarm.
- **Untrusted signalling:** the Worker reads only the routing envelope it needs (message type and
  target peer id) plus the role/peer id from the query, and never SDP, ICE, `hello` or pattern
  bytes; every peer connection verifies the SDP fingerprint out of band.
- **Peer-to-peer media:** video stays a single encrypted rig↔handheld track; stills and the
  pattern travel over DTLS data channels directly between peers, never through the Worker or a
  relay terminator.
- **Mobile-first:** the phone at the cloth still owns the cast; the desktop is a desk companion and
  a setup aid, not a replacement cast.
- **Imperial and Letter by default:** the handoff is millimetre geometry and changes no default.

## Related

- Parent: [#62](https://github.com/therebelrobot/patterncast/issues/62)
- First step: [#167](https://github.com/therebelrobot/patterncast/issues/167) — Desktop: join a
  paired room as the approved third peer and hand off the pattern
- Second step: [#168](https://github.com/therebelrobot/patterncast/issues/168) — Desktop: show rig
  stills for camera setup
- Deferred: [#169](https://github.com/therebelrobot/patterncast/issues/169) — Left undone: live
  video on the third desktop
- Current rules: [`docs/pairing.md`](pairing.md), [`docs/rig.md`](rig.md),
  [`docs/features.md`](features.md)
