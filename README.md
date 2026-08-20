# Stasis

Stasis is a Vite + vanilla TypeScript static prototype for the MoonCat dormancy field. It renders the complete `>=4-year` cohort—2,578 MoonCats held by 886 EOA or delegated-EOA wallets—as pixel-art sprites on one continuous responsive Canvas 2D atmosphere, ordered from least dormant to oldest by exact last-outgoing age.

## Setup

Requires Node.js 20 or newer and sibling read-only checkouts at:

- `../mooncat-holder-activity`
- `../catmoon`

```sh
npm install
npm run sync:data
npm run check
npm run dev
```

`npm run sync:data` reads `mooncat-holder-activity/data/holders.json`, `data/holding-tenure.json`, and `dormancy-findings.md`, validates the pinned snapshot and cohort invariants, writes `public/data/stasis.json`, and copies CatMoon's `public/img/allcats.png` into the local public assets. The script validates the atlas as 3,360 × 3,498 pixels (160 × 159 tiles at 21 × 22 pixels). It fails loudly if source data is missing, malformed, mismatched, or incomplete.

`npm run build` runs the data sync automatically before Vite produces `dist/`. The deployed site has no runtime dependency on either sibling repository, RPC, API, or blockchain.

## Data provenance

The pinned source is Ethereum mainnet finalized block `25,784,643` at `2026-08-18T21:23:35Z`. Dormancy means the holder address's last outgoing Ethereum L1 transaction relative to that snapshot. It is a conservative activity signal, not evidence that keys are lost, that a wallet is abandoned, or that there has been no activity on another chain.

The generated artifact keeps holder records separate from cat records: cats refer to a deduplicated numeric holder entry, and each cat carries its exact outgoing timestamp, rescue order, CatID, rescue-year and early-rescue flags, dormancy band, and cleanly joined current holding-since timestamp from the tenure artifact. The annual bands are calculated from exact UTC calendar-anniversary cutoffs and are validated as `1,387 / 456 / 28 / 74 / 543 / 90`.

## Architecture

- `scripts/build-stasis-data.mjs` is the deterministic source-to-presentation pipeline and local atlas sync.
- `src/main.ts` loads only the generated JSON and local atlas, builds one exact-age-sorted logical layout, interpolates settling continuously from loose to regular, applies deterministic age-decaying positional disorder that reaches zero by 8+ years, and crops upright sprites into bounded Canvas 2D chunks. A single stage-level pointer listener uses inverse CSS/layout coordinate mappings for desktop hover and mobile tap inspection, presenting one anchored metadata annotation and a reusable alpha-derived pixel outline without creating per-cat DOM nodes or a redraw loop. A pinned inspection builds a holder-count lookup and gently dims non-group cats by redrawing only allocated chunks; later chunks use the current holder state when allocated, and a passive scroll listener clears a pin only after its sprite fully leaves the viewport. The floating control menu can redraw allocated chunks with classification text, alternating holder-run backdrops, or raw rescue IDs, or toggle a separate stepped SVG age-bucket outline without Canvas redraw; the lightweight age bubble follows the current field position. Chunks are allocated near the viewport and released when far away; row boundaries are chosen so sprites do not cross chunk seams.
- `src/styles.css` owns the mobile-first page shell, normal-flow Stasis title bar, floating hamburger, centered age bubble, document-wide cooling gradient, and staged image background studies. Atmosphere / space 4 is currently fixed as the default while the gradient and other image-theme code remains available in source for later comparison restoration. No framework or interaction library is used.

## Deliberate v1 exclusions

There is no animation, motion, physics, parallax, gas-to-solid treatment, cohort toggle, same-holder group navigation, name label, search, routing, detail panel, wallet connection, live RPC/API call, or 2–4-year/never-sent cohort. Same-holder reveal is limited to a pinned inspection and has no companion navigation. Browser/headless visual testing is intentionally not part of this prototype; inspect the rendered field manually after starting Vite.
