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

**What.** State the accuracy budget, surface the measured error, and be honest about the two
things that bound it: the error at the marker, and the flat-surface assumption. Overlay accuracy
depends on camera resolution, lens distortion, lighting, and the flat-surface assumption; a draped
cloth breaks the homography.

**The frame.** This is meant to **replace the paper pattern** you would otherwise print, tape
together and pin — that is the point of the tool, not a caveat. The honesty is about what the guide
can promise while it does that: a measured error at the marker that grows away from it, and a flat
cloth underneath it. Where the cloth is not flat, or the error is larger than the tolerance, say
so; never a silently wrong overlay.

This reversed a phrase the plan used to carry — *"a cutting guide, not a replacement for a printed
pattern where millimetres matter"*. Aster removed it on 2026-12-03: replacing paper patterns is the
aim, and a page that offers to fall back to paper is arguing against itself. What stays is the
measured limits. `docs/brand.md` and `test/copy-units.test.ts` hold the imperial default that the
copy has to follow.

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

## Beyond v1 — the feature path

v1 is the floor. The features that turn it into a tool used on every project — whole-pattern
ingest, cast controls, cutting aids, translation and offline use — are sequenced with their
dependencies in [`features.md`](features.md). Each is an open issue, and the path says what
depends on what and why the order is that order.

## Brand assets — what is left open

The social avatar ships (see [`brand.md`](brand.md)), with two things deliberately not done. They are
filed rather than described here so they cannot close with a PR:

- [`left-undone` #40](https://github.com/therebelrobot/patterncast/issues/40) — the 16-unit avatar
  drawing is a board in Penpot, not a component.
- [`left-undone` #41](https://github.com/therebelrobot/patterncast/issues/41) — the twelve superseded
  pastel options still sit beside the shipped set.

`gh issue list --label left-undone` is the list; if this section and that command disagree, the
command is right.
