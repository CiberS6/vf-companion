/**
 * Mede em que mapas saem mais ERROR e menos EXCESSIVE do que o score faz supor, com os recordes de muitos
 * jogadores da tabela do Kamaitachi. Grava data/chart-traits.json, só com valores por mapa e sem nenhum jogador.
 * É para correr à mão e poucas vezes: faz um pedido por jogador. O que já foi lido fica em .cache/pbs.
 */
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { GAME_ID, KAMAITACHI_API } from "../src/config.ts";
import { fetchPbs } from "../src/lib/api.ts";
import type { ChartsFile, Lamp } from "../src/lib/types.ts";
import { measure, traitsOf } from "./traits-lib.ts";
import type { Row } from "./traits-lib.ts";

const CACHE = ".cache/pbs";
const CHARTS = "public/charts.json";
const PLAYERS = 100;
const DELAY_MS = 1000;
const MIN_LEVEL = 15;
const LAMPS: Lamp[] = ["FAILED", "CLEAR", "EXCESSIVE CLEAR", "MAXXIVE CLEAR", "ULTIMATE CHAIN", "PERFECT ULTIMATE CHAIN"];
/** mapa, score, clear, NEAR, ERROR */
type Slim = [string, number, Lamp, number | null, number | null];

await mkdir(CACHE, { recursive: true });
const cached = (await readdir(CACHE)).length;
if (cached < PLAYERS) {
  const res = await fetch(`${KAMAITACHI_API}/games/${GAME_ID}/leaderboard?limit=500`);
  if (!res.ok) throw new Error(`A tabela respondeu HTTP ${res.status}`);
  const { body } = (await res.json()) as { body: { gameStats: { userID: number }[] } };
  // Espalhados pela tabela, para haver jogadores de vários níveis.
  const step = Math.max(1, Math.floor(body.gameStats.length / PLAYERS));
  for (const { userID } of body.gameStats.filter((_, i) => i % step === 0).slice(0, PLAYERS)) {
    const file = `${CACHE}/${userID}.json`;
    if (existsSync(file)) continue;
    const { pbs, charts } = await fetchPbs(String(userID));
    const levels = new Map(charts.map((c) => [c.chartID, c.levelNum]));
    const slim = pbs.filter((p) => (levels.get(p.chartID) ?? 0) >= MIN_LEVEL)
      .map((p): Slim => [p.chartID, p.scoreData.score, p.scoreData.lamp, p.scoreData.judgements?.near ?? null, p.scoreData.judgements?.miss ?? null]);
    await writeFile(file, JSON.stringify(slim));
    await sleep(DELAY_MS);
  }
}

const file = JSON.parse(await readFile(CHARTS, "utf8")) as ChartsFile;
const levels = new Map(file.charts.map((c) => [c.chartID, c.levelNum]));
const rows: Row[] = [];
const players = await readdir(CACHE);
for (const name of players) {
  for (const [chart, score, lamp, , errors] of JSON.parse(await readFile(`${CACHE}/${name}`, "utf8")) as Slim[]) {
    const level = levels.get(chart);
    if (level !== undefined) rows.push({ player: name, chart, level, score, excessive: LAMPS.indexOf(lamp) >= 2, errors });
  }
}
const traits = traitsOf(measure(rows));
await mkdir("data", { recursive: true });
await writeFile("data/chart-traits.json", JSON.stringify(traits));
// A lista de mapas passa a tê-los já; nas gerações seguintes é o build-charts.ts que os junta.
await writeFile(CHARTS, JSON.stringify({ ...file, charts: file.charts.map((c) => ({ ...c, clears: traits[c.chartID] ?? null })) }));
console.log(`${players.length} jogadores, ${rows.length} recordes, ${Object.keys(traits).length} mapas`);
