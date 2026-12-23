/** Contas do chart-traits.ts: em que mapas os clears saem mais ou menos vezes do que o score faz supor. */
import type { ClearTraits } from "../src/lib/types.ts";

/** Um recorde: só o que a conta precisa. */
export interface Row { player: string; chart: string; level: number; score: number; excessive: boolean; errors: number | null }
/** O que cada jogador acrescenta a cada mapa; em separado, para se poder testar sem um deles. */
export interface Parts { errors: Map<string, Map<string, number>>; excessive: Map<string, Map<string, { off: number; weight: number }>> }

/** Puxam para zero os mapas com poucos jogadores. */
const EXCESSIVE_VARIANCE = 0.3;
const ERRORS_PRIOR = 10;
const MIN_SCORE = 9_000_000;
const clamp = (x: number, most: number) => Math.max(-most, Math.min(most, x));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const lost = (score: number) => Math.log(10_000_000 - score) - 11.5;

function groups<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const list = out.get(key(row));
    if (list) list.push(row); else out.set(key(row), [row]);
  }
  return out;
}
const put = <T>(all: Map<string, Map<string, T>>, chart: string, player: string, value: T) => {
  const inner = all.get(chart) ?? new Map<string, T>();
  all.set(chart, inner.set(player, value));
};

/** Compara cada recorde com o que o score, o nível e o próprio jogador fazem esperar. */
export function measure(rows: readonly Row[], rounds = 300): Parts {
  const used = rows.filter((r) => r.score >= MIN_SCORE && r.score < 9_999_000);
  const players = groups(used, (r) => r.player);
  const terms = (r: Row) => { const e = lost(r.score); return [1, e, e * e, r.level - 18.3]; };
  const cases = [...players].map(([player, list]) => ({ player, list: list.map((r) => ({ r, x: terms(r) })) }));

  const own = new Map([...players.keys()].map((p) => [p, 0]));
  let weights = [0, -1, 0, 0];
  const chance = (player: string, x: number[]) => sigmoid(own.get(player)! + x.reduce((s, v, i) => s + v * weights[i]!, 0));
  for (let round = 0; round < rounds; round++) {
    const slope = [0, 0, 0, 0], curve = [1, 1, 1, 1];
    for (const { player, list } of cases) {
      let ownSlope = -own.get(player)!, ownCurve = 1;
      for (const { r, x } of list) {
        const p = chance(player, x), off = (r.excessive ? 1 : 0) - p, w = p * (1 - p);
        ownSlope += off;
        ownCurve += w;
        x.forEach((v, i) => { slope[i]! += off * v; curve[i]! += w * v * v; });
      }
      own.set(player, own.get(player)! + clamp(ownSlope / ownCurve, 1));
    }
    weights = weights.map((w, i) => w + clamp((0.25 * slope[i]!) / curve[i]!, 0.2));
  }
  const excessive: Parts["excessive"] = new Map();
  for (const { player, list } of cases) for (const { r, x } of list) {
    const p = chance(player, x);
    put(excessive, r.chart, player, { off: (r.excessive ? 1 : 0) - p, weight: p * (1 - p) });
  }

  // ERROR: média do jogador mais o que o score explica.
  const counted = [...players].map(([player, list]) => ({ player, list: list.filter((r) => r.errors !== null) })).filter((x) => x.list.length);
  const y = (r: Row) => Math.log(1 + r.errors!);
  const middle = new Map<string, number>();
  let per = 0.8;
  for (let round = 0; round < 20; round++) {
    let up = 0, down = 0;
    for (const { player, list } of counted) {
      const mean = list.reduce((s, r) => s + y(r) - per * lost(r.score), 0) / list.length;
      middle.set(player, mean);
      for (const r of list) { up += (y(r) - mean) * lost(r.score); down += lost(r.score) ** 2; }
    }
    if (down) per = up / down;
  }
  const errors: Parts["errors"] = new Map();
  for (const { player, list } of counted) for (const r of list) put(errors, r.chart, player, y(r) - middle.get(player)! - per * lost(r.score));
  return { errors, excessive };
}

/** Os valores de cada mapa, sem contar com um jogador se for para testar com ele. */
export function traitsOf(parts: Parts, without?: string): Record<string, ClearTraits> {
  const round = (x: number) => Math.round(x * 100) / 100;
  return Object.fromEntries([...parts.excessive].map(([chart, all]) => {
    let off = 0, weight = 1 / EXCESSIVE_VARIANCE, sum = 0, count = ERRORS_PRIOR;
    for (const [player, x] of all) if (player !== without) { off += x.off; weight += x.weight; }
    for (const [player, x] of parts.errors.get(chart) ?? []) if (player !== without) { sum += x; count++; }
    return [chart, { errors: round(sum / count), excessive: round(off / weight) }];
  }));
}
