# Moving the overlay with the cloth (#42)

Written 2026-12-29 for [#42](https://github.com/therebelrobot/patterncast/issues/42). This is an
exploration: the output is this note and a throwaway spike, not shipped production code.

**Question.** A small cutting surface is smaller than a pattern piece. The camera is fixed, the
person cuts one section, pulls the fabric along, and cuts the next. How should the rendered pattern
move with the cloth so it stays registered to the fabric?

**Answer.** The target flow is **digital sectioning (D)**, aligned by a **marker attached to the
cloth (A)** once a reusable flat marker proves practical, with a **fixed sheet and a measured
advance (B)** as the first step and permanent fallback; a plain manual cloth-frame nudge (E) stays
the degraded fallback when nothing can be measured. The **smallest first step** is B's measured
translation: a session-only cloth-frame offset in the sheet's millimetre plane, computed by the
existing marker solve and applied to the overlay. Rotation, drift checks/re-zero, the section flow,
and automatic marker-on-cloth tracking are deferred as separate issues linked below.

This does not change anything the app promises today: no storage, no accounts, the camera stays
put, the pattern stays on the handheld, and the flat-surface limit ([#4](https://github.com/therebelrobot/patterncast/issues/4))
still holds for every pose.

## The coordinate spaces

Four spaces meet at the overlay, and the cloth frame is the one that does not exist yet.

```
pattern page pixels
   │  × mmPerPx (extraction scale, e.g. 0.174625 mm/px for Letter at 1600 px)
   ▼
pattern millimetres ── cloth frame ──▶ sheet / cloth millimetres ── marker quad ──▶ image pixels ── nudge ──▶ drawn overlay
  (flat pattern,      (p_sheet = R(θ)·p + c)     (fixed calibration plane,      (H from the marker's    (calibration
   origin top-left)    c = cloth origin in         origin = marker top-left      detected corners,       correction in
                       sheet mm, starts (0,0))     or manual-rect first corner)   or manual rectangle)    image px)
```

| Space | What it is today | Where it lives |
|---|---|---|
| **Pattern page pixels** | The outline as extracted from the PDF/SVG | `client/outline.ts`; `mmPerPx = outline.widthMm / outline.widthPx` |
| **Pattern millimetres** | The pattern flat, origin at the pattern's top-left | `client/overlay.ts` scales page px by `mmPerPx` |
| **Sheet / cloth millimetres** | The calibration plane, x right and y down along the sheet; origin at the marker's top-left (or the manual rectangle's first corner) | The reference in `overlayHomographyForReference` |
| **Cloth-frame origin** | **New in this exploration:** a session-only point `c = (cx, cy)` mm in sheet space (later with rotation θ), mapping `p_sheet = R(θ)·p_pattern_mm + c` | Lives in `CastStage` state only; never stored |
| **Image pixels** | The camera frame; detection reports the marker corners here and the calibration nudge acts here | `client/detect.ts`, `client/homography.ts` |

At the start of a session `c = (0, 0)`, which is exactly today's anchor: the pattern's top-left sits
at the marker's top-left. When the cloth is pulled by a measured distance Δ in the sheet plane, the
fabric — and the pattern anchored to it — travels `+Δ` in sheet millimetres, so the cloth frame
updates `c ← c + Δ`. The transform is a rigid translation in the **sheet plane**, before the marker
solve, not a screen-pixel offset: with a tilted camera the same 76.2 mm advance is a different
number of image pixels at different points of the sheet (measured in the spike below).

The accuracy figure is still about the marker and the calibration solve ([#36](https://github.com/therebelrobot/patterncast/issues/36)).
An advance is only as good as the distance the person measured, and hand-measured advances can
accumulate drift; neither fact is hidden by the transform.

## The approaches, compared

Columns follow the acceptance criteria: automatic vs manual, handles rotation, cumulative drift,
fits a surface smaller than the sheet, needs a new printed reference, and rough size (S/M/L).

| Approach | Automatic vs manual | Handles rotation | Cumulative drift | Fits a surface smaller than the sheet | New printed reference | Size |
|---|---|---|---|---|---|---|
| **A. Marker travels with the cloth** | Automatic; detection re-finds the marker every ~120 ms and smooths it | Yes — the quad's order carries orientation and the solve handles rotation per frame | No manual accumulation; the absolute pose is re-solved while the marker is visible | Yes — only the reusable marker needs to stay in view, not the full sheet | Yes — reusable marker template and a defined marker-to-pattern offset | **M** |
| **B. Fixed sheet + measured advance** | Manual: enter the distance measured with a ruler or the sheet's ruler strip | Not by itself; the first step is translation only (rotation: [#158](https://github.com/therebelrobot/patterncast/issues/158)) | Yes — hand-measured advances accumulate (drift: [#159](https://github.com/therebelrobot/patterncast/issues/159)) | No — the fixed calibration reference stays in the camera view, so the surface still needs room for it | No — an ordinary ruler or the sheet's own ruler strip is enough | **S** (first step); M with rotation and drift handling |
| **C. Re-zero per section** | Manual: place the calibration sheet by the new section | Yes — a fresh pose each placement | No accumulation across a re-zero, but every placement is a fresh error and seam continuity is broken | No — the sheet is placed beside each section | No | **S** (already available as today's workaround) |
| **D. Digital tiling / sectioning** | Flow, not alignment: it still needs A, B or C to know where the cloth is | Inherits the alignment mechanism | Inherits the mechanism; overlap bands and registration marks expose drift | Yes — it is the only approach that splits a pattern to fit the surface | No for overlay-drawn marks; optional printed marks if using a cut seam | **L** |
| **E. Manual cloth-frame control** | Manual by eye, no measurement | Yes if a rotation control is added | Yes | No — the marker reference still has to stay in view | No | **S** |

Optical flow on the cloth itself is not on the short list: fabric has little texture, stretches,
and a homography from texture points is a different reliability claim from a fiducial. It stays a
rejected/deferred option until the fiducial path has been tried on real cloth.

## Recommended path and the smallest first step

**Path:** D as the flow, A as the automatic alignment mechanism once a flat reusable marker proves
practical, and B's measured advance as both the first step and the permanent fallback.

- **B first** because it is the smallest real change: one rigid translation added to the existing
  homography, no new hardware, no change to the sheet or detector, and it is immediately useful on
  a small surface with the sheet you already have. It also creates the cloth-frame transform that A
  and D will write into, so their geometry does not need to be invented twice.
- **A is the better long-term alignment** — it removes the need for the whole sheet in view and
  handles rotation and continuous movement — but it needs a physical reusable marker template and
  a real-hardware trial of occlusion and drape before the app can promise it.
- **E stays the degraded fallback** only when no ruler is available; an unmeasured drag is only as
  accurate as the eye, and measuring is barely more work.
- **C** is what the app already does when you move the sheet; it breaks continuity across a seam
  and is not a development path.

**Smallest first step** (implemented as a follow-up issue, not in this exploration):
a **session-only cloth advance** in Cast — a measured translation in sheet millimetres entered in
the current unit (imperial by default), composed as:

```
H_page→image = H_nudge ∘ H_marker→image ∘ T_sheet(c) ∘ S_page→mm(mmPerPx)
```

where `T_sheet(c)` is the cloth-frame translation, `c = (cx, cy)` mm starts at `(0, 0)` and grows by
each measured advance, with a Reset action. The control lives beside the calibration nudge but is
separate from it: the nudge still corrects the solve, the pattern transform still edits the
pattern, and the advance only moves the pattern with the cloth. The state is never persisted.

**What this first step defers** (each filed as a linked issue):

- Automatic tracking with a marker attached to the fabric (A) —
  [#156](https://github.com/therebelrobot/patterncast/issues/156)
- Splitting the pattern into sections with overlap and seam registration (D) —
  [#157](https://github.com/therebelrobot/patterncast/issues/157)
- Rotating the cloth frame when the pull is not square to the table —
  [#158](https://github.com/therebelrobot/patterncast/issues/158)
- Catching cumulative drift and re-zeroing between sections —
  [#159](https://github.com/therebelrobot/patterncast/issues/159)

The first step itself is tracked as
[#160](https://github.com/therebelrobot/patterncast/issues/160). No new printed reference is needed
for it: a normal ruler or the calibration sheet's ruler strip gives the measured distance.

## The throwaway spike

[`scripts/spike/cloth-advance.ts`](../scripts/spike/cloth-advance.ts) builds a synthetic 390 × 844
camera frame with a mildly perspective marker, a fixed millimetre ruler and a fabric panel whose
registration marks travel with the cloth. It uses the app's own `homographyFromPoints`,
`fiducialSquare` and `warpCommands`, adds the candidate `clothAdvanceHomography`, and advances the
cloth by **3 in** (the imperial default) = **76.200 mm**:

```
Cloth advance spike (#42)
viewport 390x844; marker 50.8 mm; mmPerPx 0.174625
advance: 3 in = 76.200 mm
sheet-plane displacement and image-pixel consequence:
  pattern origin       sheet Δ (0.000, 76.200) mm · image Δ (9.19, 147.08) px · error 0.00e+0 mm
  top-centre notch     sheet Δ (0.000, 76.200) mm · image Δ (16.13, 147.09) px · error 3.18e-14 mm
  bottom-right corner  sheet Δ (0.000, 76.200) mm · image Δ (30.12, 191.28) px · error 1.42e-14 mm
```

The displacement is measured by inverting the marker homography on each probe point: every probe
moved exactly 76.200 mm in the sheet plane (the residual is floating-point noise). The image-space
delta changes across the same step — 9.19 px at the origin vs 30.12 px at the far corner — because
the marker quad is tilted. A screen-pixel translation would have been wrong; a translation in the
sheet's millimetre plane before the solve is right.

Before/after captures at **390 × 844** from this fixture, stored on the parentless
`pr-assets/patterncastbot/cloth-advance` branch at commit
`a42aa57d5025ce1ed63b7295c1929d502699eddc`:

**Before — no cloth advance (fabric at 0 on the fixed ruler, overlay on the fabric edge):**

![Before: fixed camera, fabric at 0 in on the fixed ruler and the overlay aligned to it at 390x844](https://github.com/therebelrobot/patterncast/blob/a42aa57d5025ce1ed63b7295c1929d502699eddc/screenshots/42-cloth-advance-before-390x844.png?raw=true)

**After — cloth pulled 3 in (76.2 mm) and the overlay moves with it:**

![After: the marker and ruler stay fixed while the fabric and overlay both move 3 in down the sheet at 390x844](https://github.com/therebelrobot/patterncast/blob/a42aa57d5025ce1ed63b7295c1929d502699eddc/screenshots/42-cloth-advance-after-390x844.png?raw=true)

The spike is geometry only, not a performance or usability claim: it does not measure touch cost,
occlusion in a real camera frame, or a phone's frame budget.

## Failure behaviour

- **A non-flat new section.** The flat-surface assumption ([#4](https://github.com/therebelrobot/patterncast/issues/4))
  holds per pose: a fold, drape or bunch under the fabric breaks 1:1. With the fixed-sheet first
  step the marker stays flat and the app cannot see the cloth's shape, so the cloth-advance control
  must carry the caveat that an advance assumes the new section is flat and that a fold or drape
  breaks the guide; it must not claim accuracy for the advanced section. With a marker on the cloth
  (#156), a bent or degenerate marker produces no solve (four corners have no residual), so the
  overlay clears rather than drawing a wild one.
- **A lost or occluded reference.** Existing behaviour stands: when `detectFiducial` returns null,
  the corners and accuracy are cleared, `no-marker` status shows the marker hint, and the overlay
  canvas is cleared. The accumulated advance stays in session state, so when the marker is visible
  again the overlay returns at the advanced position; no stale pose is drawn over the video.
- **An advance too large for the camera view.** The translation must not be silently clamped or
  wrapped. If the pattern falls outside the camera frame, the UI keeps the entered value visible
  and says that the pattern is outside the view at this advance, with a Reset action (pan/zoom
  helps on the handheld; sections with overlap-drawn context arrive with #157).

## Reproducing

```
node --import tsx scripts/spike/cloth-advance.ts
SHOTS_DIR=/tmp/shots node --import tsx scripts/spike/cloth-advance.ts
```

The first command prints the sheet-plane and image-space displacements and fails if any probe
differs from the measured advance beyond floating-point noise. With `SHOTS_DIR` set it also writes
the fixture HTML and the two 390 × 844 PNG captures there, using the Playwright Chromium already in
the dev dependencies.

## Related

- [#42](https://github.com/therebelrobot/patterncast/issues/42) — this exploration
- [#160](https://github.com/therebelrobot/patterncast/issues/160) — Cast: advance the overlay by a measured cloth distance
- [#156](https://github.com/therebelrobot/patterncast/issues/156) — left undone: automatic tracking with a marker on the cloth
- [#157](https://github.com/therebelrobot/patterncast/issues/157) — left undone: sections with overlap and seam registration
- [#158](https://github.com/therebelrobot/patterncast/issues/158) — left undone: cloth-frame rotation
- [#159](https://github.com/therebelrobot/patterncast/issues/159) — left undone: drift checks and re-zero
- [#3](https://github.com/therebelrobot/patterncast/issues/3) — camera overlay at 1:1
- [#4](https://github.com/therebelrobot/patterncast/issues/4) — accuracy and limits
- [#36](https://github.com/therebelrobot/patterncast/issues/36) — measure error away from the marker
- [#74](https://github.com/therebelrobot/patterncast/issues/74) — lens distortion exploration
