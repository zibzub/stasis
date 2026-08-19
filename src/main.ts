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
const NON_GROUP_ALPHA = 0.4;
const field = document.querySelector<HTMLDivElement>("#band-field")!;
const methodology = document.querySelector<HTMLParagraphElement>("#methodology")!;

if (!field || !methodology) throw new Error("Stasis shell is missing its field elements.");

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
  return tags;
}

function buildHolderCounts(cats: StasisCat[]) {
  const counts = new Map<number, number>();
  for (const cat of cats) counts.set(cat.holder, (counts.get(cat.holder) ?? 0) + 1);
  return counts;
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

function renderChunk(
  view: ChunkView,
  layout: FieldLayout,
  image: HTMLImageElement,
  atlas: StasisData["atlas"],
  pinnedHolder: number | null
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

  for (let rowIndex = view.chunk.rowStart; rowIndex < view.chunk.rowEnd; rowIndex += 1) {
    const row = layout.rows[rowIndex];
    for (let catIndex = row.catStart; catIndex < row.catEnd; catIndex += 1) {
      const positioned = layout.cats[catIndex];
      const atlasColumn = positioned.cat.rescueOrder % atlas.columns;
      const atlasRow = Math.floor(positioned.cat.rescueOrder / atlas.columns);
      const sourceX = atlasColumn * atlas.tileWidth;
      const sourceY = atlasRow * atlas.tileHeight;
      const drawY = positioned.y - view.chunk.top;
      context.save();
      context.globalAlpha = pinnedHolder !== null && positioned.cat.holder !== pinnedHolder ? NON_GROUP_ALPHA : 1;
      context.drawImage(image, sourceX, sourceY, atlas.tileWidth, atlas.tileHeight, positioned.x, drawY, layout.tileWidth, layout.tileHeight);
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

function createContinuousRenderer(container: HTMLDivElement, data: StasisData, image: HTMLImageElement): ContinuousRenderer {
  const width = Math.max(1, container.clientWidth);
  const layout = buildLayout(data, width);
  const snapshotTimestamp = Date.parse(data.snapshot.timestampIso) / 1000;
  const holderCounts = buildHolderCounts(data.cats);
  const stage = document.createElement("div");
  stage.className = "continuous-stage";
  stage.style.height = `${layout.height}px`;

  const chunkLayer = document.createElement("div");
  chunkLayer.className = "field-chunks";
  const thresholdLayer = document.createElement("div");
  thresholdLayer.className = "threshold-layer";
  thresholdLayer.setAttribute("aria-hidden", "true");
  const inspection = createInspectionElements();
  const outlineSourceCanvas = document.createElement("canvas");
  stage.tabIndex = 0;
  stage.setAttribute("role", "group");
  stage.setAttribute("aria-label", "MoonCat dormancy field. Select a MoonCat to inspect it.");
  stage.setAttribute("aria-describedby", "inspection-annotation");
  inspection.annotation.id = "inspection-annotation";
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

  stage.append(chunkLayer, thresholdLayer, inspection.outline, inspection.annotation);
  container.replaceChildren(stage);

  let hoveredCat: LayoutCat | null = null;
  let pinnedCat: LayoutCat | null = null;
  let activeCat: LayoutCat | null = null;
  let pendingPointer: { id: number; x: number; y: number; moved: boolean } | null = null;

  const currentPinnedHolder = () => pinnedCat?.cat.holder ?? null;

  const redrawAllocatedChunks = () => {
    const pinnedHolder = currentPinnedHolder();
    for (const view of views) {
      if (view.canvas) renderChunk(view, layout, image, data.atlas, pinnedHolder);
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
    title.textContent = String(activeCat.cat.rescueOrder);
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

  const updateHover = (event: PointerEvent) => {
    const point = pointForEvent(event);
    const nextCat = hitTest(layout, point.x, point.y);
    if (nextCat === hoveredCat) return;
    hoveredCat = nextCat;
    renderInspection();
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
    if (event.pointerType !== "touch") updateHover(event);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (pendingPointer?.id !== event.pointerId) return;
    const point = pointForEvent(event);
    if (!pendingPointer.moved) {
      const nextCat = hitTest(layout, point.x, point.y);
      const nextPinnedCat = pinnedCat === nextCat ? null : nextCat;
      const pinChanged = setPinnedCat(nextPinnedCat);
      hoveredCat = nextCat;
      renderInspection(pinChanged);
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
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    const pinChanged = setPinnedCat(null);
    hoveredCat = null;
    renderInspection(pinChanged);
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
    if (!pinnedCat || isPinnedCatOnscreen()) return;
    const pinChanged = setPinnedCat(null);
    hoveredCat = null;
    renderInspection(pinChanged);
  };

  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerup", onPointerUp);
  stage.addEventListener("pointercancel", onPointerCancel);
  stage.addEventListener("pointerleave", onPointerLeave);
  stage.addEventListener("keydown", onKeyDown);
  window.addEventListener("scroll", onWindowScroll, { passive: true });

  const releaseChunk = (view: ChunkView) => {
    view.canvas?.remove();
    view.canvas = null;
  };
  const chunkObserver = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const view = views.find((candidate) => candidate.element === entry.target);
          if (!view) continue;
          if (entry.isIntersecting) renderChunk(view, layout, image, data.atlas, currentPinnedHolder());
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
    for (const view of views) renderChunk(view, layout, image, data.atlas, currentPinnedHolder());
  }
  if (thresholdObserver) {
    for (const view of thresholdViews) thresholdObserver.observe(view.marker);
  }

  return {
    destroy: () => {
      chunkObserver?.disconnect();
      thresholdObserver?.disconnect();
      stage.removeEventListener("pointerdown", onPointerDown);
      stage.removeEventListener("pointermove", onPointerMove);
      stage.removeEventListener("pointerup", onPointerUp);
      stage.removeEventListener("pointercancel", onPointerCancel);
      stage.removeEventListener("pointerleave", onPointerLeave);
      stage.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onWindowScroll);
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
