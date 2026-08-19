import "./styles.css";

type BandKey = "4-5y" | "5-6y" | "6-7y" | "7-8y" | "8-9y" | "9y-plus";

interface Snapshot {
  blockNumber: number;
  timestampIso: string;
}

interface Band {
  key: BandKey;
  label: string;
  count: number;
  lowerYears: number;
  upperYears: number | null;
}

interface StasisCat {
  rescueOrder: number;
  catId: string;
  holder: number;
  lastOutgoingTimestamp: number;
  lastOutgoingTimestampIso: string;
  rescueYear: number;
  genesis: boolean;
  isDay1: boolean;
  isDay2: boolean;
  isWeek1: boolean;
  band: BandKey;
  holdingSinceTimestamp: number;
  holdingSinceTimestampIso: string;
}

interface StasisData {
  schemaVersion: number;
  snapshot: Snapshot;
  atlas: { width: number; height: number; columns: number; rows: number; tileWidth: number; tileHeight: number; index: string };
  cohort: { thresholdYears: number; holderCount: number; catCount: number };
  bands: Band[];
  cats: StasisCat[];
}

interface SettlingProfile {
  gapX: number;
  gapY: number;
  jitterX: number;
  jitterY: number;
}

interface LayoutCat {
  cat: StasisCat;
  x: number;
  y: number;
  row: number;
}

interface LayoutRow {
  top: number;
  catStart: number;
  catEnd: number;
  height: number;
}

interface LayoutChunk {
  top: number;
  height: number;
  rowStart: number;
  rowEnd: number;
}

interface ThresholdLayout {
  years: number;
  label: string;
  count: number;
  y: number;
}

interface FieldLayout {
  cats: LayoutCat[];
  rows: LayoutRow[];
  chunks: LayoutChunk[];
  thresholds: ThresholdLayout[];
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  dpr: number;
}

interface ChunkView {
  element: HTMLDivElement;
  chunk: LayoutChunk;
  canvas: HTMLCanvasElement | null;
}

interface ThresholdView {
  marker: HTMLDivElement;
  nearActivationZone: boolean;
}

interface ContinuousRenderer {
  destroy: () => void;
}

const ATLAS_URL = "/img/allcats.png";
const DATA_URL = "/data/stasis.json";
const YEAR_SECONDS = 365.2425 * 24 * 60 * 60;
const MIN_AGE_YEARS = 4;
const CHAOS_END_AGE_YEARS = 8;
const TARGET_CHUNK_HEIGHT = 1_200;
const CHUNK_ROOT_MARGIN = "1400px 0px";
const THRESHOLD_ROOT_MARGIN = "-42% 0px -42% 0px";
const field = document.querySelector<HTMLDivElement>("#band-field")!;
const methodology = document.querySelector<HTMLParagraphElement>("#methodology")!;

if (!field || !methodology) throw new Error("Stasis shell is missing its field elements.");

const numberFormat = new Intl.NumberFormat("en-US");

