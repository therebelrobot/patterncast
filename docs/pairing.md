# Pairing: what the code is, and what the fingerprint is for

Written 2026-12-02, before any of it was built ([#6](https://github.com/therebelrobot/patterncast/issues/6)).
The reasoning that produced it is in [`research-webrtc.md`](research-webrtc.md); this file records
the decisions that file left open.

## Two secrets, doing two different jobs

A **code** is a bearer capability. Holding it gets you into the room — nothing more. It cannot tell
you *which* peer is on the other end, because whoever reaches the room first can claim to be the
rig.

A **fingerprint** is the authentication. It is the hash of the rig's DTLS certificate, carried out
of band (in the QR/link) so the handheld can check that the peer it is talking to holds the key that
will encrypt the media. With that check in place the signalling Worker can stay untrusted: it can
lie about everything except the fact that a frame arrived.

Neither one protects the video. WebRTC media is encrypted by mandate; these protect admission and
negotiation integrity.

## The room *is* the code

```
room = base32(sha256("patterncast/room/v1\u0000" + code))[0..120 bits]   // 24 chars
```

There is no code-to-room table on the server, because there is no table anywhere. Both devices
derive the room from the code, and the Worker recomputes the derivation and refuses a room path
that does not match. That keeps the Worker stateless about the mapping and gives the manual-entry
path something to work with: a person who types the code gets the same room the QR would have
given them.

The Worker is not *authorising* anything here — the code is 60 bits and anyone holding it can
derive the room. What the check buys is that a room cannot be named arbitrarily: squattable,
guessable room names are not rooms. The security is the fingerprint.

### The code

- **12 characters** of Crockford base32 (`0-9A-Z` without `I`, `L`, `O`, `U`), so `32^12` = **60
  bits**. Generated with rejection sampling over `crypto.getRandomValues`, never `random() % 32`.
- Shown grouped as `4F7-K2M-9XB-Q5R`. Entry is forgiving: case, spaces and hyphens are ignored, and
  `I`/`L` read as `1`, `O` as `0`, `U` as `V` — the substitutions Crockford defines.
- Rejected if it is not exactly 12 characters after normalisation.

60 bits is not brute-forceable, and it does not need to be: an attacker who guesses a code lands in
an empty room, because the rig also had to be there, and the set of live rooms is the set of rigs
currently on a pairing screen.

### Lifetime and single use

- A room **opens on the rig's first join** and refuses every join after **10 minutes** from that
  moment. The clock is the Worker's, not the device's — a phone with a bad clock cannot extend its
  own window.
- The **handheld joins after the rig** and spends the pairing (`pairedAt`). After that, no new rig
  or handheld is admitted for the rest of the window, even if one of the two disconnects.
  Re-pairing means a new code, which is what [#7](https://github.com/therebelrobot/patterncast/issues/7)
  needs anyway.
- A **desktop** (the third shared role, [#167](https://github.com/therebelrobot/patterncast/issues/167))
  joins only while the window is open, the paired rig and handheld are both connected, and no other
  desktop is connected. It does not change the room record; it leaves and rejoins without disturbing
  the pair, and the handheld approves every join again. A fourth peer is always refused.
- A **fresh random code per session** is what makes expiry meaningful across sessions. Replaying an
  old code derives the same room, but there is no rig waiting in it: the rig mints a new code every
  time its pairing screen starts.
- An **expired** room derives from a code that still exists, but the Worker refuses the join on
  time, so no camera opens.

That is the whole of the "single use" promise: within one window a code admits exactly one rig and
one handheld, and it cannot be used to re-enter a room that has already paired.

## The QR is a link, not a data format

The rig renders a QR that contains the ordinary app URL:

```
https://<app>/#/pair?code=4F7K2M9XBQ5R&fp=sha-256%3AAB%3ACD%3A...
```

Scanning it with the **system camera** opens the link, and the app reads the ticket out of the
fragment (which is never sent to a server). There is no in-app QR decoder: the system camera already
does this on both platforms, and a decoder would be a dependency, a permission, and a second camera
path for no gain.

The **manual code** path cannot verify the fingerprint automatically, because 12 characters cannot
carry 32 bytes. So it does the next honest thing: after connecting, the handheld shows the rig's
**short fingerprint** (`sha-256`'s first 40 bits, 8 characters) and asks the person to match it
against the one on the rig's screen. That is still an out-of-band check; it is just done by eyes
instead of by string comparison. Until it is confirmed, the handheld refuses to proceed.

## What is checked, and where

| Check | Where | When |
|---|---|---|
| `room == deriveRoom(code)` | Worker | every join |
| room not paired | Worker (`Room` DO) | every join |
| room younger than 10 min | Worker (`Room` DO) | every join |
| rig's `hello` fingerprint == ticket | handheld | on `peer-joined` |
| SDP `a=fingerprint` == ticket | handheld | on the offer/answer ([#7](https://github.com/therebelrobot/patterncast/issues/7)) |
| short fingerprint == rig's screen | person | manual code entry only |
| desktop fingerprint == handheld's screen | person | desktop join and rejoin |
| desktop offer SDP `a=fingerprint` == approved desktop | handheld | desktop handoff |
| handheld answer SDP `a=fingerprint` == handheld `hello` | desktop | desktop handoff |

The rig sends its fingerprint in `hello` and the handheld compares it to the ticket. A peer that
joined first and claims `role: 'rig'` still cannot pass: it does not know the fingerprint the
ticket carries. The SDP check in #7 binds that claim to the keys the media will actually use.

## What the Worker is allowed to keep

Two timestamps per room — when it opened, and when it paired — plus the TURN mint counter, written
to Durable Object storage so they survive hibernation, and **deleted by an alarm at the end of the
window**. Nothing else: no code, no room name beyond the DO's own id, no fingerprint, no SDP, no
pattern, no frame. Which roles are connected and each peer's per-session routing id live only on
the WebSocket attachment and are gone when the socket closes. This is the "nothing stored" rule
from `AGENTS.md`, and the only reason the timestamps exist at all is that memory would not survive
hibernation and the single-use promise is worth one small record.

## Clock skew

The 10-minute window opens on the Worker's clock, so the only place a wrong device clock matters is
the ticket's *displayed* countdown on the rig. The rig's countdown restarts from its join; the
Worker's window is authoritative and slightly shorter if the rig took a while to connect.

## TURN

`GET /turn` mints short-lived Cloudflare TURN credentials from `TURN_KEY_ID` and `TURN_API_TOKEN`,
held in the Worker's environment, and returns `{iceServers}`. The token never reaches a client. If
either variable is unset the endpoint returns Cloudflare's STUN server only, and the client proceeds
with STUN — a direct or server-reflexive path is the normal case, and TURN is a fallback candidate
ICE nominates only when direct fails. The endpoint is behind the same `RELAY_ENABLED` kill switch as
the room, so switching the relay off switches the whole bill off.

## Not done here

- **A fourth peer, or a second desktop.** The room admits one rig, one handheld and one desktop
  ([#167](https://github.com/therebelrobot/patterncast/issues/167)); the design note is
  [`third-desktop.md`](third-desktop.md). Live video on the desktop is left undone in
  [#169](https://github.com/therebelrobot/patterncast/issues/169).
- **In-app QR scanning.** Deliberate; see above.
- **Permanent revocation of a used code.** The window and the per-session code cover it; keeping a
  spent-code list forever would be storage that outlives the room.
- **Rig identity that persists across sessions.** The certificate is generated per pairing. Trust is
  per session, which is what a bearer capability plus an out-of-band fingerprint can honestly
  offer.
