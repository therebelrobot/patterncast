# Spike — assembling a tiled pattern (#50)

**Question.** A camera overlay has to hold one coordinate space across the whole piece, and a
pattern split across four A4 pages is the normal case. The v1 plan warns that *"a six-page A4
pattern is a lot of vector geometry to hold in memory"* and asks for a spike on a real pattern
before committing to the full range ([#50](https://github.com/therebelrobot/patterncast/issues/50)).

**Answer.** The geometry is cheap. The hazard is **clipping**, not memory: a producer that tiles by
drawing the whole sheet on every page behind a clip rectangle hands back the whole sheet on every
page, because extraction does not read clip paths. Assembling that naively casts the same drawing
four times.

Measured, not estimated. Everything below comes from the generated 2 × 2 A4 fixture in
[`scripts/spike/tiled-pattern.ts`](../scripts/spike/tiled-pattern.ts) and
`node --import tsx scripts/spike/report.ts`.

## The fixture

Generated rather than stored, so the repo carries no binary pattern:

- 2 × 2 A4 pages (210 × 297 mm), **10 mm overlap**, 18 pt registration crosses in each corner and a
  page label.
- One bodice piece spanning both columns and rows, so no page holds a complete drawing on its own:
  straight runs, four curves, notches either side of the long seams, a grainline and a waist seam.
- **600 short construction lines per page**, standing in for a real page's seam allowances, fold
  marks and drill holes. That density is a guess, and the numbers move with it; the script prints
  what it used.
- Two tile styles: `sliced` (each page emits only the geometry that crosses it, as most indie
  pattern exporters do) and `clipped` (the whole sheet on every page, inside a rectangle clip).

## Numbers

Four pages, extracted at the app's own scale (A4's longest side at 1600 device pixels):

| page | extract | paths | commands | path model |
|---|---|---|---|---|
| 1 | 17.2 ms | 618 | 1236 | 86.6 KiB |
| 2 | 3.9 ms | 618 | 1236 | 86.5 KiB |
| 3 | 2.9 ms | 618 | 1236 | 86.5 KiB |
| 4 | 2.6 ms | 618 | 1236 | 86.4 KiB |
| **total** | **26.6 ms** | **2472** | **4944** | **346 KiB** |

Page 1 pays pdf.js's start-up; the rest are ~3 ms. Four pages of path model is **346 KiB** — a
phone holds that without noticing.

One overlay frame, 60 frames averaged at 390 × 844, device pixel ratio 3:

| assembled | commands | warp | canvas stroke |
|---|---|---|---|
| 1 page | 1236 | 0.31 ms | 0.51 ms |
| 2 pages | 2472 | 0.28 ms | 0.53 ms |
| 4 pages | 4944 | 0.61 ms | 0.53 ms |

The canvas term is dominated by clearing and compositing a 1170 × 2532 surface, not by the
strokes, so it barely moves. Even the pessimistic reading — a mid-range phone at 5× this machine's
cost — leaves the whole frame under 6 ms of a 16.7 ms budget.

**This machine is not a phone.** These are Apple-silicon Chromium numbers, and they say the
structure is safe, not that a phone is fast. The safe design conclusion: keep warping per frame
for now; the ceiling is measured in pages of *tiled* geometry at this density, not in single
digits.

## The finding that changes the implementation

`extractOutline` walks paint operators and ignores clip paths
([`client/outline.ts`](../client/outline.ts)). That is correct for one page, where the page box is
the only clip that matters. It is wrong for a tiled file whose producer draws the whole sheet on
every page behind a clip rectangle:

| tile style | paths across 4 pages | reassembled segments | repeated |
|---|---|---|---|
| `sliced` | 2472 (1×) | 4944 | 11 |
| `clipped` | 9764 (**3.9×**) | 19528 | **5584** |

The clipped export reassembles to *the same drawing stacked four times*, not one sheet. Nothing in
the extraction path notices. **Assembly therefore has to clip each page's geometry to that page's
box before it offsets it** — a Liang–Barsky clip for straight runs and a subdivision for Béziers.
That is the real work in #50, and it is the part the issue's "render all pages, place them on a
grid" wording understates.

The fixture's 11 repeated segments are pieces that cross the 10 mm overlap: drawing them twice is
visually identical and harmless. Deduplication is a later optimisation, not a correctness
requirement.

## The other consequence: the sheet is bigger than the frame

The assembled bodice is **424 × 581 mm**, and the reassembled bounds confirm the grid maths lands
where the fixture drew it. A camera frame that holds the calibration marker at cutting accuracy
covers far less than that:

- The marker's own error is measured at the marker and grows away from it
  ([#36](https://github.com/therebelrobot/patterncast/issues/36)).
- So the person works in patches across the sheet, moving the camera or the cloth — which is what
  [#61](https://github.com/therebelrobot/patterncast/issues/61) (zoom to a point),
  [#55](https://github.com/therebelrobot/patterncast/issues/55) (guides) and
  [#56](https://github.com/therebelrobot/patterncast/issues/56) (line tool) exist for.

Assembly must not imply the whole sheet is visible at once. The cast should keep reporting error
where the marker is, and the assembled bounds should be visible as a number, not as a promise that
everything is in frame.

## What #50 should do

1. **A pure assembler.** `assemblePages(pages, layout)` where `layout` is
   `{ columns, rows, order: 'row' | 'column', overlapMm, align: 'top' | 'centre' }`, returning one
   `PageOutline` in a single millimetre space. Pure and unit-tested; the UI only picks the layout.
2. **Clip before offset.** Rectangle clip per page, in page space, before the translation. This is
   the part that makes a clip-style export correct rather than four copies.
3. **Unequal pages align, they do not stretch.** `top` and `centre` cover mixed Letter/A4 ranges.
4. **Tests that would fail without the clip.** A 2 × 2 and a 3 × 3 synthetic tile with known
   offsets, a segment that crosses a page boundary (it must appear once, cut at the edge), and a
   clip-style page (it must contribute only what its box contains).
5. **Re-run this report against a real four-page pattern** before shipping, with the fixture's
   density noted beside it. If a real pattern is an order of magnitude denser, the per-frame
   numbers above stop being comfortable and the overlay starts caching warped geometry.

## Reproducing

```
node --import tsx scripts/spike/report.ts
```

The browser half needs the Playwright suite from [#70](https://github.com/therebelrobot/patterncast/pull/70);
without it the report prints `not measured` for the canvas term and still produces everything else.
