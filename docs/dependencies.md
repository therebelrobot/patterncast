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
| `js-aruco2` | ^2.0.0 | MIT | Detect the ArUco fiducial in a camera frame (#3) | 2026-12-01 |

## js-aruco2 — 2026-12-01

A JavaScript port of ArUco (the marker dictionary the sheet is printed with).

- **Licence:** MIT. Zero runtime dependencies. `npm audit` / [OSV](https://osv.dev) clean.
- **Why it is here:** the sheet prints the classic 5×5 dictionary (`aruco-marker`, id `FIDUCIAL_ID`);
  `js-aruco2`'s `ARUCO` dictionary detects exactly that, verified in `test/detect.test.ts`, so
  generation and detection agree by construction rather than by luck.
- **Supply-chain note:** a single published version (2.0.0, 2025-06-19) under one maintainer — a
  thin footprint, which is why it is contained. Everything the app needs is behind
  [`client/detect.ts`](../client/detect.ts); if the library is ever abandoned or replaced, only
  that file changes.
- **Build note:** the package exports through a top-level `this` (`this.AR = AR`, `this.CV = CV`),
  which Node and esbuild resolve but Rolldown (Vite 8) does not — it rewrites `this` to
  `undefined`. The `jsArucoCommonJs` plugin in [`vite.config.ts`](../vite.config.ts) appends the
  ordinary CommonJS exports the modules meant to set, so the production build matches Node.