function formatSnapshot(snapshot: Snapshot) {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(snapshot.timestampIso));
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load local atlas ${url}.`));
    image.src = url;
  });
}

function stableFraction(value: number, salt: number) {
  const raw = Math.sin(value * 12.9898 + salt * 78.233) * 43758.5453;
  return raw - Math.floor(raw);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function ageYears(cat: StasisCat, snapshotTimestamp: number) {
  return Math.max(MIN_AGE_YEARS, (snapshotTimestamp - cat.lastOutgoingTimestamp) / YEAR_SECONDS);
}

function settlingForAge(age: number, oldestAge: number): SettlingProfile {
  const depth = clamp((age - MIN_AGE_YEARS) / Math.max(1, oldestAge - MIN_AGE_YEARS), 0, 1);
  const chaosDepth = clamp((age - MIN_AGE_YEARS) / (CHAOS_END_AGE_YEARS - MIN_AGE_YEARS), 0, 1);
  return {
    gapX: 8 - depth * 7,
    gapY: 15 - depth * 13,
    jitterX: 7 * (1 - chaosDepth),
    jitterY: 11 * (1 - chaosDepth)
  };
}

function calendarCutoff(snapshotTimestamp: number, years: number) {
  const snapshotDate = new Date(snapshotTimestamp * 1000);
  return Date.UTC(
    snapshotDate.getUTCFullYear() - years,
    snapshotDate.getUTCMonth(),
    snapshotDate.getUTCDate(),
    snapshotDate.getUTCHours(),
    snapshotDate.getUTCMinutes(),
    snapshotDate.getUTCSeconds()
  ) / 1000;
}

function buildChunks(rows: LayoutRow[], height: number): LayoutChunk[] {
  if (rows.length === 0) return [{ top: 0, height, rowStart: 0, rowEnd: 0 }];

  const chunks: LayoutChunk[] = [];
  let rowStart = 0;
  let chunkTop = 0;

  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const rowTop = rows[rowIndex].top;
    if (rowTop - chunkTop >= TARGET_CHUNK_HEIGHT) {
      chunks.push({ top: chunkTop, height: rowTop - chunkTop, rowStart, rowEnd: rowIndex });
      rowStart = rowIndex;
      chunkTop = rowTop;
    }
  }

  chunks.push({ top: chunkTop, height: height - chunkTop, rowStart, rowEnd: rows.length });
  return chunks;
}

function buildLayout(data: StasisData, width: number): FieldLayout {
  const padding = width < 600 ? 4 : 12;
  const spriteScale = width < 420 ? 1.5 : width < 900 ? 1.8 : 2.15;
  const tileWidth = data.atlas.tileWidth * spriteScale;
  const tileHeight = data.atlas.tileHeight * spriteScale;
  const availableWidth = Math.max(tileWidth, width - padding * 2);
  const snapshotTimestamp = Date.parse(data.snapshot.timestampIso) / 1000;
  const orderedCats = [...data.cats].sort((a, b) =>
    b.lastOutgoingTimestamp - a.lastOutgoingTimestamp || a.rescueOrder - b.rescueOrder
  );
  const oldestAge = Math.max(...orderedCats.map((cat) => ageYears(cat, snapshotTimestamp)));
  const layoutCats: LayoutCat[] = [];
  const rows: LayoutRow[] = [];
  let rowTop = padding;
  let catIndex = 0;
  let rowIndex = 0;

  while (catIndex < orderedCats.length) {
    const rowProfile = settlingForAge(ageYears(orderedCats[catIndex], snapshotTimestamp), oldestAge);
    const columns = Math.max(1, Math.floor((availableWidth + rowProfile.gapX) / (tileWidth + rowProfile.gapX)));
    const rowCount = Math.min(columns, orderedCats.length - catIndex);
    const completeRow = rowCount === columns;
    const justifiedGap = rowCount > 1 ? (availableWidth - rowCount * tileWidth) / (rowCount - 1) : rowProfile.gapX;
    const rowGap = completeRow ? Math.max(rowProfile.gapX, justifiedGap) : rowProfile.gapX;
    const rowGapY = rowProfile.gapY;

    rows.push({ top: rowTop, catStart: layoutCats.length, catEnd: layoutCats.length + rowCount, height: tileHeight });
    for (let column = 0; column < rowCount; column += 1) {
      const cat = orderedCats[catIndex + column];
      const profile = settlingForAge(ageYears(cat, snapshotTimestamp), oldestAge);
      const isRowEdge = column === 0 || column === rowCount - 1;
      const horizontalJitter = isRowEdge && completeRow ? 0 : (stableFraction(cat.rescueOrder, 1) - 0.5) * Math.min(profile.jitterX, rowGap * 0.48);
      const verticalJitter = (stableFraction(cat.rescueOrder, 2) - 0.5) * Math.min(profile.jitterY, rowGapY * 0.48);
      layoutCats.push({
        cat,
        x: padding + column * (tileWidth + rowGap) + horizontalJitter,
        y: rowTop + verticalJitter,
        row: rowIndex
      });
    }

    catIndex += rowCount;
    rowIndex += 1;
    rowTop += tileHeight + rowGapY;
  }

  const height = rows.length === 0 ? padding * 2 : rows[rows.length - 1].top + tileHeight + padding;
  const thresholds = [5, 6, 7, 8, 9].flatMap((years) => {
    const cutoff = calendarCutoff(snapshotTimestamp, years);
    const thresholdIndex = orderedCats.findIndex((cat) => cat.lastOutgoingTimestamp <= cutoff);
    if (thresholdIndex < 0) return [];
    const current = layoutCats[thresholdIndex];
    const previous = layoutCats[Math.max(0, thresholdIndex - 1)];
    return [{
      years,
      label: `${years}+`,
      count: orderedCats.length - thresholdIndex,
      y: thresholdIndex === 0 ? current.y : (previous.y + current.y) / 2
    }];
  });

  return {
    cats: layoutCats,
    rows,
    chunks: buildChunks(rows, height),
    thresholds,
    width,
    height,
    tileWidth,
    tileHeight,
    dpr: Math.min(window.devicePixelRatio || 1, 2)
  };
}

function renderChunk(view: ChunkView, layout: FieldLayout, image: HTMLImageElement, atlas: StasisData["atlas"]) {
  if (view.canvas) return;
  const canvas = document.createElement("canvas");
  canvas.className = "chunk-canvas";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.height = `${view.chunk.height}px`;
  canvas.width = Math.ceil(layout.width * layout.dpr);
  canvas.height = Math.ceil(view.chunk.height * layout.dpr);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D context is unavailable.");
  context.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, layout.width, view.chunk.height);

  for (let rowIndex = view.chunk.rowStart; rowIndex < view.chunk.rowEnd; rowIndex += 1) {
    const row = layout.rows[rowIndex];
    for (let catIndex = row.catStart; catIndex < row.catEnd; catIndex += 1) {
      const positioned = layout.cats[catIndex];
      const atlasColumn = positioned.cat.rescueOrder % atlas.columns;
      const atlasRow = Math.floor(positioned.cat.rescueOrder / atlas.columns);
      const sourceX = atlasColumn * atlas.tileWidth;
      const sourceY = atlasRow * atlas.tileHeight;
      const drawY = positioned.y - view.chunk.top;
      context.drawImage(image, sourceX, sourceY, atlas.tileWidth, atlas.tileHeight, positioned.x, drawY, layout.tileWidth, layout.tileHeight);
    }
  }

  view.canvas = canvas;
  view.element.append(canvas);
}

function createContinuousRenderer(container: HTMLDivElement, data: StasisData, image: HTMLImageElement): ContinuousRenderer {
  const width = Math.max(1, container.clientWidth);
  const layout = buildLayout(data, width);
  const stage = document.createElement("div");
  stage.className = "continuous-stage";
  stage.style.height = `${layout.height}px`;

  const chunkLayer = document.createElement("div");
  chunkLayer.className = "field-chunks";
  const thresholdLayer = document.createElement("div");
  thresholdLayer.className = "threshold-layer";
  thresholdLayer.setAttribute("aria-hidden", "true");
  const thresholdViews: ThresholdView[] = [];
  for (const threshold of layout.thresholds) {
    const marker = document.createElement("div");
    marker.className = "threshold-marker";
    marker.style.top = `${threshold.y}px`;
    marker.innerHTML = `<span class="threshold-compact">${threshold.label}</span><span class="threshold-expanded">${threshold.label} years dormant · ${numberFormat.format(threshold.count)} cats</span>`;
    thresholdLayer.append(marker);
    thresholdViews.push({ marker, nearActivationZone: false });
  }

  const views: ChunkView[] = layout.chunks.map((chunk) => {
    const element = document.createElement("div");
    element.className = "field-chunk";
    element.style.top = `${chunk.top}px`;
    element.style.height = `${chunk.height}px`;
    const view = { element, chunk, canvas: null };
    chunkLayer.append(element);
    return view;
  });

  stage.append(chunkLayer, thresholdLayer);
  container.replaceChildren(stage);

  const releaseChunk = (view: ChunkView) => {
    view.canvas?.remove();
    view.canvas = null;
  };
  const chunkObserver = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const view = views.find((candidate) => candidate.element === entry.target);
          if (!view) continue;
          if (entry.isIntersecting) renderChunk(view, layout, image, data.atlas);
          else releaseChunk(view);
        }
      }, { rootMargin: CHUNK_ROOT_MARGIN })
    : null;

  const thresholdObserver = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const view = thresholdViews.find((candidate) => candidate.marker === entry.target);
          if (view) view.nearActivationZone = entry.isIntersecting;
        }

        const activeView = thresholdViews
          .filter((view) => view.nearActivationZone)
          .sort((a, b) => {
            const viewportCenter = window.innerHeight / 2;
            const aDistance = Math.abs(a.marker.getBoundingClientRect().top - viewportCenter);
            const bDistance = Math.abs(b.marker.getBoundingClientRect().top - viewportCenter);
            return aDistance - bDistance;
          })[0];
        for (const view of thresholdViews) view.marker.classList.toggle("is-active", view === activeView);
      }, { rootMargin: THRESHOLD_ROOT_MARGIN, threshold: 0 })
    : null;

  if (chunkObserver) {
    for (const view of views) chunkObserver.observe(view.element);
  } else {
    for (const view of views) renderChunk(view, layout, image, data.atlas);
  }
  if (thresholdObserver) {
    for (const view of thresholdViews) thresholdObserver.observe(view.marker);
  }

  return {
    destroy: () => {
      chunkObserver?.disconnect();
      thresholdObserver?.disconnect();
      for (const view of views) releaseChunk(view);
      container.replaceChildren();
    }
  };
}

async function start() {
  const [response, image] = await Promise.all([fetch(DATA_URL), loadImage(ATLAS_URL)]);
  if (!response.ok) throw new Error(`Could not load ${DATA_URL} (${response.status}).`);
  const data = (await response.json()) as StasisData;
  if (image.naturalWidth !== data.atlas.width || image.naturalHeight !== data.atlas.height) {
    throw new Error(`Local atlas is ${image.naturalWidth}x${image.naturalHeight}; expected ${data.atlas.width}x${data.atlas.height}.`);
  }
  if (data.cats.length !== data.cohort.catCount) throw new Error("Generated Stasis data has an incomplete cat cohort.");

  methodology.textContent = `Snapshot: finalized Ethereum mainnet block ${numberFormat.format(data.snapshot.blockNumber)}, ${formatSnapshot(data.snapshot)} UTC. Dormancy measures the holder address's last outgoing Ethereum L1 transaction; it is not proof of lost keys.`;
  let renderer: ContinuousRenderer | null = null;
  let renderedWidth = 0;

  const render = () => {
    const width = Math.max(1, Math.round(field.clientWidth));
    if (renderer && width === renderedWidth) return;
    renderer?.destroy();
    renderedWidth = width;
    renderer = createContinuousRenderer(field, data, image);
  };

  render();
  const resizeObserver = new ResizeObserver(() => render());
  resizeObserver.observe(field);
}

start().catch((error: unknown) => {
  field.innerHTML = `<p class="load-error">${error instanceof Error ? error.message : "The field could not be loaded."}</p>`;
});
