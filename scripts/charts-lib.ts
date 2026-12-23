/** Funções puras usadas pelo build-charts.ts, separadas para poderem ser testadas. */
import { MIN_CHART_RATIO, MIN_CHARTS, MIN_RADAR_COVERAGE } from "../src/config.ts";
import { GAME_VERSION_ID } from "../src/config.ts";
import { GAME_VERSIONS, RADAR_KEYS } from "../src/lib/types.ts";
import type { ApiSong, ChartEntry, ChartsFile, ClearTraits, Difficulty, Radar, Tier } from "../src/lib/types.ts";

export interface SeedChart {
  id: string;
  songID: string;
  difficulty: Difficulty;
  levelNum: number;
  versions: string[];
  data: { inGameID: number; sTier?: Tier };
}

export interface SeedSong extends ApiSong {
  searchTerms?: string[];
  altTitles?: string[];
  data?: { displayVersion?: string };
}

export interface IndexSong {
  songid: string;
  date?: unknown;
  difficulties: { type: string; max_exscore?: unknown; max_chain?: unknown; jacketArtPath?: unknown; radar?: Partial<Record<keyof Radar, unknown>> }[];
}

const INDEX_TYPE_TO_DIFFICULTY: Record<string, Difficulty> = {
  novice: "NOV", advanced: "ADV", exhaust: "EXH", maximum: "MXM", ultimate: "ULT",
  infinite: "INF", gravity: "GRV", heavenly: "HVN", vivid: "VVD", exceed: "XCD", [GAME_VERSION_ID]: "NBL",
};

/** O que vem do site das charts para cada chart. */
export type IndexValues = Pick<ChartEntry, "radar" | "maxEx" | "maxChain" | "jacket" | "date">;
type IndexLookup = (chart: SeedChart) => IndexValues;
const NO_VALUES: IndexValues = { radar: null, maxEx: null, maxChain: null, jacket: null };

const parsePositive = (raw: unknown) => (Number(raw) > 0 ? Number(raw) : null);

function parseRadar(raw: IndexSong["difficulties"][number]["radar"]): Radar | null {
  if (!raw || RADAR_KEYS.some((k) => typeof raw[k] !== "number" || !Number.isFinite(raw[k]))) return null;
  // Copia só os seis valores. Do site das charts só o radar, o EX score máximo, o número de notas, o nome da capa e a data da música vão para o ficheiro publicado.
  return Object.fromEntries(RADAR_KEYS.map((k) => [k, raw[k]])) as unknown as Radar;
}

/** "https://…//img/1573_nome/jk_1573_1_b.webp" → "nome/1". O resto sai do número da música. */
function parseJacket(raw: unknown): string | null {
  const match = typeof raw === "string" ? raw.match(/\/(\d{4})_([\w-]+)\/jk_\1_(\d)_b\.webp$/) : null;
  return match ? `${match[2]}/${match[3]}` : null;
}

const parseDate = (raw: unknown) => (typeof raw === "string" && /^20\d\d-\d\d-\d\d$/.test(raw) ? raw : undefined);

export function mergeCharts(
  seedCharts: SeedChart[],
  seedSongs: SeedSong[],
  valuesFor: IndexLookup,
  traits: Record<string, ClearTraits> = {},
): ChartEntry[] {
  const songs = new Map(seedSongs.map((s) => [s.id, s]));
  return seedCharts
    .filter((c) => c.versions.includes(GAME_VERSION_ID))
    .map((c) => {
      const song = songs.get(c.songID);
      if (!song) throw new Error(`Chart ${c.id} aponta para uma música inexistente: ${c.songID}`);
      return {
        chartID: c.id,
        gameID: c.data.inGameID,
        title: song.title,
        artist: song.artist,
        aliases: [...(song.altTitles ?? []), ...(song.searchTerms ?? [])],
        difficulty: c.difficulty,
        levelNum: c.levelNum,
        sTier: c.data.sTier?.value ?? null,
        ...valuesFor(c),
        version: song.data?.displayVersion === GAME_VERSION_ID ? "v7" : GAME_VERSIONS.find((v) => v === song.data?.displayVersion) ?? null,
        clears: traits[c.id] ?? null,
      };
    });
}

export function valuesFromIndex(index: IndexSong[]): IndexLookup {
  const byKey = new Map<string, IndexValues>();
  for (const song of index) {
    for (const d of song.difficulties) {
      const difficulty = INDEX_TYPE_TO_DIFFICULTY[d.type];
      if (difficulty) byKey.set(`${Number(song.songid)}:${difficulty}`, { radar: parseRadar(d.radar), maxEx: parsePositive(d.max_exscore), maxChain: parsePositive(d.max_chain), jacket: parseJacket(d.jacketArtPath), date: parseDate(song.date) });
    }
  }
  return (c) => byKey.get(`${c.data.inGameID}:${c.difficulty}`) ?? NO_VALUES;
}

export function valuesFromPrevious(previous: ChartsFile): IndexLookup {
  const byId = new Map(previous.charts.map((c) => [c.chartID, { radar: c.radar, maxEx: c.maxEx ?? null, maxChain: c.maxChain ?? null, jacket: c.jacket ?? null, date: c.date }]));
  return (c) => byId.get(c.id) ?? NO_VALUES;
}

export function radarCoverage(charts: ChartEntry[]) {
  const high = charts.filter((c) => c.levelNum >= 17);
  return { total: high.length, withRadar: high.filter((c) => c.radar).length };
}

/** Lança um erro se o resultado parecer estragado, para nunca substituir um ficheiro bom. */
export function assertSane(charts: ChartEntry[], previous: ChartEntry[] | null): void {
  const previousCount = previous?.length ?? null;
  const minimum = previousCount === null ? MIN_CHARTS : previousCount * MIN_CHART_RATIO;
  if (charts.length < minimum) {
    throw new Error(`Só ${charts.length} charts (mínimo esperado: ${Math.ceil(minimum)}).`);
  }
  // Um mapa que acabou de sair pode ainda não estar no site das charts: só conta quem já tinha radar.
  const had = previous && new Set(previous.filter((c) => c.radar).map((c) => c.chartID));
  const { total, withRadar } = radarCoverage(had ? charts.filter((c) => had.has(c.chartID)) : charts);
  if (total === 0 || withRadar / total < MIN_RADAR_COVERAGE) {
    throw new Error(`Só ${withRadar} de ${total} charts de nível 17+ têm radar.`);
  }
}

export function findIndexFilename(mainJs: string): string | null {
  return mainJs.match(/songsv[\w.-]*?\.json/)?.[0] ?? null;
}
