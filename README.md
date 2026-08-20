# Stasis

![Stasis screenshot](screenshot-v1.png)

**Stasis** is a MoonCat wallet-dormancy visualizer: a continuous field of 2,578 MoonCats held by 886 wallets whose last outgoing Ethereum L1 transaction was at least four years before the pinned snapshot.

**Live site:** https://stasis.zibzub.art/

The cats are ordered by exact dormancy age, from the most recently active wallets at the top to the longest-dormant wallets at the bottom. Dormancy is an activity signal only—it does not prove that keys are lost, that a wallet has been abandoned, or that its owner has had no activity elsewhere.

## How to use Stasis

- **Scroll through time.** The age bubble tracks the part of the dormancy field currently in view, from 4+ years through 9+ years.
- **Inspect a MoonCat.** Hover on desktop or tap/click a cat to see its rescue order, name when known, dormant age, last outgoing date, rescue classification, current holding surface, and related wallet information.
- **Pin an inspection.** A pinned cat keeps its detail card visible and highlights its holder relationship. The Etherscan icon opens the holder wallet on Etherscan.
- **Use the menu for alternate views.** `Highlight wallets`, `Outline Ages`, `Show rescue years`, and `Show rescue IDs` can be toggled independently. Display settings persist locally between visits.

The visualization is intentionally static: the deployed site uses the committed dormancy snapshot and MoonCat names already baked into `public/data/stasis.json`. There is no wallet connection, live RPC/API dependency, background refresh, continuous animation, or claim that a dormant wallet is lost or dead.

## Local development

Requires Node.js 20 or newer.

For a quick local preview using the committed presentation data and assets:

```sh
npm install
npm run dev
```

Type-check with:

```sh
npm run check
```

### Rebuilding the data

The deterministic data build expects sibling read-only checkouts at:

- `../mooncat-holder-activity`
  - Upstream scanner/data source: https://github.com/mooncatdao/mooncat-holder-activity
- `../catmoon`

Then run:

```sh
npm run sync:data
```

`sync:data` reads the pinned holder/dormancy and holding-tenure artifacts, joins MoonCat names and current holding surfaces, validates cohort invariants, writes `public/data/stasis.json`, and copies CatMoon's `public/img/allcats.png` into the local public assets. The atlas is validated as 3,360 × 3,498 pixels (160 × 159 tiles at 21 × 22 pixels), and the build fails loudly on missing, malformed, mismatched, or incomplete source data.

### Production build

For normal deployment, build directly from the committed snapshot and assets:

```sh
npm run build
```

This is self-contained and does not require the sibling source repositories, an RPC endpoint, an API, or blockchain access.

When you intentionally want to refresh the dormancy snapshot, names, holding surfaces, and sprite atlas from the sibling source repositories before building, use:

```sh
npm run build:fresh
```

That runs `sync:data` first and then builds the refreshed site. For now, routine deployments should use `npm run build` so the published site remains the pinned static snapshot.

## Data provenance

The pinned source is Ethereum mainnet finalized block `25,784,643` at `2026-08-18T21:23:35Z`.

Dormancy means the holder address's last outgoing Ethereum L1 transaction relative to that snapshot. The generated artifact keeps holder records separate from cat records: cats refer to a deduplicated numeric holder entry and carry presentation data including exact outgoing timestamp, rescue order, CatID, rescue-year and early-rescue classifications, dormancy band, holding-since timestamp, optional name, and current holding surface.

The six annual dormancy bands are calculated from exact UTC calendar-anniversary cutoffs and validated as `1,387 / 456 / 28 / 74 / 543 / 90`.

## Architecture

Stasis is a Vite + vanilla TypeScript site built around Canvas 2D rather than a UI framework.

- `scripts/build-stasis-data.mjs` is the deterministic source-to-presentation pipeline and local atlas sync.
- `src/main.ts` loads only the generated JSON and local atlas, builds a single exact-age-sorted field, renders bounded Canvas chunks on demand, and handles hover/tap inspection, pinned holder emphasis, rescue overlays, wallet highlighting, and the age-bucket outline without a continuous redraw loop.
- `src/styles.css` owns the responsive shell, header and floating controls, inspection cards, fixed Atmosphere / Space 4 background treatment, and the Moon surface ending.
- `public/data/stasis.json` is the generated deployment dataset. The deployed visualization does not query Ethereum at runtime.

The renderer uses a DPR cap of 2, deterministic positional disorder that fades to zero by 8+ years, and no sprite rotation or continuous animation. Chunks are allocated near the viewport and released when sufficiently far away to keep the long field practical on desktop and mobile.

## License

The **Stasis source code** is licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)**. See [`LICENSE`](LICENSE).

Generated data, MoonCat-derived material, copied upstream assets, and other third-party material included or referenced by the project are not relicensed by that statement; their original provenance and applicable rights continue to apply.
