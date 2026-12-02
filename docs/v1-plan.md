# patterncast — v1 plan

patterncast opens a PDF sewing pattern, reduces it to a **line-only** drawing, and casts it
onto a fabric surface through a camera at **1:1 physical scale**. A second device can hold the
camera while you work at the cloth.

Nothing needs an account, an install, or a login. The client is static; the only server is a
small signalling Worker that relays opaque blobs for a minute and then gets out of the way.

v1 is **two phases, worked in order**. Phase 1 stands alone as a single-device tool; phase 2
adds the second device and builds on the same overlay. Every item is a GitHub issue.

Sizes: **S** an afternoon, **M** a day or two, **L** a week or more.

---

## Phase 1 — one device

### 1. PDF ingest and line-only extraction — S/M

**What.** Open a pattern PDF and render it as a transparent, **stroke-only** drawing — cut
lines, seam lines, grainlines, darts, notches, labels — with no fills and no paper background,
so the fabric reads through.

**Touches.** `pdfjs-dist`, already the obvious choice for reading a PDF in the browser. The
clean line-only source is the PDF's own **path operators** (`getOperatorList()`), which is
scale-independent and yields true outlines; a scanned pattern with no vector content falls
back to raster edge detection, with the quality caveat shown. A fill/stroke distinction is
needed so solid pieces are not rendered as blocks.

**Decisions.** Vector-first with a raster fallback, or raster-only for simplicity? (Leaning:
vector-first — the output is better and the code is not much more.)

### 2. Calibration sheet — S

**What.** A printable page (A4/Letter) carrying a **machine-readable fiducial**, registration
marks, and a **printed ruler strip** (e.g. 100 mm with 1 mm ticks and cm marks), plus the
instruction to measure it with a real ruler before trusting the overlay.

**Why.** The camera needs a known-scale, known-pose reference to solve the homography; the
person needs a way to confirm the page printed at 100% and not "fit to page".

**Decisions.** Which fiducial — an ArUco/AprilTag-style marker (robust, needs a detector
dependency) or a plain square the user taps to size (no dependency, less robust)? (Leaning:
a printed marker, with the ruler strip as the human check.)

### 3. Camera overlay (cast) — L

**What.** A live camera view of the surface with the line-only pattern drawn on top, locked to
the calibration sheet, at true scale. Includes a manual scale/rotation/offset nudge, and a
clear statement of the measured error after calibration.

**Touches.** `getUserMedia` for a live stream; the fiducial detector; a homography solve; a
canvas overlay. The fiducial detector is a **new dependency** and gets its own licence and
CVE check.

**Decisions.** A single flat homography (assumes a flat surface) — and what the UI says when
the cloth is not flat. Which line set leads the overlay, cut or seam.

### 4. Accuracy and limits — S

**What.** State the accuracy budget, surface the measured error, and be honest that this is a
cutting guide, not a replacement for a printed pattern where millimetres matter. Overlay
accuracy depends on camera resolution, lens distortion, lighting, and the flat-surface
assumption; a draped cloth breaks the homography.

---

## Phase 2 — two devices

### 5. Signalling Worker — M

**What.** A Worker with **one Durable Object per room**, using the **WebSocket Hibernation
API**, that relays opaque blobs between the devices in a room and holds nothing that outlives
it. Adds `wrangler` as a dependency and a deploy target.

**Why.** Two browsers cannot find each other without a rendezvous; this is the smallest one
that works, and it never has to be trusted.

### 6. Pairing — M

**What.** The rig generates a **pairing ticket** — room + code + its DTLS fingerprint — and
shows it as a QR (and a short human code). The handheld scans or enters it. The Worker
authorises the room by code; the handheld verifies the rig by fingerprint. Codes are
high-entropy, short-lived and single-use.

**Why.** A shared code is a **bearer capability**: it authorises entry, but it does not prove
*which* peer is on the other end. The fingerprint, carried out of band, is the authentication
that lets the signalling server stay untrusted.

