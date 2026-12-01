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

