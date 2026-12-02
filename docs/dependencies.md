# Dependencies

The runtime dependencies, what each is for, and its licence. A new dependency gets a row here
before it is used — the v1 plan ([`v1-plan.md`](v1-plan.md) §3) asks for a licence and CVE check
for the fiducial detector, and this is where that lives.

`npm audit` reports no vulnerabilities for the current tree.

| Package | Version | Licence | Purpose | Vetted |
|---|---|---|---|---|
| `react` | 19.3.1 | MIT | UI | scaffold |
| `react-dom` | 19.3.1 | MIT | UI | scaffold |
| `pdfjs-dist` | ^6.5.438 | Apache-2.0 | Read pattern PDFs; extract line-only vector paths (#1) | scaffold |
| `aruco-marker` | ^3.0.1 | MIT | Generate the ArUco fiducial printed on the sheet (#2) | 2026-11-30 |
| `uqr` | 0.1.3 | MIT | Draw the pairing QR (#6) — zero dependencies, no DOM | 2026-12-02 |

`uqr` encodes the pairing link into a boolean matrix; [`client/qr.ts`](../client/qr.ts) turns that
into one SVG path, so no third party's markup is injected and the quiet zone is ours to size. It
was checked against the same bar as the detector: MIT, zero runtime dependencies, no advisories.

## pdfjs-dist: the legacy build (2026-12-01)

The **modern** build (`build/pdf.mjs`) calls `Map.prototype.getOrInsertComputed` unguarded — a
proposal method no shipping engine has yet (not Node 24, not WebKit) — so opening a PDF throws
`getOrInsertComputed is not a function` on the phone ([#17](https://github.com/therebelrobot/patterncast/issues/17)).

The **legacy** build (`legacy/build/`) bundles the core-js polyfills for exactly that — in both the
main module and the worker — so [`client/pdf.ts`](../client/pdf.ts) imports from there. No extra
dependency: the polyfill rides with the build already chosen.

## The fiducial detector is not a dependency

[#3](https://github.com/therebelrobot/patterncast/issues/3) expected the detector to be a new
dependency. It was tried — `js-aruco2` (MIT, zero runtime deps, no OSV advisories) — and removed
on 2026-12-01:

- The package exports through a top-level `this` (`this.AR = AR`, `this.CV = CV`). Node and a
  direct esbuild bundle resolve it, but **Vite's dev dependency optimizer rewrites `this` to
  `undefined`**, so `(void 0).CV = CV` throws while the module evaluates and the whole app blanks.
  A build-time shim did not cover the dev path.
- We print exactly one marker, so a general ArUco implementation is more than the job needs.

[`client/detect.ts`](../client/detect.ts) now does it directly, with no dependency: adaptive
threshold, the largest dark quad, then a check that the quad really is our marker by unwarping it
to the printed grid and comparing cells. That last step is also why the printed pattern and the
detector cannot drift — both read `fiducialCells`.

## Dev dependencies (2026-12-01)

The Worker ([#5](https://github.com/therebelrobot/patterncast/issues/5)) added two, both dev-only —
neither ships to a client:

| Package | Version | Licence | Purpose |
|---|---|---|---|
| `wrangler` | ^4.170.0 | MIT OR Apache-2.0 | Run and deploy the signalling Worker |
| `miniflare` | ^5.20261129.0-beta | MIT | Run the Worker against workerd in the tests |

`miniflare`'s options moved to a `workers: [...]` shape in v5, so the test passes its flat,
v4-style options through `convertV4MiniflareOptions`.

An npm `overrides` entry pins `ws` to `^8.23.1`, clearing the one transitive advisory
([GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)) that `wrangler`/`miniflare`
otherwise drag in; `npm audit` is clean.


