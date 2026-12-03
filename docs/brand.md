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
| `brand/patterncast-avatar.svg` | built — the social avatar, riso on a pastel field (see below) |
| `brand/patterncast-avatar-16.svg` | built — the same avatar on the 16-unit bracket drawing, for tiles under 48 px |
| `brand/avatar/*.png` | rasterised from the two above — square and circle, 1024 / 512 / 400 / 180, plus 48 / 32 on the 16-unit drawing |
| `client/public/favicon.svg` | built — the tab icon, scheme-aware |
| `client/public/patterncast-wordmark.svg` | built — a copy of the wordmark for the landing hero, drawn under a mask so it takes `currentColor` |
| `client/public/og.png` | built — the 1200×630 social preview, rendered from `brand/og-card.html` |
| `client/public/favicon.ico`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | rasterised from the above |
| `brand/OFL-WorkSans.txt` | the licence the wordmark is drawn under |

Rebuild the derived SVGs with `node scripts/build-brand.ts`. `test/brand.test.ts` fails if a
source drifts from the numbers that script assumes.

The raster set is the one step with no script: the SVGs are rendered by a browser at exact
pixel sizes (180 / 192 / 512 / 512 maskable, and 16+32+48 for the `.ico`), which keeps the
antialiasing honest. Re-do it by hand if the art changes.

The social preview is the same way. `brand/og-card.html` is the source of
`client/public/og.png`; to re-render it, copy the card into `client/public/` while the dev server
runs (the wordmark mask is served from `/patterncast-wordmark.svg`), screenshot at **1200×630**,
and delete the copy. `test/copy-units.test.ts` fails if the PNG is not that size, because the
`og:image:width` and `og:image:height` tags say it is.

## Tokens

Colour, type, spacing and radius are tokens, and the source of truth is `client/tokens.css`. The
same set lives in Penpot as the `brand` token set in **`Patterncast — Marketing site`** (project
`patterncast`); change one and change the other.

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--ink` | `#16161a` | `#f2f1ee` | text, the mark, the ink fields |
| `--paper` | `#fbfaf7` | `#16161a` | the page, reversed text |
| `--muted` | `#6b6b76` | `#9a9aa4` | secondary copy, labels |
| `--line` | `#e2e0da` | `#2b2b31` | hairlines, rules |

Type: `--font-sans` and `--font-mono` for the system stacks — no webfont ships, so nothing reflows
when a font fails to load and the wordmark is an outline, not a glyph. The size ladder is
`--text-label` 10 px · `--text-note` 13 px · `--text-body` 14 px · `--text-base` 16 px ·
`--text-lede` 17 px · `--text-h2` 22 px · `--text-h1` 44 px · `--text-numeral` 64 px. Spacing is
`--space-1` … `--space-7` on 4 / 8 / 12 / 16 / 24 / 32 / 48.

**Imperial and Letter are the defaults, in copy as well as code.** Lengths read in inches, the
sheet is Letter at 100%, and metric is offered rather than assumed. A millimetre figure on the
landing page is a failure, not a style choice: `test/copy-units.test.ts` enforces it.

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
- **One exception**, and it is scoped to social avatars: see [Social media avatars](#social-media-avatars).

## Do / don't

- **Do** use the 16 px drawing at 16 px and below. **Don't** scale the 32-unit mark down to a
  favicon: at 16 px its four crosses fuse into a hash.
- **Do** keep `3u` of clear space. **Don't** crowd it against a rule, an edge, or a button.
- **Do** ship `patterncast-mark-16.svg` for small raster sizes. **Don't** pre-round or pre-shadow
  any app-icon asset — every host masks and shades it itself.
- **Don't** re-draw the crosses as five-pointed stars, ticks, or plus signs of another weight.
  The weight difference between the cross stroke and the centre dot is what holds the frame.

## Social media avatars

**One exception, and it is scoped.** An avatar is seen at 32–48 px, inside a circular crop, in a feed
full of other marks. The monochrome mark has nothing to sit on there, so the avatar carries a pastel
field and the mark is **burned into it** rather than laid on top.

| | |
|---|---|
| Field | `#F8D2D8` → `#CFE2F4`, linear, corner to corner |
| Mark | `#2A2430` at `color-burn`, 84% |
| Mark size | 80% of the tile — the largest that keeps the corner crosses inside a circular crop |
| Built by | `scripts/build-brand.ts` → `brand/patterncast-avatar.svg` |

`color-burn` divides by the ink, so the field shows through the mark as hue: magenta where the field
is rose, blue where it is sky. That is riso, not a tint, and it is why this file is not one colour.

Contrast is measured on the rendered pixels, not on the swatch:

| Where | Rendered | Contrast |
|---|---|---|
| Rose end | `#A6226B` | 5.0:1 |
| Centre dot | `#6C238B` | 6.8:1 |
| Sky end | `#3735AC` | 6.8:1 |

5.0:1 is the floor of the treatment and still clears the 4.5:1 the mark needs as a functional icon.
Darkening the ink buys contrast and costs the split; 84% is where the two balance.

### Square and circle

There is **one master**, and it is square. The circle is not a second design: it is the same file under
the mask a platform applies, and it works because the mark is inset to 80%, which keeps the four cross
tips inside the radius (`0.513 × 0.8 × 512 = 210 < 256`). Nothing is repositioned, resized or recoloured
for the circle, and a circle-cropped export is a preview of the mask, not an asset to draw again.

**Two drawings, and the threshold moves.** An avatar insets the mark to 80%, so a 32 px tile only
carries a 25.6 px mark — and the 32-unit crosses fuse into a hash well before the bare mark does. The
16-unit bracket drawing therefore takes over at **48 px and below**, not at 16 px. Above 48 px it is
the 32-unit mark.

### Rasters

`brand/avatar/` holds what a platform actually accepts, because none of them take an SVG. Square and
circle at **1024 / 512 / 400 / 180**, and **48 / 32** on the 16-unit drawing. The circle files are the
square artwork masked — transparent outside the radius, never redrawn.

They are rasterised from the two SVGs at exact pixel sizes and are not generated by a script, the same
way the app-icon set is not. **If the art changes they are stale**, and re-making them is part of the
change, not a follow-up.

**In Penpot** it is a component, `Avatar`, with one `Shape` property — `square` and `circle` — on
the `20 Avatars` page of `patterncast logo`. The square variant is the master; the circle variant is
the same artwork under the mask. Both carry the annotation, so the rule travels with the copy.

**Scope.** This applies to social avatars and nothing else. App icons, favicons, lockups, the sheet
and anything printed stay ink or paper: the app icon keeps its own 60% mark on the ink tile, and
`test/brand.test.ts` fails if any of the one-colour files grows a gradient, a filter or a bitmap.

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
