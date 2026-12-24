import { CHARTS_CHECK_MS, CHARTS_WAIT_MS, MIN_CHART_RATIO, ONLINE_CHARTS_URL } from "../config.ts";
import type { ChartEntry, ChartsFile } from "./types.ts";

/**
 * A app do plugin traz a lista de mapas do dia em que foi feita. Esta vai buscar a do site online, que é atualizada
 * todos os dias com os mapas do Tachi, e guarda-a para quando não houver rede. Só recebe: não envia nada.
 */
export interface ListStore {
  /** null se não houver cópia. `checkedAt`: quando se perguntou pela última vez. */
  read(): Promise<{ file: unknown; checkedAt: number } | null>;
  write(file: ChartsFile, checkedAt: number): Promise<void>;
}

const NAME = "vf-chart-list";
const KEY = "/online-charts.json";
/** Num telemóvel ligado por http o browser não dá esta cache: pede-se a lista em cada abertura. */
export const listStore: ListStore = {
  async read() {
    const found = "caches" in globalThis ? await (await caches.open(NAME)).match(KEY) : undefined;
    return found ? { file: await found.json(), checkedAt: Number(found.headers.get("X-Checked")) || 0 } : null;
  },
  async write(file, checkedAt) {
    if ("caches" in globalThis) await (await caches.open(NAME)).put(KEY, new Response(JSON.stringify(file), { headers: { "X-Checked": String(checkedAt) } }));
  },
};

const isChart = (c: ChartEntry | null) => !!c && [c.chartID, c.title, c.artist, c.difficulty].every((x) => typeof x === "string")
  && Number.isFinite(c.gameID) && Number.isFinite(c.levelNum) && Array.isArray(c.aliases)
  && (c.sTier === null || Number.isFinite(c.sTier)) && (c.radar === null || typeof c.radar === "object");
/** A lista mais recente das duas. A de fora só serve se estiver inteira. */
export function newerList(own: ChartsFile, other: unknown): ChartsFile {
  const file = other as ChartsFile | null;
  const ok = !!file && Date.parse(file.generatedAt) > Date.parse(own.generatedAt) && Array.isArray(file.charts)
    && file.charts.length >= own.charts.length * MIN_CHART_RATIO && file.charts.every(isChart);
  return ok ? file : own;
}

/** `own`: a lista que veio com a app. Espera pouco: se a rede for lenta, a lista nova fica para a próxima abertura. */
export async function latestList(own: ChartsFile, { store = listStore, now = Date.now(), wait = CHARTS_WAIT_MS, get = fetch as typeof fetch } = {}): Promise<ChartsFile> {
  const saved = await store.read().catch(() => null);
  const best = newerList(own, saved?.file);
  if (saved && now >= saved.checkedAt && now - saved.checkedAt < CHARTS_CHECK_MS) return best;
  const online = (async () => {
    const res = await get(ONLINE_CHARTS_URL);
    if (!res.ok) return best;
    const next = newerList(best, await res.json());
    await store.write(next, now).catch(() => undefined);
    return next;
  })().catch(() => best);
  return Promise.race([online, new Promise<ChartsFile>((done) => { setTimeout(() => done(best), wait); })]);
}
