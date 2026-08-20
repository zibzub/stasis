import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const holderActivityRoot = path.resolve(projectRoot, "../mooncat-holder-activity");
const catMoonRoot = path.resolve(projectRoot, "../catmoon");
const holderFile = path.join(holderActivityRoot, "data/holders.json");
const tenureFile = path.join(holderActivityRoot, "data/holding-tenure.json");
const findingsFile = path.join(holderActivityRoot, "dormancy-findings.md");
const namesFile = path.join(catMoonRoot, "public/data/mooncat-names.json");
const atlasSource = path.join(catMoonRoot, "public/img/allcats.png");
const dataTarget = path.join(projectRoot, "public/data/stasis.json");
const atlasTarget = path.join(projectRoot, "public/img/allcats.png");

const EXPECTED = {
  blockNumber: 25_784_643,
  timestampIso: "2026-08-18T21:23:35.000Z",
  holderCount: 886,
  catCount: 2_578,
  bands: {
    "4-5y": 1_387,
    "5-6y": 456,
    "6-7y": 28,
    "7-8y": 74,
    "8-9y": 543,
    "9y-plus": 90
  }
};

const BAND_DEFINITIONS = [
  { key: "4-5y", label: "4–5 years dormant", lowerYears: 4, upperYears: 5 },
  { key: "5-6y", label: "5–6 years dormant", lowerYears: 5, upperYears: 6 },
  { key: "6-7y", label: "6–7 years dormant", lowerYears: 6, upperYears: 7 },
  { key: "7-8y", label: "7–8 years dormant", lowerYears: 7, upperYears: 8 },
  { key: "8-9y", label: "8–9 years dormant", lowerYears: 8, upperYears: 9 },
  { key: "9y-plus", label: "9+ years dormant", lowerYears: 9, upperYears: null }
];
const SUPPORTED_SURFACES = new Set(["Original", "Acclimated", "WMCR", "JumpPort"]);

function fail(message) {
  throw new Error(`[stasis data] ${message}`);
}

function readJson(file) {
  if (!fs.existsSync(file)) fail(`missing source file: ${file}`);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    fail(`could not parse ${file}: ${error.message}`);
  }
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertReference(reference, label) {
  assert(isObject(reference), `${label} is missing`);
  assert(reference.kind === "ethereum-finalized", `${label}.kind must be ethereum-finalized`);
  assert(reference.chainId === 1, `${label}.chainId must be 1`);
  assert(reference.chain === "ethereum-mainnet", `${label}.chain must be ethereum-mainnet`);
  assert(reference.blockNumber === EXPECTED.blockNumber, `${label}.blockNumber does not match the pinned source`);
  assert(reference.timestampIso === EXPECTED.timestampIso, `${label}.timestampIso does not match the pinned source`);
  assert(reference.timestamp === Date.parse(EXPECTED.timestampIso) / 1000, `${label}.timestamp does not match timestampIso`);
}

function calendarCutoff(snapshotTimestamp, years) {
  const date = new Date(snapshotTimestamp * 1000);
  return Date.UTC(
    date.getUTCFullYear() - years,
    date.getUTCMonth(),
    date.getUTCDate(),
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds()
  ) / 1000;
}

function bandForTimestamp(timestamp, snapshotTimestamp) {
  const cutoffs = new Map(BAND_DEFINITIONS.map((band) => [band.lowerYears, calendarCutoff(snapshotTimestamp, band.lowerYears)]));
  for (const band of BAND_DEFINITIONS) {
    const olderCutoff = cutoffs.get(band.upperYears ?? band.lowerYears);
    const lowerCutoff = cutoffs.get(band.lowerYears);
    if (band.upperYears === null) {
      if (timestamp <= lowerCutoff) return band;
    } else if (timestamp <= lowerCutoff && timestamp > olderCutoff) {
      return band;
    }
  }
  return null;
}

function validateAtlas(file) {
  assert(fs.existsSync(file), `missing CatMoon atlas: ${file}`);
  const buffer = fs.readFileSync(file);
  assert(buffer.length >= 24, "CatMoon atlas is too small to be a PNG");
  assert(buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), "CatMoon atlas is not a PNG");
  assert(buffer.toString("ascii", 12, 16) === "IHDR", "CatMoon atlas has no IHDR chunk");
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  assert(width === 3_360 && height === 3_498, `CatMoon atlas is ${width}x${height}; expected 3360x3498`);
  return { width, height };
}

const holdersSource = readJson(holderFile);
const tenureSource = readJson(tenureFile);
const namesSource = readJson(namesFile);
const findings = fs.existsSync(findingsFile) ? fs.readFileSync(findingsFile, "utf8") : fail(`missing source file: ${findingsFile}`);