**Also.** TURN credentials are minted by the Worker from a stored token, so the token never
reaches the client.

**Built.** The decisions this item left open are settled in [`pairing.md`](pairing.md): the room is
the derivation of the code, the window is ten minutes on the Worker's clock, and a room pairs once.

### 7. Two-device rig — M/L

**What.** A **rig** device whose camera frames the cloth, and a **handheld** device that shows
the rig's live view with the overlay, with pan/zoom on the handheld so the camera can stay
put. WebRTC media, peer-to-peer where it can be, TURN only when it must be.

**The real decision.** Where the overlay is composited: the rig streams **raw video** and the
handheld solves the pose and draws the overlay (keeps interaction local, ships full video), or
the rig composites and streams the **finished picture** (lighter on the handheld, but the
handheld has nothing to adjust).

**Degrade, don't die.** If the connection cannot be established, fall back to single-device
mode with a clear state — never a frozen or black frame.

---

## The two relaying ideas, named once

- **Signalling relay** — the Worker carrying SDP/ICE. Always present; expected; untrusted.
- **Media relay (TURN)** — a fallback candidate ICE picks only when a direct path fails. It is
  **not** a bootstrap phase the connection leaves. "P2P for video, relay only when we must" is
  ICE's default behaviour, not something to build.

The reasoning, with sources, is in [`research-webrtc.md`](research-webrtc.md).

---

## Not v1

- **Multi-viewer or an SFU.** A relay-based SFU is the escape hatch if this ever becomes more
  than two devices, not the starting point.
- **Any storage.** No pattern, frame, or user is persisted. If a change starts storing one, it
  is wrong.
- **boltbook integration in this repo.** The "export to patterncast" action lives in boltbook
  and hands a stored PDF over; patterncast accepts a PDF directly and does not depend on it.
- **Sending the pattern to the rig.** The rig needs a camera and a peer connection; the device in
  your hand is the one with the pattern on it. Shipping the PDF over the data channel would mean
  the rig holding a copy of the pattern, which is a storage question this version does not open.

---

## What v1 leaves open

v1 shipped, and these are the things it deliberately or unavoidably left behind. Each is an issue;
this list exists so none of them survives only in a pull request description.

**Safety and cost**

- [#33](https://github.com/therebelrobot/patterncast/issues/33) — **TURN credentials are capped per
  caller, not per pairing.** `/turn` mints an hour-long credential from a key in the Worker, but has
  no room identity to count against, so a caller can mint repeatedly. That is an open relay billed
  per GB, and it is the one cost line that grows with use. Sized alongside
  [#21](https://github.com/therebelrobot/patterncast/issues/21).
- [#34](https://github.com/therebelrobot/patterncast/issues/34) — **The relay path is unproven.**
  The two-device run was direct (`host`/`prflx`); no frame has ever crossed TURN. The code and the
  *Relayed through TURN* label exist, and the fallback has never been exercised for real.

**Evidence**

- [#35](https://github.com/therebelrobot/patterncast/issues/35) — **The media path has no automated
  test.** It was proved once with a throwaway two-tab script and a synthetic camera. Nothing in the
  suite touches `RTCPeerConnection`, so a regression there would pass CI.

**Accuracy**

- [#36](https://github.com/therebelrobot/patterncast/issues/36) — **Error is only measured at the
  marker.** The quoted ±1 mm is a figure at the fiducial; the cutting happens elsewhere on the
  sheet, where the number is extrapolated rather than measured. Multi-point calibration is the
  honest next step.

**Smaller, and deliberate**

- **No in-app QR scanner.** The system camera opens the link, which is the whole carrier. Recorded
  in [`pairing.md`](pairing.md).
- **No persistent rig identity.** A certificate and a pairing per session; trust is not remembered
  across sessions. Also in [`pairing.md`](pairing.md).
- **No line-thickness control.** The overlay width follows the display. Tracked as
  [#18](https://github.com/therebelrobot/patterncast/issues/18).

