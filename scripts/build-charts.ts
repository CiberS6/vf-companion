/** Gera public/charts.json a partir das seeds do Tachi e do radar do site das charts. */
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import {
  GAME_ID, CHART_INDEX_DELAY_MS, CHART_INDEX_FILE, CHART_INDEX_MAX_AGE_MS, CHART_INDEX_SITE, SEEDS_BASE,
} from "../src/config.ts";
import type { ChartsFile, ClearTraits } from "../src/lib/types.ts";
import {
  assertSane, findIndexFilename, mergeCharts, radarCoverage, valuesFromIndex, valuesFromPrevious,
} from "./charts-lib.ts";
import type { IndexSong, SeedChart, SeedSong } from "./charts-lib.ts";

const OUTPUT = "public/charts.json";
const CACHE = ".cache/chart-index.json";
/** Feito à mão com `npm run traits`. Sem ele, os mapas ficam só sem estes valores. */
const TRAITS = "data/chart-traits.json";

async function getOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} respondeu HTTP ${res.status}`);
  return res;
}

async function downloadIndex(): Promise<IndexSong[]> {
  let res = await fetch(`${CHART_INDEX_SITE}/${CHART_INDEX_FILE}`);
  // Site de uma só página: um ficheiro em falta pode vir como HTML com código 200.
  const isJson = res.headers.get("content-type")?.includes("json");
  if (res.status === 404 || (res.ok && !isJson)) {
    console.log("O ficheiro do site das charts mudou de nome. A procurar o novo...");
    await sleep(CHART_INDEX_DELAY_MS);
    const home = await (await getOk(`${CHART_INDEX_SITE}/`)).text();
    const mainPath = home.match(/static\/js\/main\.[^"']+\.js/)?.[0];
    if (!mainPath) throw new Error("Não encontrei o main.*.js na página do site das charts.");
    await sleep(CHART_INDEX_DELAY_MS);
    const name = findIndexFilename(await (await getOk(`${CHART_INDEX_SITE}/${mainPath}`)).text());
    if (!name) throw new Error("Não encontrei o nome novo do ficheiro no site das charts.");
    console.log(`Nome novo: ${name}. Atualiza CHART_INDEX_FILE em src/config.ts.`);
    await sleep(CHART_INDEX_DELAY_MS);
    res = await getOk(`${CHART_INDEX_SITE}/${name}`);
  }
  if (!res.ok) throw new Error(`Site das charts respondeu HTTP ${res.status}`);
  const index = (await res.json()) as IndexSong[];
  if (!Array.isArray(index) || !index.length) throw new Error("O site das charts devolveu uma lista vazia.");
  await mkdir(".cache", { recursive: true });
  await writeFile(CACHE, JSON.stringify(index));
  return index;
}

async function loadIndex(): Promise<{ index: IndexSong[]; fetchedAt: Date }> {
  if (existsSync(CACHE)) {
    const { mtime } = await stat(CACHE);
    if (Date.now() - mtime.getTime() < CHART_INDEX_MAX_AGE_MS) {
      console.log(`Radar: cópia local de ${mtime.toISOString()}`);
      return { index: JSON.parse(await readFile(CACHE, "utf8")) as IndexSong[], fetchedAt: mtime };
    }
  }
  console.log("Radar: a descarregar do site das charts");
  return { index: await downloadIndex(), fetchedAt: new Date() };
}

const previous = existsSync(OUTPUT)
  ? (JSON.parse(await readFile(OUTPUT, "utf8")) as ChartsFile)
  : null;

const [seedCharts, seedSongs] = await Promise.all([
  getOk(`${SEEDS_BASE}/charts-${GAME_ID}.json`).then((r) => r.json() as Promise<SeedChart[]>),
  getOk(`${SEEDS_BASE}/songs-${GAME_ID}.json`).then((r) => r.json() as Promise<SeedSong[]>),
]);

let valuesFor: ReturnType<typeof valuesFromIndex>;
let radarFetchedAt: string;
try {
  // Sem cópia local (numa máquina nova), a última geração diz se já passou uma semana desde o último pedido.
  if (previous && !existsSync(CACHE) && Date.now() - Date.parse(previous.radarFetchedAt) < CHART_INDEX_MAX_AGE_MS) {
    console.log(`Radar: reaproveitado da geração anterior (${previous.radarFetchedAt})`);
    valuesFor = valuesFromPrevious(previous);
    radarFetchedAt = previous.radarFetchedAt;
  } else {
    const { index, fetchedAt } = await loadIndex();
    valuesFor = valuesFromIndex(index);
    radarFetchedAt = fetchedAt.toISOString();
  }
} catch (error) {
  if (!previous) throw error;
  console.warn(`AVISO: o radar falhou (${String(error)}). Mantenho o de ${previous.radarFetchedAt}.`);
  valuesFor = valuesFromPrevious(previous);
  radarFetchedAt = previous.radarFetchedAt;
}

const traits = existsSync(TRAITS) ? (JSON.parse(await readFile(TRAITS, "utf8")) as Record<string, ClearTraits>) : {};
const charts = mergeCharts(seedCharts, seedSongs, valuesFor, traits);
assertSane(charts, previous?.charts ?? null);

const file: ChartsFile = { generatedAt: new Date().toISOString(), radarFetchedAt, charts };
await mkdir("public", { recursive: true });
await writeFile(`${OUTPUT}.tmp`, JSON.stringify(file));
await rename(`${OUTPUT}.tmp`, OUTPUT);

if (previous) {
  const known = new Set(previous.charts.map((c) => c.chartID));
  const added = charts.filter((c) => !known.has(c.chartID));
  console.log(added.length ? `Mapas novos: ${added.length} (${added.slice(0, 10).map((c) => `${c.title} [${c.difficulty} ${c.levelNum}]`).join(", ")}${added.length > 10 ? "…" : ""})` : "Sem mapas novos");
}
const { total, withRadar } = radarCoverage(charts);
console.log(`${charts.length} charts, ${charts.filter((c) => c.radar).length} com radar`);
console.log(`Nível 17+: ${withRadar} de ${total} com radar, ${charts.filter((c) => c.levelNum >= 17 && c.sTier !== null).length} com sTier`);
