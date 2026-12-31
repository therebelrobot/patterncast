# patterncast — the feature path

v1 answered *can this work at all?* — a pattern, a camera, a true-scale line on cloth. This is
what turns it into the tool someone reaches for every time they cut. Every item below is an open
issue; the order is chosen by dependency and by what unblocks the most use, not by what is
easiest to draw.

Nothing here changes the founding rules: **no accounts, nothing stored, the signalling server is
untrusted, media is peer-to-peer, and 1:1 is the default.** A feature that needs any of those
to bend is not on this path.

Sizes follow [`v1-plan.md`](v1-plan.md): **S** an afternoon, **M** a day or two, **L** a week or
more.

---

## Where v1 left the surface

v1 ships ingest, a printed calibration sheet, the camera cast, and the two-device rig
([#1](https://github.com/therebelrobot/patterncast/issues/1)–[#7](https://github.com/therebelrobot/patterncast/issues/7)).
The cast is honest about its limits ([#4](https://github.com/therebelrobot/patterncast/issues/4)),
and line thickness is already filed ([#18](https://github.com/therebelrobot/patterncast/issues/18)).

What v1 does **not** do is hold a whole pattern: it reads the first page, draws every layer at
once, and offers one line colour. That is the gap this path closes first, because every cutting
aid downstream assumes one assembled pattern in one coordinate space.

---

## The path at a glance

| Phase | Issue | Size | Depends on | Why here |
|---|---|---|---|---|
| 1. Whole pattern | [#50](https://github.com/therebelrobot/patterncast/issues/50) — assemble tiled pages | L | — | The unit of work: one pattern, one coordinate space |
| 1 | [#51](https://github.com/therebelrobot/patterncast/issues/51) — choose PDF layers | M | — | One size instead of every size at once |
| 1 | [#52](https://github.com/therebelrobot/patterncast/issues/52) — SVG input | M | — | More patterns, and an easier extraction path |
| 1 | [#49](https://github.com/therebelrobot/patterncast/issues/49) — calibrate without a printer | M | — | Removes a hard dependency; independent of ingest |
| 1 | [#57](https://github.com/therebelrobot/patterncast/issues/57) — fullscreen cast | S | — | Small, immediate, and gets chrome out of the cloth |
| 2. Controllable cast | [#53](https://github.com/therebelrobot/patterncast/issues/53) — mirror, quarter-turn, reset | S/M | — | The transform model the later tools compose with |
| 2 | [#54](https://github.com/therebelrobot/patterncast/issues/54) — line colour and contrast | S | — | Legibility on the actual cloth |
| 2 | [#18](https://github.com/therebelrobot/patterncast/issues/18) — adjustable line thickness | S | — | Already filed; same control surface |
| 2 | [#61](https://github.com/therebelrobot/patterncast/issues/61) — zoom to a point, fit view | S | — | The detail is rarely in the centre |
| 3. Translatable surface | [#60](https://github.com/therebelrobot/patterncast/issues/60) — i18n | M/L | Phase 2 controls | Do it before the UI-heavy cutting aids land |
| 4. Cutting aids | [#56](https://github.com/therebelrobot/patterncast/issues/56) — line tool | L | [#53](https://github.com/therebelrobot/patterncast/issues/53) | Measure, grain, folds, lengthening in one primitive |
| 4 | [#55](https://github.com/therebelrobot/patterncast/issues/55) — alignment guides | M | [#53](https://github.com/therebelrobot/patterncast/issues/53), [#54](https://github.com/therebelrobot/patterncast/issues/54) | Verify at the cut, not at the marker |
| 4 | [#58](https://github.com/therebelrobot/patterncast/issues/58) — deliberate resize | S | — | A separate, explicit scale control |
| 5. Reach | [#59](https://github.com/therebelrobot/patterncast/issues/59) — install and work offline | M | [#47](https://github.com/therebelrobot/patterncast/issues/47) | Offline at the cutting table; after the route settles |
| 6. Shared room (exploratory) | [#62](https://github.com/therebelrobot/patterncast/issues/62) — third desktop in the room | L | [#50](https://github.com/therebelrobot/patterncast/issues/50), [#6](https://github.com/therebelrobot/patterncast/issues/6), [#7](https://github.com/therebelrobot/patterncast/issues/7) | Pattern prep and camera setup on a real screen; changes the two-peer cap |

Rough total: **8–11 focused weeks** for one person, including tests and the screenshot pass. At a
day a week that is a quarter or two. The estimate is deliberately fuzzy; Phase 1 carries the real
unknown. Phase 6 is not in that number: it is an exploration that may change the room model, so it
is scheduled only after its design note is agreed.

---

## Phase 1 — make the pattern whole

**Why first.** A camera overlay has to hold one coordinate space across the whole piece. Until a
tiled pattern is assembled, a layered pattern is reduced to one size, and an SVG is accepted,
every later feature is operating on a fragment and pays the tiling cost again.

**The work.**

- **#50 — assemble tiled pages.** Render the page range, place it on a columns × rows grid, apply
  the overlap, and feed one outline to the cast. This is the largest item and the one with a real
  performance risk on a phone: a six-page A4 pattern is a lot of vector geometry to hold in
  memory. Spike it on a real layered, four-page pattern before committing to the full range. **The
  spike is done** — [`spike-tiled-pages.md`](spike-tiled-pages.md): four pages cost 346 KiB and
  under a millisecond of geometry per frame, and the work that actually matters is clipping each
  page to its own box, because extraction ignores clip paths and a clip-style export otherwise
  casts the whole sheet four times.
- **#51 — choose layers.** List the PDF's optional-content groups, default to the document's own
  visible state, and filter the extracted paths. If a producer's PDF names no groups, the control
  stays hidden rather than showing an empty list.
- **#52 — SVG input.** Normalise SVG geometry into the same path model, with a DPI choice for
  unitless documents.
- **#49 — calibrate without a printer.** A measured rectangle — the cutting mat's own grid, or
  tape — with four corner handles. Same solve, same accuracy report. It can run in parallel with
  the ingest work because it touches a different part of the client.
- **#57 — fullscreen cast.** Small and independent; ship it whenever there is a spare afternoon.

**Exit criteria.** A four-page layered A4 pattern and an A0 SVG each cast as one pattern at true
size; a printerless calibration produces the same accuracy figure as the printed sheet; the cast
can fill a 390×844 screen with no app chrome.

---

## Phase 2 — make the cast controllable

**Why second.** These are the controls the cutting aids compose with. Mirror and quarter-turn
introduce the transform state that #55 and #56 need; colour and thickness make the result
readable; point zoom makes inspection possible. None of them depends on Phase 1, so the phase can
overlap with the end of it if there are two people.

**The work.**

- **#53 — mirror, quarter-turn, reset.** Exact transforms, not slider approximations, composed
  before the homography, with arrow-key nudge in fixed physical steps.
- **#54 — line colour and contrast.** A small set of presets plus high contrast. Only the overlay
  changes; the camera image stays the real world.
- **#18 — line thickness.** Already filed; lands naturally beside the colour control.
- **#61 — zoom to a point and fit view.** Reuses the focus-aware zoom already in
  [`client/zoom.ts`](../client/zoom.ts). A tap takes one 1.5× step about the tapped point; Fit
  returns to the whole frame and the next tap (or Back to zoom) restores the view it gave up. The
  ceiling is **4×**, past which a 720p frame is empty magnification: `clampView` and `zoomAt`
  enforce it for taps, pinch, buttons and keys alike. Keys are `+`, `−` and `F`; the video and
  overlay stay in one transform throughout.

**Exit criteria.** Mirror, rotate, reset, colour, thickness and point zoom all work from the cast
view; composed transforms have tests; the overlay stays locked to the video through every
transform.

---

## Phase 3 — make the surface translatable

**Why between controls and cutting aids.** Translation is cheapest while the UI is still small,
and the line tool and guides are the largest remaining block of new interface. Extracting strings
after Phase 2 means those features are translatable from birth instead of being retrofitted a
phase later.

**The work.** [#60](https://github.com/therebelrobot/patterncast/issues/60) — typed message keys,
one catalogue, no inline English left in components, locale detection, a switcher, and at least
one reviewed non-English locale. Units stay independent of language.

**Exit criteria.** The interface has no hard-coded user-facing strings; a missing key fails a
test; a second locale can be selected; imperial remains the default regardless of locale.

---

## Phase 4 — make it a cutting tool

**Why last among the build work.** These features assume a whole pattern (Phase 1), a stable
transform model (Phase 2), and a translatable surface (Phase 3). Built earlier, each would carry
its own workaround for the missing layer beneath it.

**The work.**

- **#56 — line tool.** Draw a line; measure it; align grain to horizontal and centre; flip along
  it; move the pattern by its length; step between saved lines; type a length and angle. This is
  the largest single feature on the path and the one that turns the cast from a picture into a
  cutting guide.
- **#55 — alignment guides.** Grid at a real spacing, pattern border, a Letter/A4 rectangle as a
  known-size check, and a wrong-side indicator driven by the flip state from #53.
- **#58 — deliberate resize.** A percentage control, separate from calibration, with the cast
  clearly marked as no longer 1:1 while it is off.

**Exit criteria.** A person can measure a seam, align a grainline, unfold a fold, lengthen a
piece, check the overlay against the mat at the point of cutting, and resize a toile — all
without leaving the cast view.

---

## Phase 5 — reach

**Why last.** Offline caching should follow the route split in
[#47](https://github.com/therebelrobot/patterncast/issues/47); caching a start URL that is about
to move creates churn and a stale-cache bug for the first users of the installed app.

**The work.** [#59](https://github.com/therebelrobot/patterncast/issues/59) — a service worker
precaching the build assets and pdf.js worker/cMaps, a versioned cache with an update path, and
an install affordance. **App assets only**: no pattern bytes, no camera frames, no settings.

**Exit criteria.** The built app boots and opens a local PDF with the network disabled; the cache
contains no user data; a new deploy replaces the old cache.

---

## Phase 6 — the shared room (exploratory)

**Why separate.** This is the only item that changes an invariant rather than adding a surface: the
room admits exactly one rig and one handheld, and the Worker refuses a third peer. It is also the
only item that broadens who can see the cloth. It should not be scheduled until a design note
settles whether the desktop receives live video, how it authenticates against the rig's
fingerprint, who holds the pattern, and what happens when one of three peers leaves.

**The work.** [#62](https://github.com/therebelrobot/patterncast/issues/62) — a desktop role for
pattern prep and camera setup, a session-only pattern handoff, and a room lifecycle for three
peers. The design note is [`third-desktop.md`](third-desktop.md).

**Exit criteria.** The design note is agreed; a third desktop joins without weakening the
fingerprint check; stitching, layers and scale can be done on it and handed to the cast; the rig
view is available for camera placement; a fourth peer is still refused; nothing is stored.

---

## Dependencies, drawn once

```
#50 ─┐
#51 ─┼──> #56, #55 (whole-pattern assumptions)
#52 ─┘

#53 ──> #55 (wrong-side state)
#53 ──> #56 (compose with the transform model)
#54 ──> #55 (guides share the line colour)

#47 ──> #59 (start_url must settle first)

Phase 2 controls ──> #60 (extract stable strings) ──> #56, #55 new UI

#50 ──> #62 (desktop stitching)
#6, #7 ──> #62 (room roles and the fingerprint check)
```

Everything else is independent and can be picked up in any order by whoever is free.

---

## What this path deliberately leaves out

These are decisions, not gaps. If one is reopened, it needs a new issue and a reason that beats
the one below.

- **Exporting a stitched pattern file.** The output of patterncast is light on cloth, not a file.
  A person who wants a stitched PDF already has the source pages.
- **Persisting layer, stitch or scale choices per file.** That is storage, and storage is the one
  line the project does not cross. Session-scoped state only.
- **Inverting the camera image.** Only the overlay changes colour. The video is the real world;
  inverting it would make the cloth harder to read, not easier.
- **A fourth viewer, a general multi-viewer feature, or an SFU.** Two devices, peer-to-peer, is the
  shape. The third shared desktop in [#62](https://github.com/therebelrobot/patterncast/issues/62)
  is a scoped exception — roles in one room, not the start of an audience.
- **Pattern grading.** Resizing by a percentage is explicit and crude; rule-based grading between
  sizes is a different product.
- **Machine translation shipped unreviewed.** The catalogue makes translation possible; a person
  still has to review it.
- **Raster or scanned patterns.** Vector-first is why the lines are clean. A raster mode would be
  its own issue with its own honesty about quality.
- **Projector keystone correction.** There is no projector: the camera is the sensor and the
  cloth is the screen.

---

## How each item lands

Every issue gets a PR that closes it. Any PR touching `client/` carries before/after screenshots
at **390×844**, through an asset branch — the rule in [`../AGENTS.md`](../AGENTS.md). Geometry and
transform work carries unit tests; a UI-only change carries the manual check named in its issue.
No item is done while a deliberate omission in it has no `left-undone` issue.

The order above is a recommendation, not a lock. If a translation arrives early, move Phase 3 up;
if the multi-page spike fails on a phone, split #50 before starting #51 and #52. What should not
move is the shape: **whole pattern → controllable cast → translatable surface → cutting aids →
reach.**
