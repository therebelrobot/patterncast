# patterncast brand

The mark is **the sheet**: the four corner registration crosses a calibration sheet carries,
around the point they register on. It comes from the one drawing the product already makes —
`client/components/CalibrationSheet.tsx` prints exactly these marks at the corners of the page —
so the app signs its own output rather than borrowing a sewing icon.

Chosen from five directions in [#23](https://github.com/therebelrobot/patterncast/issues/23).
The exploration lives in the Penpot file **`patterncast logo`** (project `patterncast`, on
design.aster.hn) — that is the sketch surface, and this repo holds what ships.

## Files

Three sources are drawn by hand; everything else is built from them.

| File | What it is |
|---|---|
| `brand/patterncast-mark.svg` | **source** — the mark, on a 32-unit grid |
| `brand/patterncast-mark-16.svg` | **source** — the 16 px drawing, on a 16-unit grid |
| `brand/patterncast-wordmark.svg` | **source** — the wordmark, outlined (see below) |
| `brand/patterncast-wordmark-reverse.svg` | built |
| `brand/patterncast-lockup.svg` / `-reverse` | built — mark + wordmark, horizontal |
| `brand/patterncast-lockup-stacked.svg` / `-reverse` | built — mark above wordmark |
| `brand/patterncast-mark-reverse.svg`, `patterncast-mark-16-reverse.svg` | built |
| `brand/patterncast-appicon.svg`, `-maskable.svg` | built — the ink tile, for rasterising |
| `client/public/favicon.svg` | built — the tab icon, scheme-aware |
| `client/public/favicon.ico`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | rasterised from the above |
| `brand/OFL-WorkSans.txt` | the licence the wordmark is drawn under |

Rebuild the derived SVGs with `node scripts/build-brand.ts`. `test/brand.test.ts` fails if a
source drifts from the numbers that script assumes.

The raster set is the one step with no script: the SVGs are rendered by a browser at exact
pixel sizes (180 / 192 / 512 / 512 maskable, and 16+32+48 for the `.ico`), which keeps the
antialiasing honest. Re-do it by hand if the art changes.

## The internal unit

The mark's stroke is the unit: **3.2 on the 32-unit box**, so `u = 0.1 × the icon box`. Every
gap in the system is a multiple of it, which is why the family scales as one thing.

- **Clear space**: `3u` — 30% of the icon's height, on all sides.
- **Lockup gap**: `4u`.
- **Wordmark**: x-height is `0.44 × the icon box`, so it always sits the same way against the mark.

## Minimum sizes

| Variant | Screen | Print |
|---|---|---|
| Mark (`patterncast-mark.svg`) | 24 px | 8 mm |
| 16 px drawing (`patterncast-mark-16.svg`) | 16 px, down to the favicon | 5 mm |
| Horizontal lockup | 120 px wide | 32 mm |

The numbers are where the mark still reads *in this drawing*, tested by rasterising at the exact
pixel size and looking — not inherited from another brand.

## Colour

One colour, and it is the repo's ink. Nothing else is needed, which is the point.

| Colourway | Token | Value |
|---|---|---|
| On light | `--ink` | `#16161a` |
| On dark (reversed) | `--paper` | `#fbfaf7` |

- The shipped SVGs use `currentColor`, so they inherit the surrounding text colour. The
  `-reverse` files pin `#fbfaf7` for contexts where `currentColor` resolves to nothing.
- On-light contrast is **16.9:1**; on-dark is **16.9:1**. Both clear the 4.5:1 the mark needs as
  a functional icon at small sizes.
- Never place the mark on a mid-value field. Never recolour it outside these two.

## Do / don't

- **Do** use the 16 px drawing at 16 px and below. **Don't** scale the 32-unit mark down to a
  favicon: at 16 px its four crosses fuse into a hash.
- **Do** keep `3u` of clear space. **Don't** crowd it against a rule, an edge, or a button.
- **Do** ship `patterncast-mark-16.svg` for small raster sizes. **Don't** pre-round or pre-shadow
  any app-icon asset — every host masks and shades it itself.
- **Don't** re-draw the crosses as five-pointed stars, ticks, or plus signs of another weight.
  The weight difference between the cross stroke and the centre dot is what holds the frame.

## The wordmark

`patterncast`, lowercase, outlined to paths — no live text, so it cannot reflow when a font
fails to load.

It is **modified type**, not set type: four deliberate changes on top of the face.

1. Instanced to **weight 500** from the variable font.
2. **Tracking −0.012 em**, tightened past the face's default.
3. Sidebearings trimmed to the ink, so the artboard is tight and the lockup gap is the only space.
4. **One structural move**: the two `t` crossbars are joined into a single bar through the `tt`.

**Licence.** The face is **Work Sans** by Wei Huang, under the **SIL Open Font License 1.1**
(`brand/OFL-WorkSans.txt`), which permits use in a logo including trademark use. It replaces
Avenir Next, which was used for the direction sheet but is licensed to Apple for the operating
system only and cannot be a mark. Outlining a face does not grant a licence — this one is
carried in the repo so the claim is checkable.

## Governance

Aster owns the mark and approves changes. Anything that touches `brand/patterncast-mark*.svg` or
the wordmark is a decision, not a tweak: the crosses' ratio and the `tt` bar are the two things
that stop the mark being generic.

## Clearance

**Not cleared.** Before this mark is relied on commercially, search the word and the device by
class on USPTO, EUIPO and WIPO, and reverse-image-search the device. `patterncast` is a
distinctive word; four registration crosses are a common printing device and cannot be
protected on their own.