assertReference(holdersSource.ownershipReference, "holders.ownershipReference");
assertReference(tenureSource.ownershipReference, "holding-tenure.ownershipReference");
assert(findings.includes(`finalized block \`${EXPECTED.blockNumber.toLocaleString("en-US")}\``), "findings snapshot block does not match the pinned source");
assert(findings.includes(`\`${EXPECTED.timestampIso.replace(".000", "")}\``), "findings snapshot timestamp does not match the pinned source");
assert(findings.includes("**886 wallets**") && findings.includes("**2,578 MoonCats**"), "findings does not contain the canonical >=4y cohort totals");

assert(holdersSource.schemaVersion === 2, "holders.json schemaVersion must be 2");
assert(Array.isArray(holdersSource.holders), "holders.json holders must be an array");
assert(holdersSource.holderCount === 6_811 && holdersSource.catCount === 25_440, "holders.json full snapshot totals are unexpected");
assert(tenureSource.schemaVersion === 3, "holding-tenure.json schemaVersion must be 3");
assert(tenureSource.cohort?.holderCount === EXPECTED.holderCount, "holding-tenure cohort holder count does not match");
assert(tenureSource.cohort?.catCount === EXPECTED.catCount, "holding-tenure cohort cat count does not match");
assert(Object.getPrototypeOf(namesSource) === Object.prototype, "mooncat-names.json must be a plain object");
for (const [rescueOrderKey, name] of Object.entries(namesSource)) {
  assert(/^(0|[1-9]\d*)$/.test(rescueOrderKey), `mooncat-names.json has invalid rescue-order key ${rescueOrderKey}`);
  const rescueOrder = Number(rescueOrderKey);
  assert(rescueOrder <= 25_439, `mooncat-names.json has out-of-range rescue-order key ${rescueOrderKey}`);
  assert(typeof name === "string", `mooncat-names.json value for rescueOrder ${rescueOrderKey} must be a string`);
}

const qualifyingLabels = new Set(["very-long-dormant", "extreme-dormant"]);
const qualifyingHolders = holdersSource.holders.filter((holder) =>
  (holder.accountType === "eoa" || holder.accountType === "delegated-eoa") && qualifyingLabels.has(holder.activity?.dormancyLabel)
);
assert(qualifyingHolders.length === EXPECTED.holderCount, `expected ${EXPECTED.holderCount} qualifying holders, found ${qualifyingHolders.length}`);

const tenureByRescueOrder = new Map();
assert(Array.isArray(tenureSource.cats), "holding-tenure.cats must be an array");
for (const cat of tenureSource.cats) {
  assert(Number.isInteger(cat.rescueOrder), "holding-tenure cat has invalid rescueOrder");
  assert(!tenureByRescueOrder.has(cat.rescueOrder), `holding-tenure has duplicate rescueOrder ${cat.rescueOrder}`);
  tenureByRescueOrder.set(cat.rescueOrder, cat);
}
assert(tenureByRescueOrder.size === EXPECTED.catCount, "holding-tenure cat count does not match the cohort");

const holders = [...qualifyingHolders]
  .sort((a, b) => a.address.localeCompare(b.address))
  .map((holder, index) => ({
    id: index,
    address: holder.address,
    accountType: holder.accountType,
    catCount: holder.cats.length
  }));
const holderIds = new Map(holders.map((holder) => [holder.address, holder.id]));
const cats = [];
const rescueOrders = new Set();
const catIds = new Set();

