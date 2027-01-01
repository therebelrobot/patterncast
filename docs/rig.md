# The two-device rig: where the overlay lives

Written 2026-12-02, before the code ([#7](https://github.com/therebelrobot/patterncast/issues/7)).
Pairing is [#6](https://github.com/therebelrobot/patterncast/issues/6) and its reasoning is in
[`pairing.md`](pairing.md); the transport reasoning is in [`research-webrtc.md`](research-webrtc.md).

## The decision

**The rig streams raw camera video; the handheld detects the marker and draws the overlay.**

The other option in the plan — the rig composites and streams the finished picture — is cheaper on
the link and lighter on the handheld, and it is wrong for this product. The thing the handheld is
*for* is adjusting what you see: pan, zoom, nudge the pattern, read the error. If the rig composites,
the handheld is a viewer with nothing to adjust, and every adjustment becomes a round trip through
the signalling link to a device sitting across the room.

Raw video keeps the interaction local. It also puts the pattern where the pattern already is: the
person opens the PDF on the phone in their hand, and the rig — which may be an old phone propped
above the cloth — needs nothing but a camera and a peer connection.

What it costs, plainly:

- **Bandwidth.** Full video over the link, one encoder on the rig, one decoder on the handheld. On a
  home LAN that is nothing; on a phone hotspot it is the main cost of the feature. Capped at
  ~2 Mbps and 720p, with `contentHint = 'detail'` so the encoder keeps the thin pattern lines.
- **Battery and CPU on the handheld.** It runs the marker detector and the canvas overlay at the
  same time as decoding. That is what phase 1 already did on one device, so it is a known load.
- **No overlay if the pattern is only on the rig.** Accepted: the handheld shows the live view and
  says to open the pattern there. Shipping the PDF across the data channel would mean the rig
  holding a copy of the pattern, which is a storage question this version does not open.

## What each device does

| | Rig | Handheld |
|---|---|---|
| Camera | opens it, adds the track | none needed |
| Peer connection | offers | answers |
| Marker detection | no | yes, from the received video |
| Overlay | no | yes, on a canvas over the video |
| Pan / zoom / nudge | no | yes, local CSS transform and homography |
| Accuracy | no | yes, from the marker's pixel size in the received frame |

The rig is deliberately the dumb end. It can be a spare phone on a shelf; it only has to keep the
camera steady and hold the connection.

## The handshake, over the room that #6 built

The room socket carries opaque `signal` frames (it always did). On top of `hello`:

1. The **rig** opens the camera, creates an `RTCPeerConnection` with the certificate whose fingerprint
   is in the ticket, adds the video track, and sends `{kind: 'offer', sdp}`.
2. The **handheld** checks the offer's `a=fingerprint` lines against the ticket *before* answering.
   This is the check the ticket exists for: it binds the SDP — and so the keys the media will
   actually use — to the fingerprint carried out of band. A mismatch is refused, not warned about.
3. The handheld answers, and both sides trickle ICE candidates.
4. On `track`, the handheld attaches the `MediaStream` to the stage and starts detecting.
5. Each side reads the nominated candidate pair from `getStats()` and says **Direct** or **Via TURN**
   in the UI. It is a statement of fact about the connection in use, not a setting.

TURN credentials come from the Worker's `/turn` (`docs/pairing.md`) and are passed to
`RTCPeerConnection({iceServers})`. ICE prefers a direct path by default; the relay is only nominated
when nothing else works.

## Degrade, don't die

- **No camera on the rig.** No code is offered, and the screen says why. Pairing a device that cannot
  see the cloth is worse than not pairing.
- **No connection.** A 20-second deadline, then a failed state with **Use this device alone**, which
  puts the rig back in single-device Cast.
- **The connection drops** (`connectionState` becomes `failed`/`disconnected`). The handheld says so
  and offers to re-pair; the video is not left frozen on the last frame pretending to be live.
- **No pattern on the handheld.** The live view still works, with a note pointing at the Pattern tab.

## Not here

- **Multi-viewer.** One rig, one handheld and one desktop at most — the cap is in the Worker
  ([#167](https://github.com/therebelrobot/patterncast/issues/167)); the design note is
  [`third-desktop.md`](third-desktop.md). The desktop joins data-only for pattern prep; it never
  receives the camera track, so the rig still has one encoder and one upload. Live video on the
  desktop is left undone in
  [#169](https://github.com/therebelrobot/patterncast/issues/169).
- **Stereo or depth.** One camera, one flat plane; the flat-surface caveat from #4 still stands.
- **Sending the pattern to the rig.** See above.
- **Recording.** Nothing is stored, on either device.
