import "./styles.css";

type BandKey = "4-5y" | "5-6y" | "6-7y" | "7-8y" | "8-9y" | "9y-plus";
type OwnershipSurface = "Original" | "Acclimated" | "WMCR" | "JumpPort";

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
  name?: string;
  currentSurface: OwnershipSurface;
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
  holders: Array<{ id: number; address: string }>;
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
  holderRunIndex: number;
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

interface FieldLayout {
  cats: LayoutCat[];
  rows: LayoutRow[];
  chunks: LayoutChunk[];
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

interface InspectionElements {
  outline: HTMLCanvasElement;
  annotation: HTMLDivElement;
}

interface StageGeometry {
  bounds: DOMRect;
  scaleX: number;
  scaleY: number;
}

interface CoordinateRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface OverlayState {
  textOverlay: boolean;
  groupHighlight: boolean;
  rescueId: boolean;
}

interface DisplaySettings {
  walletHighlight: boolean;
  outlineAgeBuckets: boolean;
  rescueYear: boolean;
  rescueId: boolean;
}

interface ChunkRenderOptions extends OverlayState {
  pinnedHolder: number | null;
}

interface ContinuousRenderer {
  destroy: () => void;
  redraw: () => void;
  setAgeBucketOutline: (visible: boolean) => void;
}

const ATLAS_URL = "/img/allcats.png";
const DATA_URL = "/data/stasis.json";
const YEAR_SECONDS = 365.2425 * 24 * 60 * 60;
const MIN_AGE_YEARS = 4;
const CHAOS_END_AGE_YEARS = 8;
const TARGET_CHUNK_HEIGHT = 1_200;
const CHUNK_ROOT_MARGIN = "1400px 0px";
const NON_GROUP_ALPHA = 0.4;
const GROUP_BACKDROP_LIGHT = "rgb(159 219 223 / 34%)";
const GROUP_BACKDROP_DARK = "rgb(0 4 9 / 58%)";
const SCROLL_ANCHOR_Y_FRACTION = 0.75;
const AGE_BUCKET_KEYS: BandKey[] = ["4-5y", "5-6y", "6-7y", "7-8y", "8-9y", "9y-plus"];
const SVG_NS = "http://www.w3.org/2000/svg";
const DISPLAY_SETTINGS_KEY = "stasis.display-settings.v1";
const field = document.querySelector<HTMLDivElement>("#band-field")!;
const methodology = document.querySelector<HTMLParagraphElement>("#methodology")!;
const topbar = document.querySelector<HTMLElement>(".topbar")!;
const menuButton = document.querySelector<HTMLButtonElement>("#menu-toggle")!;
const sectionBubble = document.querySelector<HTMLDivElement>("#section-bubble")!;

if (!field || !methodology || !topbar || !menuButton || !sectionBubble) throw new Error("Stasis shell is missing its field elements.");

const numberFormat = new Intl.NumberFormat("en-US");
const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" });

function formatSnapshot(snapshot: Snapshot) {
  return dateFormat.format(new Date(snapshot.timestampIso));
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

function formatAge(age: number) {
  return `${age.toFixed(2).replace(/\.?(0+)$/, "")} years`;
}

function classificationTags(cat: StasisCat) {
  const tags: string[] = [];
  if (cat.genesis) tags.push("Genesis");
  if (cat.isDay1) tags.push("Day 1");
  if (cat.isDay2) tags.push("Day 2");
  if (!cat.isDay1 && !cat.isDay2 && cat.isWeek1) tags.push("Week 1");
  tags.push(`Rescued ${cat.rescueYear}`);
  tags.push(cat.currentSurface);
  return tags;
}

function buildHolderCounts(cats: StasisCat[]) {
  const counts = new Map<number, number>();
  for (const cat of cats) counts.set(cat.holder, (counts.get(cat.holder) ?? 0) + 1);
  return counts;
}

function bandLabel(cat: StasisCat) {
  const lowerYears: Record<BandKey, number> = {
    "4-5y": 4,
    "5-6y": 5,
    "6-7y": 6,
    "7-8y": 7,
    "8-9y": 8,
    "9y-plus": 9
  };
  return `${lowerYears[cat.band]}+ years`;
}

function classificationOverlayLabel(cat: StasisCat) {
  if (cat.isDay1) return "D1";
  if (cat.isDay2) return "D2";
  if (cat.isWeek1) return "W1";
  return String(cat.rescueYear).slice(-2);
}

function readDisplaySettings(buttons: {
  walletHighlight: HTMLButtonElement;
  outlineAgeBuckets: HTMLButtonElement;
  rescueYear: HTMLButtonElement;
  rescueId: HTMLButtonElement;
}): DisplaySettings {
  const defaults: DisplaySettings = {
    walletHighlight: buttons.walletHighlight.getAttribute("aria-pressed") === "true",
    outlineAgeBuckets: buttons.outlineAgeBuckets.getAttribute("aria-pressed") === "true",
    rescueYear: buttons.rescueYear.getAttribute("aria-pressed") === "true",
    rescueId: buttons.rescueId.getAttribute("aria-pressed") === "true"
  };

  try {
    const raw = window.localStorage.getItem(DISPLAY_SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return defaults;
    const stored = parsed as Record<string, unknown>;
    return {
      walletHighlight: typeof stored.walletHighlight === "boolean" ? stored.walletHighlight : defaults.walletHighlight,
      outlineAgeBuckets: typeof stored.outlineAgeBuckets === "boolean" ? stored.outlineAgeBuckets : defaults.outlineAgeBuckets,
      rescueYear: typeof stored.rescueYear === "boolean" ? stored.rescueYear : defaults.rescueYear,
      rescueId: typeof stored.rescueId === "boolean" ? stored.rescueId : defaults.rescueId
    };
  } catch {
    return defaults;
  }
}

function writeDisplaySettings(settings: DisplaySettings) {
  try {
    window.localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage may be unavailable in privacy-restricted browser contexts.
  }
}

function applyDisplaySettings(
  settings: DisplaySettings,
  buttons: {
    walletHighlight: HTMLButtonElement;
    outlineAgeBuckets: HTMLButtonElement;
    rescueYear: HTMLButtonElement;
    rescueId: HTMLButtonElement;
  }
) {
  buttons.walletHighlight.setAttribute("aria-pressed", String(settings.walletHighlight));
  buttons.outlineAgeBuckets.setAttribute("aria-pressed", String(settings.outlineAgeBuckets));
  buttons.rescueYear.setAttribute("aria-pressed", String(settings.rescueYear));
  buttons.rescueId.setAttribute("aria-pressed", String(settings.rescueId));
}

function stageGeometry(stage: HTMLDivElement, layout: FieldLayout): StageGeometry {
  const bounds = stage.getBoundingClientRect();
  return {
    bounds,
    scaleX: Math.max(1, bounds.width) / Math.max(1, layout.width),
    scaleY: Math.max(1, bounds.height) / Math.max(1, layout.height)
  };
}

function layoutToStagePoint(geometry: StageGeometry, x: number, y: number) {
  return { x: x * geometry.scaleX, y: y * geometry.scaleY };
}

function stageCatRect(layout: FieldLayout, geometry: StageGeometry, positioned: LayoutCat): CoordinateRect {
  const position = layoutToStagePoint(geometry, positioned.x, positioned.y);
  return {
    left: position.x,
    top: position.y,
    width: layout.tileWidth * geometry.scaleX,
    height: layout.tileHeight * geometry.scaleY
  };
}

function overlapArea(first: CoordinateRect, second: CoordinateRect) {
  const width = Math.max(0, Math.min(first.left + first.width, second.left + second.width) - Math.max(first.left, second.left));
  const height = Math.max(0, Math.min(first.top + first.height, second.top + second.height) - Math.max(first.top, second.top));
  return width * height;
}

function choosePinnedAnnotationPlacement(
  layout: FieldLayout,
  geometry: StageGeometry,
  activeCat: LayoutCat,
  annotationWidth: number,
  annotationHeight: number
) {
  const margin = 8;
  const selectedRect = stageCatRect(layout, geometry, activeCat);
  const stageWidth = geometry.bounds.width;
  const stageHeight = geometry.bounds.height;
  const viewportRect: CoordinateRect = {
    left: 0,
    top: Math.max(0, -geometry.bounds.top),
    width: stageWidth,
    height: Math.max(0, Math.min(stageHeight, -geometry.bounds.top + window.innerHeight) - Math.max(0, -geometry.bounds.top))
  };
  const groupRects = layout.cats
    .filter((positioned) => positioned.cat.holder === activeCat.cat.holder)
    .filter((positioned) => positioned === activeCat || overlapArea(stageCatRect(layout, geometry, positioned), viewportRect) > 0)
    .map((positioned) => stageCatRect(layout, geometry, positioned));
  const maxLeft = Math.max(margin, stageWidth - annotationWidth - margin);
  const maxTop = Math.max(margin, stageHeight - annotationHeight - margin);
  const viewportMinTop = Math.max(margin, -geometry.bounds.top + margin);
  const viewportMaxTop = Math.min(maxTop, -geometry.bounds.top + window.innerHeight - annotationHeight - margin);
  const safeMinTop = Math.min(viewportMinTop, maxTop);
  const safeMaxTop = Math.max(safeMinTop, viewportMaxTop);
  const centeredLeft = selectedRect.left + (selectedRect.width - annotationWidth) / 2;
  const centeredTop = selectedRect.top + (selectedRect.height - annotationHeight) / 2;
  const gap = 8;
  const rawCandidates = [
    { left: selectedRect.left + selectedRect.width + gap, top: centeredTop },
    { left: selectedRect.left - annotationWidth - gap, top: centeredTop },
    { left: centeredLeft, top: selectedRect.top - annotationHeight - gap },
    { left: centeredLeft, top: selectedRect.top + selectedRect.height + gap },
    { left: selectedRect.left + selectedRect.width + gap, top: selectedRect.top - annotationHeight - gap },
    { left: selectedRect.left + selectedRect.width + gap, top: selectedRect.top + selectedRect.height + gap },
    { left: selectedRect.left - annotationWidth - gap, top: selectedRect.top - annotationHeight - gap },
    { left: selectedRect.left - annotationWidth - gap, top: selectedRect.top + selectedRect.height + gap }
  ];
  const candidates = rawCandidates.map((candidate) => {
    const left = clamp(candidate.left, margin, maxLeft);
    const top = clamp(candidate.top, safeMinTop, safeMaxTop);
    const rect = { left, top, width: annotationWidth, height: annotationHeight };
    const totalOverlap = groupRects.reduce((sum, groupRect) => sum + overlapArea(rect, groupRect), 0);
    const overlappedCats = groupRects.filter((groupRect) => overlapArea(rect, groupRect) > 0).length;
    const distance = Math.hypot(
      left + annotationWidth / 2 - (selectedRect.left + selectedRect.width / 2),
      top + annotationHeight / 2 - (selectedRect.top + selectedRect.height / 2)
    );
    return { left, top, totalOverlap, overlappedCats, distance };
  });
  return candidates.sort((first, second) =>
    first.totalOverlap - second.totalOverlap || first.overlappedCats - second.overlappedCats || first.distance - second.distance
  )[0];
}

function hitTest(layout: FieldLayout, x: number, y: number) {
  let low = 0;
  let high = layout.rows.length - 1;
  let rowIndex = 0;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (layout.rows[middle].top <= y) {
      rowIndex = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  for (let candidateRow = Math.max(0, rowIndex - 1); candidateRow <= Math.min(layout.rows.length - 1, rowIndex + 1); candidateRow += 1) {
    const row = layout.rows[candidateRow];
    for (let catIndex = row.catStart; catIndex < row.catEnd; catIndex += 1) {
      const positioned = layout.cats[catIndex];
      if (x >= positioned.x && x <= positioned.x + layout.tileWidth && y >= positioned.y && y <= positioned.y + layout.tileHeight) {
        return positioned;
      }
    }
  }
  return null;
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
  let holderRunIndex = -1;
  let previousHolder: number | null = null;

  while (catIndex < orderedCats.length) {
    const rowProfile = settlingForAge(ageYears(orderedCats[catIndex], snapshotTimestamp), oldestAge);
    const columns = Math.max(1, Math.floor((availableWidth + rowProfile.gapX) / (tileWidth + rowProfile.gapX)));
    const rowCount = Math.min(columns, orderedCats.length - catIndex);
    const completeRow = rowCount === columns;
    const justifiedGap = rowCount > 1 ? (availableWidth - rowCount * tileWidth) / (rowCount - 1) : rowProfile.gapX;
    const rowGap = completeRow ? Math.max(rowProfile.gapX, justifiedGap) : rowProfile.gapX;
    const naturalRowWidth = rowCount * tileWidth + Math.max(0, rowCount - 1) * rowGap;
    const rowOffset = completeRow ? 0 : Math.max(0, (availableWidth - naturalRowWidth) / 2);
    const rowGapY = rowProfile.gapY;

    rows.push({ top: rowTop, catStart: layoutCats.length, catEnd: layoutCats.length + rowCount, height: tileHeight });
    for (let column = 0; column < rowCount; column += 1) {
      const cat = orderedCats[catIndex + column];
      if (cat.holder !== previousHolder) {
        holderRunIndex += 1;
        previousHolder = cat.holder;
      }
      const profile = settlingForAge(ageYears(cat, snapshotTimestamp), oldestAge);
      const isRowEdge = column === 0 || column === rowCount - 1;
      const horizontalJitter = isRowEdge && completeRow ? 0 : (stableFraction(cat.rescueOrder, 1) - 0.5) * Math.min(profile.jitterX, rowGap * 0.48);
      const verticalJitter = (stableFraction(cat.rescueOrder, 2) - 0.5) * Math.min(profile.jitterY, rowGapY * 0.48);
      layoutCats.push({
        cat,
        x: padding + rowOffset + column * (tileWidth + rowGap) + horizontalJitter,
        y: rowTop + verticalJitter,
        row: rowIndex,
        holderRunIndex
      });
    }

    catIndex += rowCount;
    rowIndex += 1;
    rowTop += tileHeight + rowGapY;
  }

  const height = rows.length === 0 ? padding * 2 : rows[rows.length - 1].top + tileHeight + padding;

  return {
    cats: layoutCats,
    rows,
    chunks: buildChunks(rows, height),
    width,
    height,
    tileWidth,
    tileHeight,
    dpr: Math.min(window.devicePixelRatio || 1, 2)
  };
}

function ageBucketPath(layout: FieldLayout, band: BandKey) {
  const outlinePadding = 4;
  const fieldPadding = layout.width < 600 ? 4 : 12;
  const spans: Array<{ left: number; right: number; top: number; bottom: number }> = [];
  for (let rowIndex = 0; rowIndex < layout.rows.length; rowIndex += 1) {
    const row = layout.rows[rowIndex];
    let firstBandCat = -1;
    let lastBandCat = -1;
    for (let catIndex = row.catStart; catIndex < row.catEnd; catIndex += 1) {
      if (layout.cats[catIndex].cat.band !== band) continue;
      if (firstBandCat < 0) firstBandCat = catIndex;
      lastBandCat = catIndex;
    }
    if (firstBandCat < 0 || lastBandCat < 0) continue;

    const previousRow = layout.rows[rowIndex - 1];
    const nextRow = layout.rows[rowIndex + 1];
    const top = previousRow
      ? (previousRow.top + layout.tileHeight + row.top) / 2
      : Math.max(0, row.top - outlinePadding);
    const bottom = nextRow
      ? (row.top + layout.tileHeight + nextRow.top) / 2
      : Math.min(layout.height, row.top + layout.tileHeight + outlinePadding);
    const firstPositioned = layout.cats[firstBandCat];
    const lastPositioned = layout.cats[lastBandCat];
    const left = firstBandCat === row.catStart
      ? fieldPadding
      : (layout.cats[firstBandCat - 1].x + layout.tileWidth + firstPositioned.x) / 2;
    const right = lastBandCat === row.catEnd - 1
      ? layout.width - fieldPadding
      : (lastPositioned.x + layout.tileWidth + layout.cats[lastBandCat + 1].x) / 2;
    spans.push({
      left: Math.max(0, left),
      right: Math.min(layout.width, right),
      top,
      bottom
    });
  }
  if (spans.length === 0) return "";

  const point = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;
  const first = spans[0];
  const last = spans[spans.length - 1];
  const commands = [`M ${point(first.left, first.top)}`, `L ${point(first.right, first.top)}`, `L ${point(first.right, first.bottom)}`];
  for (let spanIndex = 1; spanIndex < spans.length; spanIndex += 1) {
    const previous = spans[spanIndex - 1];
    const span = spans[spanIndex];
    commands.push(`L ${point(previous.right, span.top)}`, `L ${point(span.right, span.top)}`, `L ${point(span.right, span.bottom)}`);
  }
  commands.push(`L ${point(last.left, last.bottom)}`, `L ${point(last.left, last.top)}`);
  for (let spanIndex = spans.length - 2; spanIndex >= 0; spanIndex -= 1) {
    const previous = spans[spanIndex];
    const span = spans[spanIndex + 1];
    commands.push(`L ${point(span.left, previous.bottom)}`, `L ${point(previous.left, previous.bottom)}`, `L ${point(previous.left, previous.top)}`);
  }
  commands.push("Z");
  return commands.join(" ");
}

function createAgeBucketOverlay(layout: FieldLayout) {
  const overlay = document.createElementNS(SVG_NS, "svg");
  overlay.classList.add("age-bucket-overlay");
  overlay.setAttribute("aria-hidden", "true");
  overlay.setAttribute("viewBox", `0 0 ${layout.width} ${layout.height}`);
  overlay.setAttribute("preserveAspectRatio", "none");
  overlay.setAttribute("hidden", "");
  for (const band of AGE_BUCKET_KEYS) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", ageBucketPath(layout, band));
    overlay.append(path);
  }
  return overlay;
}

function createAtmospherePanelSet(imageIndices: number[], setClass: string, panelClassPrefix: string) {
  const panelSet = document.createElement("div");
  panelSet.className = `atmosphere-panel-set ${setClass}`;
  for (const imageIndex of imageIndices) {
    const panel = document.createElement("div");
    panel.className = `atmosphere-panel ${panelClassPrefix}-${imageIndex}`;
    panel.style.backgroundImage = `url("/img/${imageIndex}.jpg")`;
    panelSet.append(panel);
  }
  return panelSet;
}

function createAtmosphereBackground() {
  const background = document.createElement("div");
  background.className = "atmosphere-background";
  background.setAttribute("aria-hidden", "true");
  background.append(
    createAtmospherePanelSet([1, 2, 3, 4, 5], "atmosphere-panel-set-original", "atmosphere-panel"),
    createAtmospherePanelSet([0, 1, 2, 3, 4, 5], "atmosphere-panel-set-expanded", "atmosphere-panel-expanded"),
    createAtmospherePanelSet([0, 1, 2, 3, 4, 5], "atmosphere-panel-set-three", "atmosphere-panel-three"),
    createAtmospherePanelSet([0, 1, 2, 3, 4], "atmosphere-panel-set-four", "atmosphere-panel-four")
  );
  return background;
}

function renderChunk(
  view: ChunkView,
  layout: FieldLayout,
  image: HTMLImageElement,
  atlas: StasisData["atlas"],
  options: ChunkRenderOptions
) {
  const canvas = view.canvas ?? document.createElement("canvas");
  if (!view.canvas) {
    canvas.className = "chunk-canvas";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.height = `${view.chunk.height}px`;
    canvas.width = Math.ceil(layout.width * layout.dpr);
    canvas.height = Math.ceil(view.chunk.height * layout.dpr);
  }
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D context is unavailable.");
  context.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, layout.width, view.chunk.height);
  const snapToCanvasPixel = (value: number) => Math.round(value * layout.dpr) / layout.dpr;

  for (let rowIndex = view.chunk.rowStart; rowIndex < view.chunk.rowEnd; rowIndex += 1) {
    const row = layout.rows[rowIndex];
    for (let catIndex = row.catStart; catIndex < row.catEnd; catIndex += 1) {
      const positioned = layout.cats[catIndex];
      const atlasColumn = positioned.cat.rescueOrder % atlas.columns;
      const atlasRow = Math.floor(positioned.cat.rescueOrder / atlas.columns);
      const sourceX = atlasColumn * atlas.tileWidth;
      const sourceY = atlasRow * atlas.tileHeight;
      const drawX = snapToCanvasPixel(positioned.x);
      const drawY = snapToCanvasPixel(positioned.y - view.chunk.top);
      const drawWidth = snapToCanvasPixel(layout.tileWidth);
      const drawHeight = snapToCanvasPixel(layout.tileHeight);
      context.save();
      const dimmed = options.pinnedHolder !== null && positioned.cat.holder !== options.pinnedHolder;
      context.globalAlpha = dimmed ? NON_GROUP_ALPHA : 1;
      if (options.groupHighlight) {
        context.fillStyle = positioned.holderRunIndex % 2 === 0
          ? GROUP_BACKDROP_LIGHT
          : GROUP_BACKDROP_DARK;
        context.fillRect(drawX - 2, drawY - 2, drawWidth + 4, drawHeight + 4);
      }
      context.drawImage(image, sourceX, sourceY, atlas.tileWidth, atlas.tileHeight, drawX, drawY, drawWidth, drawHeight);
      if (options.textOverlay) {
        const label = classificationOverlayLabel(positioned.cat);
        context.font = `600 ${Math.max(5, Math.min(7, layout.tileWidth / 5))}px ui-monospace, SFMono-Regular, monospace`;
        context.textAlign = "left";
        context.textBaseline = "top";
        context.fillStyle = "rgb(0 4 9 / 72%)";
        context.fillText(label, drawX + 2, drawY);
        context.fillStyle = "rgb(211 231 235 / 86%)";
        context.fillText(label, drawX + 1, drawY - 1);
      }
      if (options.rescueId) {
        const label = String(positioned.cat.rescueOrder);
        context.font = `600 ${Math.max(5, Math.min(7, layout.tileWidth / 5.2))}px ui-monospace, SFMono-Regular, monospace`;
        context.textAlign = "right";
        context.textBaseline = "bottom";
        context.fillStyle = "rgb(0 4 9 / 72%)";
        context.fillText(label, drawX + drawWidth, drawY + drawHeight + 6);
        context.fillStyle = "rgb(186 214 221 / 78%)";
        context.fillText(label, drawX + drawWidth - 1, drawY + drawHeight + 5);
      }
      context.restore();
    }
  }

  if (!view.canvas) {
    view.canvas = canvas;
    view.element.append(canvas);
  }
}

function createInspectionElements(): InspectionElements {
  const outline = document.createElement("canvas");
  outline.className = "inspection-outline";
  outline.setAttribute("aria-hidden", "true");
  outline.hidden = true;

  const annotation = document.createElement("div");
  annotation.className = "inspection-annotation";
  annotation.setAttribute("role", "status");
  annotation.setAttribute("aria-live", "polite");
  annotation.hidden = true;
  return { outline, annotation };
}

function createEtherscanLink(address: string) {
  const link = document.createElement("a");
  link.className = "inspection-wallet-link";
  link.href = `https://etherscan.io/address/${address}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = "View holder wallet on Etherscan";
  link.setAttribute("aria-label", "View holder wallet on Etherscan");
  link.addEventListener("pointerdown", (event) => event.stopPropagation());
  link.addEventListener("pointerup", (event) => event.stopPropagation());
  link.addEventListener("click", (event) => event.stopPropagation());

  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M14 3h7v7h-2V6.414l-9.293 9.293-1.414-1.414L17.586 5H14V3Zm5 14h2v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h2v2H5v14h14v-2Z");
  icon.append(path);
  link.append(icon);
  return link;
}

function renderPixelOutline(
  outline: HTMLCanvasElement,
  sourceCanvas: HTMLCanvasElement,
  image: HTMLImageElement,
  atlas: StasisData["atlas"],
  layout: FieldLayout,
  geometry: StageGeometry,
  positioned: LayoutCat
) {
  const cat = positioned.cat;
  const sourceWidth = atlas.tileWidth + 2;
  const sourceHeight = atlas.tileHeight + 2;
  const sourceContext = sourceCanvas.getContext("2d");
  const outlineContext = outline.getContext("2d");
  if (!sourceContext || !outlineContext) throw new Error("Canvas 2D context is unavailable.");

  const atlasColumn = cat.rescueOrder % atlas.columns;
  const atlasRow = Math.floor(cat.rescueOrder / atlas.columns);
  sourceCanvas.width = sourceWidth;
  sourceCanvas.height = sourceHeight;
  sourceContext.setTransform(1, 0, 0, 1, 0, 0);
  sourceContext.imageSmoothingEnabled = false;
  sourceContext.clearRect(0, 0, sourceWidth, sourceHeight);
  sourceContext.drawImage(
    image,
    atlasColumn * atlas.tileWidth,
    atlasRow * atlas.tileHeight,
    atlas.tileWidth,
    atlas.tileHeight,
    1,
    1,
    atlas.tileWidth,
    atlas.tileHeight
  );

  const sourceData = sourceContext.getImageData(0, 0, sourceWidth, sourceHeight);
  const outlineData = sourceContext.createImageData(sourceWidth, sourceHeight);
  const outlineColor = [194, 226, 232, 208];
  for (let y = 1; y < sourceHeight - 1; y += 1) {
    for (let x = 1; x < sourceWidth - 1; x += 1) {
      const sourceAlpha = sourceData.data[(y * sourceWidth + x) * 4 + 3];
      if (sourceAlpha === 0) continue;
      for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
        for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
          if (offsetX === 0 && offsetY === 0) continue;
          const targetX = x + offsetX;
          const targetY = y + offsetY;
          const targetIndex = (targetY * sourceWidth + targetX) * 4;
          if (sourceData.data[targetIndex + 3] !== 0) continue;
          outlineData.data[targetIndex] = outlineColor[0];
          outlineData.data[targetIndex + 1] = outlineColor[1];
          outlineData.data[targetIndex + 2] = outlineColor[2];
          outlineData.data[targetIndex + 3] = outlineColor[3];
        }
      }
    }
  }
  sourceContext.clearRect(0, 0, sourceWidth, sourceHeight);
  sourceContext.putImageData(outlineData, 0, 0);

  const marginX = (layout.tileWidth / atlas.tileWidth) * geometry.scaleX;
  const marginY = (layout.tileHeight / atlas.tileHeight) * geometry.scaleY;
  const displayWidth = layout.tileWidth * geometry.scaleX + marginX * 2;
  const displayHeight = layout.tileHeight * geometry.scaleY + marginY * 2;
  outline.width = Math.ceil(displayWidth * layout.dpr);
  outline.height = Math.ceil(displayHeight * layout.dpr);
  outline.style.width = `${displayWidth}px`;
  outline.style.height = `${displayHeight}px`;
  outlineContext.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);
  outlineContext.imageSmoothingEnabled = false;
  outlineContext.clearRect(0, 0, displayWidth, displayHeight);
  outlineContext.drawImage(sourceCanvas, 0, 0, sourceWidth, sourceHeight, 0, 0, displayWidth, displayHeight);
  const position = layoutToStagePoint(geometry, positioned.x, positioned.y);
  outline.style.left = `${position.x - marginX}px`;
  outline.style.top = `${position.y - marginY}px`;
}

function createContinuousRenderer(
  container: HTMLDivElement,
  data: StasisData,
  image: HTMLImageElement,
  overlayState: OverlayState,
  bubble: HTMLDivElement
): ContinuousRenderer {
  const width = Math.max(1, container.clientWidth);
  const layout = buildLayout(data, width);
  const snapshotTimestamp = Date.parse(data.snapshot.timestampIso) / 1000;
  const holderCounts = buildHolderCounts(data.cats);
  const holdersById = new Map(data.holders.map((holder) => [holder.id, holder]));
  const stage = document.createElement("div");
  stage.className = "continuous-stage";
  stage.style.height = `${layout.height}px`;

  const atmosphereBackground = createAtmosphereBackground();
  const chunkLayer = document.createElement("div");
  chunkLayer.className = "field-chunks";
  const ageBucketOverlay = createAgeBucketOverlay(layout);
  const inspection = createInspectionElements();
  const outlineSourceCanvas = document.createElement("canvas");
  stage.tabIndex = 0;
  stage.setAttribute("role", "group");
  stage.setAttribute("aria-label", "MoonCat dormancy field. Select a MoonCat to inspect it.");
  stage.setAttribute("aria-describedby", "inspection-annotation");
  inspection.annotation.id = "inspection-annotation";

  const views: ChunkView[] = layout.chunks.map((chunk) => {
    const element = document.createElement("div");
    element.className = "field-chunk";
    element.style.top = `${chunk.top}px`;
    element.style.height = `${chunk.height}px`;
    const view = { element, chunk, canvas: null };
    chunkLayer.append(element);
    return view;
  });

  stage.append(atmosphereBackground, chunkLayer, ageBucketOverlay, inspection.outline, inspection.annotation);
  container.replaceChildren(stage);

  let hoveredCat: LayoutCat | null = null;
  let pinnedCat: LayoutCat | null = null;
  let activeCat: LayoutCat | null = null;
  let pendingPointer: { id: number; x: number; y: number; moved: boolean } | null = null;

  const currentPinnedHolder = () => pinnedCat?.cat.holder ?? null;
  const currentRenderOptions = (): ChunkRenderOptions => ({ ...overlayState, pinnedHolder: currentPinnedHolder() });

  const redrawAllocatedChunks = () => {
    for (const view of views) {
      if (view.canvas) renderChunk(view, layout, image, data.atlas, currentRenderOptions());
    }
  };

  const setPinnedCat = (nextCat: LayoutCat | null) => {
    if (nextCat === pinnedCat) return false;
    pinnedCat = nextCat;
    redrawAllocatedChunks();
    return true;
  };

  const pointForEvent = (event: PointerEvent) => {
    const geometry = stageGeometry(stage, layout);
    return {
      x: (event.clientX - geometry.bounds.left) / geometry.scaleX,
      y: (event.clientY - geometry.bounds.top) / geometry.scaleY
    };
  };

  const renderInspection = (force = false) => {
    const nextCat = pinnedCat ?? hoveredCat;
    if (!force && nextCat === activeCat) return;
    activeCat = nextCat;
    if (!activeCat) {
      inspection.outline.hidden = true;
      inspection.annotation.hidden = true;
      inspection.annotation.replaceChildren();
      return;
    }

    const age = ageYears(activeCat.cat, snapshotTimestamp);
    const tags = classificationTags(activeCat.cat);
    const title = document.createElement("strong");
    title.className = "inspection-title";
    title.textContent = `${activeCat.cat.rescueOrder}${activeCat.cat.name ? ` · ${activeCat.cat.name}` : ""}`;
    const ageLine = document.createElement("span");
    ageLine.textContent = `${formatAge(age)} dormant`;
    const outgoingLine = document.createElement("span");
    outgoingLine.textContent = `Last outgoing ${dateFormat.format(new Date(activeCat.cat.lastOutgoingTimestamp * 1000))}`;
    const tagsLine = document.createElement("span");
    tagsLine.className = "inspection-tags";
    tagsLine.textContent = tags.join(" · ");
    const annotationLines: HTMLElement[] = [title, ageLine, outgoingLine];
    if (pinnedCat) {
      const groupLine = document.createElement("span");
      const groupCount = holderCounts.get(activeCat.cat.holder) ?? 1;
      groupLine.textContent = `Wallet · ${groupCount} ${groupCount === 1 ? "cat" : "cats"}`;
      annotationLines.push(groupLine);
    }
    annotationLines.push(tagsLine);
    inspection.annotation.replaceChildren(...annotationLines);
    if (pinnedCat) {
      const holder = holdersById.get(activeCat.cat.holder);
      if (holder) inspection.annotation.append(createEtherscanLink(holder.address));
    }
    inspection.annotation.hidden = false;

    const geometry = stageGeometry(stage, layout);
    inspection.outline.hidden = false;
    renderPixelOutline(inspection.outline, outlineSourceCanvas, image, data.atlas, layout, geometry, activeCat);

    const margin = 8;
    const catRect = stageCatRect(layout, geometry, activeCat);
    const stageWidth = geometry.bounds.width;
    const stageHeight = geometry.bounds.height;
    const annotationWidth = Math.min(240, stageWidth - margin * 2);
    inspection.annotation.style.width = `${annotationWidth}px`;
    let left: number;
    let top: number;
    if (pinnedCat) {
      const placement = choosePinnedAnnotationPlacement(layout, geometry, activeCat, annotationWidth, inspection.annotation.offsetHeight);
      left = placement.left;
      top = placement.top;
    } else {
      const viewportTop = -geometry.bounds.top + margin;
      const viewportBottom = -geometry.bounds.top + window.innerHeight - inspection.annotation.offsetHeight - margin;
      const aboveTop = catRect.top - inspection.annotation.offsetHeight - margin;
      const belowTop = catRect.top + catRect.height + margin;
      top = aboveTop >= viewportTop ? aboveTop : belowTop;
      if (top > viewportBottom) top = aboveTop;
      top = clamp(top, margin, Math.max(margin, stageHeight - inspection.annotation.offsetHeight - margin));

      const rightTop = catRect.left + catRect.width + margin;
      const leftTop = catRect.left - annotationWidth - margin;
      const maxLeft = Math.max(margin, stageWidth - annotationWidth - margin);
      left = rightTop + annotationWidth <= stageWidth - margin
        ? rightTop
        : clamp(leftTop, margin, maxLeft);
    }
    inspection.annotation.style.left = `${left}px`;
    inspection.annotation.style.top = `${top}px`;
  };

  let scrollAnchorCat: LayoutCat | null = null;
  let scrolling = false;
  let scrollStopTimer: number | null = null;
  let lastPointerWasTouch = false;

  const updateBubbleVisibility = () => {
    const topbarBounds = topbar.getBoundingClientRect();
    const bubbleBounds = bubble.getBoundingClientRect();
    const bubbleVisible = topbarBounds.bottom <= bubbleBounds.top;
    bubble.classList.toggle("is-visible", bubbleVisible);
    menuButton.classList.toggle("has-field-backing", bubbleVisible);
  };

  const updateScrollAnchor = () => {
    if (layout.cats.length === 0) {
      scrollAnchorCat = null;
      return;
    }
    const geometry = stageGeometry(stage, layout);
    const viewportCenterX = window.innerWidth / 2;
    const viewportAnchorY = window.innerHeight * SCROLL_ANCHOR_Y_FRACTION;
    let nearestCat = layout.cats[0];
    let nearestDistanceSquared = Number.POSITIVE_INFINITY;
    for (const candidate of layout.cats) {
      const catCenterX = geometry.bounds.left + (candidate.x + layout.tileWidth / 2) * geometry.scaleX;
      const catCenterY = geometry.bounds.top + (candidate.y + layout.tileHeight / 2) * geometry.scaleY;
      const distanceX = catCenterX - viewportCenterX;
      const distanceY = catCenterY - viewportAnchorY;
      const distanceSquared = distanceX * distanceX + distanceY * distanceY;
      if (distanceSquared < nearestDistanceSquared) {
        nearestDistanceSquared = distanceSquared;
        nearestCat = candidate;
      }
    }
    scrollAnchorCat = nearestCat;
  };

  const updateBubble = () => {
    const displayedCat = scrolling
      ? scrollAnchorCat
      : (lastPointerWasTouch && pinnedCat) || (!lastPointerWasTouch && hoveredCat) || pinnedCat || scrollAnchorCat;
    const label = displayedCat ? bandLabel(displayedCat.cat) : "4+ years";
    if (bubble.textContent !== label) bubble.textContent = label;
  };

  const updateHover = (event: PointerEvent) => {
    const point = pointForEvent(event);
    const nextCat = hitTest(layout, point.x, point.y);
    if (nextCat === hoveredCat) return;
    hoveredCat = nextCat;
    renderInspection();
    updateBubble();
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const point = pointForEvent(event);
    pendingPointer = { id: event.pointerId, x: point.x, y: point.y, moved: false };
  };

  const onPointerMove = (event: PointerEvent) => {
    if (pendingPointer?.id === event.pointerId) {
      const point = pointForEvent(event);
      if (Math.hypot(point.x - pendingPointer.x, point.y - pendingPointer.y) > 8) pendingPointer.moved = true;
    }
    if (event.pointerType !== "touch") {
      lastPointerWasTouch = false;
      updateHover(event);
    }
  };

  const onPointerUp = (event: PointerEvent) => {
    if (pendingPointer?.id !== event.pointerId) return;
    const point = pointForEvent(event);
    if (!pendingPointer.moved) {
      const nextCat = hitTest(layout, point.x, point.y);
      const nextPinnedCat = pinnedCat === nextCat ? null : nextCat;
      const pinChanged = setPinnedCat(nextPinnedCat);
      hoveredCat = nextCat;
      lastPointerWasTouch = event.pointerType === "touch";
      renderInspection(pinChanged);
      updateBubble();
    }
    pendingPointer = null;
  };

  const onPointerCancel = () => {
    pendingPointer = null;
  };

  const onPointerLeave = () => {
    if (!hoveredCat) return;
    hoveredCat = null;
    renderInspection();
    updateBubble();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    const pinChanged = setPinnedCat(null);
    hoveredCat = null;
    renderInspection(pinChanged);
    updateBubble();
  };

  const isPinnedCatOnscreen = () => {
    if (!pinnedCat) return true;
    const geometry = stageGeometry(stage, layout);
    const sprite = stageCatRect(layout, geometry, pinnedCat);
    const viewportLeft = Math.max(0, -geometry.bounds.left);
    const viewportTop = Math.max(0, -geometry.bounds.top);
    const viewportRight = Math.min(geometry.bounds.width, window.innerWidth - geometry.bounds.left);
    const viewportBottom = Math.min(geometry.bounds.height, window.innerHeight - geometry.bounds.top);
    if (viewportRight <= viewportLeft || viewportBottom <= viewportTop) return false;
    return overlapArea(sprite, {
      left: viewportLeft,
      top: viewportTop,
      width: viewportRight - viewportLeft,
      height: viewportBottom - viewportTop
    }) > 0;
  };

  const onWindowScroll = () => {
    scrolling = true;
    updateBubbleVisibility();
    updateScrollAnchor();
    if (pinnedCat && !isPinnedCatOnscreen()) {
      const pinChanged = setPinnedCat(null);
      hoveredCat = null;
      renderInspection(pinChanged);
    }
    updateBubble();
    if (scrollStopTimer !== null) window.clearTimeout(scrollStopTimer);
    scrollStopTimer = window.setTimeout(() => {
      scrolling = false;
      scrollStopTimer = null;
      updateScrollAnchor();
      updateBubble();
    }, 120);
  };

  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerup", onPointerUp);
  stage.addEventListener("pointercancel", onPointerCancel);
  stage.addEventListener("pointerleave", onPointerLeave);
  stage.addEventListener("keydown", onKeyDown);
  window.addEventListener("scroll", onWindowScroll, { passive: true });
  updateBubbleVisibility();
  updateScrollAnchor();
  updateBubble();

  const releaseChunk = (view: ChunkView) => {
    view.canvas?.remove();
    view.canvas = null;
  };
  const chunkObserver = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const view = views.find((candidate) => candidate.element === entry.target);
          if (!view) continue;
          if (entry.isIntersecting) renderChunk(view, layout, image, data.atlas, currentRenderOptions());
          else releaseChunk(view);
        }
      }, { rootMargin: CHUNK_ROOT_MARGIN })
    : null;

  if (chunkObserver) {
    for (const view of views) chunkObserver.observe(view.element);
  } else {
    for (const view of views) renderChunk(view, layout, image, data.atlas, currentRenderOptions());
  }

  return {
    destroy: () => {
      chunkObserver?.disconnect();
      if (scrollStopTimer !== null) window.clearTimeout(scrollStopTimer);
      stage.removeEventListener("pointerdown", onPointerDown);
      stage.removeEventListener("pointermove", onPointerMove);
      stage.removeEventListener("pointerup", onPointerUp);
      stage.removeEventListener("pointercancel", onPointerCancel);
      stage.removeEventListener("pointerleave", onPointerLeave);
      stage.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onWindowScroll);
      for (const view of views) releaseChunk(view);
      container.replaceChildren();
    },
    redraw: redrawAllocatedChunks,
    setAgeBucketOutline: (visible: boolean) => {
      ageBucketOverlay.toggleAttribute("hidden", !visible);
    }
  };
}

async function start() {
  const siteHeader = document.querySelector<HTMLElement>("#site-header")!;
  const menuToggle = document.querySelector<HTMLButtonElement>("#menu-toggle")!;
  const menu = document.querySelector<HTMLDivElement>("#site-menu")!;
  const walletHighlightToggle = document.querySelector<HTMLButtonElement>("#wallet-highlight-toggle")!;
  const rescueYearToggle = document.querySelector<HTMLButtonElement>("#rescue-year-toggle")!;
  const rescueIdToggle = document.querySelector<HTMLButtonElement>("#rescue-id-toggle")!;
  const outlineAgeBucketsToggle = document.querySelector<HTMLButtonElement>("#outline-age-buckets-toggle")!;
  if (!siteHeader || !menuToggle || !menu || !walletHighlightToggle || !rescueYearToggle || !rescueIdToggle || !outlineAgeBucketsToggle) {
    throw new Error("Stasis shell is missing its control elements.");
  }

  const displaySettingsButtons = {
    walletHighlight: walletHighlightToggle,
    outlineAgeBuckets: outlineAgeBucketsToggle,
    rescueYear: rescueYearToggle,
    rescueId: rescueIdToggle
  };
  const displaySettings = readDisplaySettings(displaySettingsButtons);
  applyDisplaySettings(displaySettings, displaySettingsButtons);

  const [response, image] = await Promise.all([fetch(DATA_URL), loadImage(ATLAS_URL)]);
  if (!response.ok) throw new Error(`Could not load ${DATA_URL} (${response.status}).`);
  const data = (await response.json()) as StasisData;
  if (image.naturalWidth !== data.atlas.width || image.naturalHeight !== data.atlas.height) {
    throw new Error(`Local atlas is ${image.naturalWidth}x${image.naturalHeight}; expected ${data.atlas.width}x${data.atlas.height}.`);
  }
  if (data.cats.length !== data.cohort.catCount) throw new Error("Generated Stasis data has an incomplete cat cohort.");

  methodology.textContent = `Snapshot: finalized Ethereum mainnet block ${numberFormat.format(data.snapshot.blockNumber)}, ${formatSnapshot(data.snapshot)} UTC.`;
  const overlayState: OverlayState = {
    textOverlay: rescueYearToggle.getAttribute("aria-pressed") === "true",
    groupHighlight: walletHighlightToggle.getAttribute("aria-pressed") === "true",
    rescueId: rescueIdToggle.getAttribute("aria-pressed") === "true"
  };
  let renderer: ContinuousRenderer | null = null;
  let renderedWidth = 0;
  let ageBucketOutlineVisible = outlineAgeBucketsToggle.getAttribute("aria-pressed") === "true";

  const persistDisplaySettings = () => {
    writeDisplaySettings({
      walletHighlight: overlayState.groupHighlight,
      outlineAgeBuckets: ageBucketOutlineVisible,
      rescueYear: overlayState.textOverlay,
      rescueId: overlayState.rescueId
    });
  };

  const setMenuOpen = (open: boolean) => {
    menu.hidden = !open;
    menuToggle.setAttribute("aria-expanded", String(open));
    menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  };

  menuToggle.addEventListener("click", () => setMenuOpen(menu.hidden));
  document.addEventListener("pointerdown", (event) => {
    if (!menu.hidden && !siteHeader.contains(event.target as Node)) setMenuOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      setMenuOpen(false);
      menuToggle.focus();
    }
  });

  const render = () => {
    const width = Math.max(1, Math.round(field.clientWidth));
    if (renderer && width === renderedWidth) return;
    renderer?.destroy();
    renderedWidth = width;
    renderer = createContinuousRenderer(field, data, image, overlayState, sectionBubble);
    renderer.setAgeBucketOutline(ageBucketOutlineVisible);
  };

  const toggleOverlay = (button: HTMLButtonElement, key: keyof OverlayState) => {
    const nextValue = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", String(nextValue));
    overlayState[key] = nextValue;
    renderer?.redraw();
    persistDisplaySettings();
  };

  walletHighlightToggle.addEventListener("click", () => toggleOverlay(walletHighlightToggle, "groupHighlight"));
  rescueYearToggle.addEventListener("click", () => toggleOverlay(rescueYearToggle, "textOverlay"));
  rescueIdToggle.addEventListener("click", () => toggleOverlay(rescueIdToggle, "rescueId"));
  outlineAgeBucketsToggle.addEventListener("click", () => {
    ageBucketOutlineVisible = outlineAgeBucketsToggle.getAttribute("aria-pressed") !== "true";
    outlineAgeBucketsToggle.setAttribute("aria-pressed", String(ageBucketOutlineVisible));
    renderer?.setAgeBucketOutline(ageBucketOutlineVisible);
    persistDisplaySettings();
  });

  render();
  const resizeObserver = new ResizeObserver(() => render());
  resizeObserver.observe(field);
}

start().catch((error: unknown) => {
  field.innerHTML = `<p class="load-error">${error instanceof Error ? error.message : "The field could not be loaded."}</p>`;
});