for (const holder of qualifyingHolders) {
  assert(/^0x[0-9a-f]{40}$/.test(holder.address), `invalid holder address: ${holder.address}`);
  const holderId = holderIds.get(holder.address);
  assert(holderId !== undefined, `missing holder reference for ${holder.address}`);
  assert(Array.isArray(holder.cats), `cats missing for holder ${holder.address}`);
  assert(Number.isInteger(holder.activity.estimatedLastOutgoingTimestamp), `missing exact outgoing timestamp for ${holder.address}`);
  assert(holder.activity.estimatedLastOutgoingTimestamp > 0, `invalid exact outgoing timestamp for ${holder.address}`);
  assert(new Date(holder.activity.estimatedLastOutgoingTimestamp * 1000).toISOString() === holder.activity.estimatedLastOutgoingTimestampIso, `outgoing timestamp ISO mismatch for ${holder.address}`);

  const band = bandForTimestamp(holder.activity.estimatedLastOutgoingTimestamp, holdersSource.ownershipReference.timestamp);
  assert(band, `exact outgoing timestamp for ${holder.address} does not fall in a >=4y band`);

  for (const sourceCat of holder.cats) {
    assert(Number.isInteger(sourceCat.rescueOrder) && sourceCat.rescueOrder >= 0 && sourceCat.rescueOrder <= 25_439, `invalid rescueOrder ${sourceCat.rescueOrder}`);
    assert(!rescueOrders.has(sourceCat.rescueOrder), `duplicate rescueOrder ${sourceCat.rescueOrder}`);
    rescueOrders.add(sourceCat.rescueOrder);
    assert(/^0x[0-9a-f]{10}$/.test(sourceCat.catId), `invalid CatID for rescueOrder ${sourceCat.rescueOrder}`);
    assert(!catIds.has(sourceCat.catId), `duplicate CatID ${sourceCat.catId}`);
    catIds.add(sourceCat.catId);

    const tenureCat = tenureByRescueOrder.get(sourceCat.rescueOrder);
    assert(tenureCat, `missing holding-tenure join for rescueOrder ${sourceCat.rescueOrder}`);
    assert(tenureCat.catId === sourceCat.catId, `holding-tenure CatID mismatch for rescueOrder ${sourceCat.rescueOrder}`);
    assert(tenureCat.currentHolder === holder.address, `holding-tenure holder mismatch for rescueOrder ${sourceCat.rescueOrder}`);
    assert(tenureCat.status === "resolved" && Number.isInteger(tenureCat.currentHoldingSinceTimestamp), `holding-tenure timestamp is not cleanly resolved for rescueOrder ${sourceCat.rescueOrder}`);
    assert(SUPPORTED_SURFACES.has(tenureCat.currentSurface), `unsupported current surface ${tenureCat.currentSurface} for rescueOrder ${sourceCat.rescueOrder}`);

    const name = namesSource[String(sourceCat.rescueOrder)];

    cats.push({
      rescueOrder: sourceCat.rescueOrder,
      catId: sourceCat.catId,
      ...(typeof name === "string" && name.length > 0 ? { name } : {}),
      currentSurface: tenureCat.currentSurface,
      holder: holderId,
      lastOutgoingTimestamp: holder.activity.estimatedLastOutgoingTimestamp,
      lastOutgoingTimestampIso: holder.activity.estimatedLastOutgoingTimestampIso,
      rescueYear: sourceCat.rescueYear,
      genesis: sourceCat.genesis,
      isDay1: sourceCat.isDay1,
      isDay2: sourceCat.isDay2,
      isWeek1: sourceCat.isWeek1,
      band: band.key,
      holdingSinceTimestamp: tenureCat.currentHoldingSinceTimestamp,
      holdingSinceTimestampIso: tenureCat.currentHoldingSinceTimestampIso
    });
  }
}

assert(holders.length === EXPECTED.holderCount, "generated holder count is incorrect");
assert(cats.length === EXPECTED.catCount, "generated cat count is incorrect");
assert(rescueOrders.size === EXPECTED.catCount, "generated rescue orders are not unique");
assert(catIds.size === EXPECTED.catCount, "generated CatIDs are not unique");

const bandCounts = Object.fromEntries(BAND_DEFINITIONS.map((band) => [band.key, cats.filter((cat) => cat.band === band.key).length]));
for (const band of BAND_DEFINITIONS) assert(bandCounts[band.key] === EXPECTED.bands[band.key], `${band.key} count is ${bandCounts[band.key]}, expected ${EXPECTED.bands[band.key]}`);

const atlas = validateAtlas(atlasSource);
fs.mkdirSync(path.dirname(dataTarget), { recursive: true });
fs.mkdirSync(path.dirname(atlasTarget), { recursive: true });
fs.copyFileSync(atlasSource, atlasTarget);

const output = {
  schemaVersion: 2,
  snapshot: {
    ...holdersSource.ownershipReference,
    source: "mooncat-holder-activity/data/holders.json",
    findings: "mooncat-holder-activity/dormancy-findings.md"
  },
  atlas: { ...atlas, columns: 160, rows: 159, tileWidth: 21, tileHeight: 22, index: "rescueOrder" },
  cohort: { thresholdYears: 4, holderCount: holders.length, catCount: cats.length },
  bands: BAND_DEFINITIONS.map((band) => ({
    key: band.key,
    label: band.label,
    count: bandCounts[band.key],
    lowerYears: band.lowerYears,
    upperYears: band.upperYears
  })),
  holders,
  cats: cats.sort((a, b) => a.band.localeCompare(b.band) || a.rescueOrder - b.rescueOrder)
};

fs.writeFileSync(dataTarget, `${JSON.stringify(output)}\n`);
console.log(`Generated ${path.relative(projectRoot, dataTarget)}: ${cats.length} cats, ${holders.length} holders`);
console.log(`Copied ${path.relative(projectRoot, atlasTarget)}: ${atlas.width}x${atlas.height}`);
console.log(`Bands: ${BAND_DEFINITIONS.map((band) => `${band.key}=${bandCounts[band.key]}`).join(", ")}`);
