# Why the rig works the way it does (WebRTC research)

Written 2026-11-30, before any code. This records what the standards and vendor docs actually
say, so the design is argued from sources rather than from memory.

## The shape: server handshake, then peer-to-peer media

WebRTC is peer-to-peer, with one exception: two peers must first *find* each other and agree on
formats. That exchange is **signalling**, and it is deliberately left out of the spec — you
bring your own channel. ([MDN, *Signaling and video calling*](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Signaling_and_video_calling))

The signalling server does not need to read what it carries: *"the content of the message going
through the signaling server is, in effect, a black box."* ([MDN, *Connectivity*](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Connectivity))

After signalling, media flows directly between peers — and that is the point: *"Since media
communication happens directly between peers you don't have to pay for, or host a separate
server to relay media... Communication is faster when it is direct."* ([WebRTC for the Curious,
*Connecting*](https://webrtcforthecurious.com/docs/03-connecting/))

This is old and unremarkable. [PeerJS](https://peerjs.com/docs/) has done exactly this since
~2013: *"PeerJS uses PeerServer for session metadata and candidate signaling"*, then data and
media are peer-to-peer.

## The two relays, which are not the same thing

- **Signalling relay** — the server carrying SDP and ICE. Always present; expected.
- **Media relay (TURN)** — a fallback for when two peers cannot reach each other directly.

TURN is not a bootstrap phase the connection leaves. ICE gathers host, server-reflexive (STUN)
and relayed (TURN) candidates, and **nominates one pair** for the connection's life
([RFC 8445](https://datatracker.ietf.org/doc/html/rfc8445)). The recommended candidate
preferences rank host above relayed, so a direct path is preferred by default and TURN is used
only when direct fails. Cloudflare says the same from their side: *"If a direct connection
works, TURN stays out of the path"* ([Cloudflare Realtime TURN](https://developers.cloudflare.com/realtime/turn/)).

Moving from a relay to a direct path mid-session is possible — `restartIce()` redoes candidate
gathering while *"existing media transmissions continue uninterrupted"* ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/restartIce),
shipped April 2021) — but it is app-driven renegotiation, not an automatic upgrade, and v1 does
not need it.

## Security

WebRTC media is end-to-end encrypted with **DTLS-SRTP** by mandate, so even a TURN relay
forwards ciphertext it cannot read. The pairing code and link therefore do not protect the
video; they protect **admission** and **negotiation integrity**.

A room code shared between two devices is a **bearer capability** — it authorises entry. It
does not, on its own, prove *which* peer is on the other end: whoever reaches the room first can
claim to be the rig. Binding the rig's **DTLS fingerprint** into the QR/link closes that,
because the QR is an out-of-band channel the two devices share in person. With the fingerprint
verified out of band, the signalling server can stay untrusted.

## What we build on

- **Signalling:** a Worker with one **Durable Object per room**, using the **WebSocket
  Hibernation API** so the object sleeps while clients stay connected and billable duration does
  not accrue while idle ([Cloudflare Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)).
  Workers are TCP-only and can never carry media, which is the boundary we want.
- **TURN:** Cloudflare's managed TURN, with short-lived credentials minted by the Worker so the
  API token never reaches the client. Free alongside the Realtime SFU; otherwise $0.05 per
  real-time GB outbound ([Cloudflare Realtime TURN](https://developers.cloudflare.com/realtime/turn/)).
  STUN is at `stun.cloudflare.com:3478`.
- **Not the SFU.** Cloudflare's Realtime SFU routes *all* media through Cloudflare — the
  opposite of peer-to-peer. It is the escape hatch if this ever becomes multi-viewer, not the
  starting point ([Cloudflare Realtime SFU](https://developers.cloudflare.com/realtime/sfu/)).

## Sources

- MDN — [Signaling and video calling](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Signaling_and_video_calling)
- MDN — [WebRTC connectivity](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Connectivity)
- MDN — [RTCPeerConnection.restartIce()](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/restartIce)
- WebRTC for the Curious — [Connecting](https://webrtcforthecurious.com/docs/03-connecting/)
- IETF — [RFC 8445: ICE](https://datatracker.ietf.org/doc/html/rfc8445)
- [PeerJS docs](https://peerjs.com/docs/)
- Cloudflare — [Realtime overview](https://developers.cloudflare.com/realtime/), [SFU](https://developers.cloudflare.com/realtime/sfu/), [TURN](https://developers.cloudflare.com/realtime/turn/)
- Cloudflare — [Durable Objects: Use WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
