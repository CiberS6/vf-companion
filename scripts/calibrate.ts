/**
 * Confere as hipóteses dos mapas JÁ jogados com as sessões guardadas por `check-sessions`.
 * Em cada sessão usa só o que se sabia antes dela e compara a hipótese com o melhor resultado do mapa
 * nessa sessão. Não faz pedidos à rede.
 * Uso: npm run calibrate            (as constantes atuais)
 *      npm run calibrate -- 0.5 0 1.2 0.5   (peso do PB, desvio, fator do sigma, fator do clear)
 *      npm run calibrate -- grid    (compara outras constantes, deixando sempre um jogador de fora)
 */
import { readFile, readdir } from "node:fs/promises";
import { FRESH_SESSIONS, MAX_REACH, MIN_FIT_PBS, MIN_FIT_SCORE, PB_WEIGHT, REPLAY_LAMP_FACTOR, TARGET_SCORES, TOP_SHIFT, TOP_SIGMA, UC_MIN_SCORE } from "../src/config.ts";
import { fitCombos, fitFresh, fitReplays, recentPlays, sessionTries } from "../src/lib/calibration.ts";
import type { SessionTry } from "../src/lib/calibration.ts";
import { buildChartIndex, expectedLnError, fitModel, fitSamples, lnError, predict, predictCombo, scoreProbability } from "../src/lib/model.ts";
import { jointProbability, LAMPS, lampChanceFor, lampProbability } from "../src/lib/recommend.ts";
import type { ApiChart, ApiSong, ApiUser, ChartsFile, Lamp, PB, PlaySession } from "../src/lib/types.ts";
import { summarizeVolforce } from "../src/lib/volforce.ts";

const DAY = 86_400_000;
const { charts } = JSON.parse(await readFile("public/charts.json", "utf8")) as ChartsFile;
const index = buildChartIndex(charts);
const rank = (l: Lamp) => LAMPS.indexOf(l);

function groupBy<T>(list: T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of list) out.set(key(item), [...(out.get(key(item)) ?? []), item]);
  return out;
}

/** Um mapa já jogado que voltou a ser jogado numa sessão. */
interface Replay {
  /** Hipótese de não largar o mapa a meio; só nos novos com a correção pessoal. */
  finish?: number;
  player: string;
  /** Correção pessoal das repetições, usada só com `corrected`. */
  personal: number;
  corrected: boolean;
  expected: number;
  /** A mesma previsão com a correção pessoal, só para mapas novos. */
  fresh: { mu: number; sigma: number; finish: number };
  /** null se o mapa ainda não tinha sido jogado. */
  pbY: number | null;
  pbScore: number;
  sigma: number;
  abandoned: boolean;
  ucChance: number;
  pucChance: number;
  /** 1 ou mais no topo do jogador, 0 ou menos longe dele. */
  top: number;
  ageDays: number;
  best: number;
  bestLamp: Lamp;
  pbLamp: Lamp;
  plays: number;
  /** Como na app. */
  lampChance: (score: number, lamp: Lamp) => number | null;
  /** Só pelos PBs parecidos, para comparar outros fatores. */
  rawChance: (score: number, lamp: Lamp) => number | null;
}

async function replaysOf(file: string): Promise<Replay[]> {
  const { user, sessions } = JSON.parse(await readFile(file, "utf8")) as { user: ApiUser; sessions: PlaySession[] };
  const pbs = new Map<string, PB>();
  const chartById = new Map<string, ApiChart>();
  const songById = new Map<string, ApiSong>();
  const out: Replay[] = [];
  const recent: SessionTry[][] = [];
  for (const s of [...sessions].sort((a, b) => a.session.timeStarted - b.session.timeStarted)) {
    const body = { pbs: [...pbs.values()], charts: [...chartById.values()], songs: [...songById.values()] };
    const samples = pbs.size ? fitSamples(summarizeVolforce(body), index) : [];
    if (samples.length >= MIN_FIT_PBS) {
      const model = fitModel(samples, true);
      model.fresh = fitFresh(recent.flat(), model, index);
      const personal = fitReplays(recent.flat(), model, index)?.shift ?? 0;
      const tuned = { ...model, replays: fitReplays(recent.flat(), model, index) };
      tuned.combos = fitCombos(recent.flat(), tuned, index);
      const plays8 = recentPlays(recent.flat());
      const byChart = groupBy(s.scores, (x) => x.chartID);
      for (const [id, plays] of byChart) {
        const pb = pbs.get(id);
        const features = index.features.get(id);
        // Um PB muito baixo é quase sempre uma play abandonada: não diz nada sobre o jogador.
        const known = !!pb && pb.scoreData.score >= MIN_FIT_SCORE;
        if (!features || (!known && features.d > model.experience + MAX_REACH)) continue;
        const cache = new Map<string, number | null>();
        const raw = (score: number, lamp: Lamp) => {
          const key = `${score}|${lamp}`;
          if (!cache.has(key)) cache.set(key, lampProbability(samples, features.d, score, lamp));
          return cache.get(key)!;
        };
        out.push({
          player: user.username, personal, corrected: false, sigma: model.sigma, expected: expectedLnError(model, features), fresh: predict(model, features, null), pbY: known ? lnError(pb.scoreData.score) : null, abandoned: !!pb && !known, top: features.d - model.experience + 1, ...((chain) => ({ ucChance: predictCombo(tuned, features, pb?.scoreData.score ?? null, "ULTIMATE CHAIN", null, chain), pucChance: predictCombo(tuned, features, pb?.scoreData.score ?? null, "PERFECT ULTIMATE CHAIN", null, chain) }))(index.charts.find((c) => c.chartID === id)?.maxChain ?? null),
          pbScore: pb?.scoreData.score ?? 0, pbLamp: pb?.scoreData.lamp ?? "FAILED", ageDays: (s.session.timeStarted - (pb?.timeAchieved ?? 0)) / DAY, plays: plays.length,
          best: Math.max(...plays.map((p) => p.scoreData.score)),
          bestLamp: LAMPS[Math.max(...plays.map((p) => rank(p.scoreData.lamp)))]!,
          lampChance: (score, lamp) => lampChanceFor((l) => raw(score, l), score, lamp, pb ? { ...pb.scoreData, recent: plays8.get(id) } : null),
          rawChance: raw,
        });
      }
    }
    recent.push(sessionTries(s));
    if (recent.length > FRESH_SESSIONS) recent.shift();
    for (const c of s.charts) chartById.set(c.chartID, c);
    for (const c of s.songs) songById.set(c.id, c);
    for (const p of [...s.scores].sort((a, b) => (a.timeAchieved ?? 0) - (b.timeAchieved ?? 0))) {
      const old = pbs.get(p.chartID)?.scoreData;
      const score = Math.max(p.scoreData.score, old?.score ?? 0);
      const lamp = old && rank(old.lamp) > rank(p.scoreData.lamp) ? old.lamp : p.scoreData.lamp;
      if (old && score === old.score && lamp === old.lamp) continue;
      pbs.set(p.chartID, { chartID: p.chartID, songID: p.songID, timeAchieved: p.timeAchieved, scoreData: { score, lamp, grade: "", judgements: old && old.score >= p.scoreData.score ? old.judgements : p.scoreData.judgements }, calculatedData: {} });
    }
  }
  return out;
}

interface Params { weight: number; shift: number; sigma: number; lamp: number }
interface Outcome { p: number; hit: boolean }

const topOf = (r: Replay) => Math.max(0, Math.min(1, r.top));
const muOf = (r: Replay, q: Params) => (r.pbY === null ? r.expected : q.weight * r.pbY + (1 - q.weight) * r.expected + (q.shift + topOf(r) * TOP_SHIFT) * r.sigma + (r.corrected ? r.personal * sigmaOf(r, q) : 0));
const sigmaOf = (r: Replay, q: Params) => r.sigma * (r.pbY === null ? 1 : q.sigma * (1 - topOf(r) * (1 - TOP_SIGMA)));
const scoreOutcomes = (rs: Replay[], q: Params): Outcome[] => rs.flatMap((r) => {
  const mu = muOf(r, q);
  return TARGET_SCORES.filter((t) => t > r.pbScore).map((t) => ({ p: scoreProbability(t, mu, sigmaOf(r, q), r.finish), hit: r.best >= t }));
});
const lampOutcomes = (rs: Replay[], q: Params): Outcome[] => rs.flatMap((r) => {
  const mu = muOf(r, q);
  return (["CLEAR", "EXCESSIVE CLEAR", "MAXXIVE CLEAR"] as const).filter((l) => rank(l) > rank(r.pbLamp)).flatMap((l) =>
    [...(r.pbScore ? [r.pbScore] : []), ...TARGET_SCORES.filter((t) => t > r.pbScore)].flatMap((t) => {
      const p = jointProbability(t, r.pbScore, mu, sigmaOf(r, q), (s) => { const c = r.lampChance(s, l); return c === null || q.lamp === REPLAY_LAMP_FACTOR ? c : (r.rawChance(s, l) ?? 0) * (r.pbY === null ? 1 : q.lamp); }, r.finish);
      // O score do PB já está feito: conta o clear, venha com que score vier.
      return p === null ? [] : [{ p, hit: rank(r.bestLamp) >= rank(l) && (t === r.pbScore || r.best >= t) }];
    }));
});
/** Erro quadrático médio (Brier): mais baixo é melhor. */
const brier = (o: Outcome[]) => o.reduce((s, x) => s + (x.p - Number(x.hit)) ** 2, 0) / o.length;
const logLoss = (o: Outcome[]) => -o.reduce((s, x) => s + Math.log(Math.min(0.999, Math.max(0.001, x.hit ? x.p : 1 - x.p))), 0) / o.length;

function table(title: string, o: Outcome[]) {
  const edges = [1.01, 0.8, 0.6, 0.4, 0.25, 0.15, 0.05];
  const cells = edges.slice(0, -1).flatMap((hi, i) => {
    const g = o.filter((x) => x.p < hi && x.p >= edges[i + 1]!);
    return g.length ? [`${(g.reduce((s, x) => s + x.p, 0) / g.length * 100).toFixed(0)}->${(g.filter((x) => x.hit).length / g.length * 100).toFixed(0)} (${g.length})`] : [];
  });
  console.log(`  ${title.padEnd(16)} brier ${brier(o).toFixed(4)} log ${logLoss(o).toFixed(4)} | ${cells.join("  ")}`);
}

const files = (await readdir("tests/fixtures/sessions")).filter((f) => f.endsWith(".json"));
const everything = (await Promise.all(files.map((f) => replaysOf(`tests/fixtures/sessions/${f}`)))).flat();
const all = everything.filter((r) => r.pbY !== null);
const players = [...new Set(all.map((r) => r.player))];
const typed = process.argv.slice(2).map(Number);
const current: Params = typed.length === 4 && typed.every(Number.isFinite) ? { weight: typed[0]!, shift: typed[1]!, sigma: typed[2]!, lamp: typed[3]! } : { weight: PB_WEIGHT, shift: 0, sigma: 1, lamp: REPLAY_LAMP_FACTOR };

console.log("Previsto -> cumprido, em % (casos)");
for (const p of players) {
  const rs = all.filter((r) => r.player === p);
  console.log(`${p}: ${rs.length} mapas repetidos, ${(rs.reduce((s, r) => s + r.plays, 0) / rs.length).toFixed(2)} plays por sessão`);
  table("score", scoreOutcomes(rs, current));
  table("clear", lampOutcomes(rs, current));
  const tuned = rs.map((r) => ({ ...r, corrected: true }));
  table("corrigido: score", scoreOutcomes(tuned, current));
  table("corrigido: clear", lampOutcomes(tuned, current));
  const uc = rs.filter((r) => r.pbScore >= UC_MIN_SCORE && rank(r.pbLamp) < rank("ULTIMATE CHAIN"));
  const hits = uc.filter((r) => rank(r.bestLamp) >= rank("ULTIMATE CHAIN")).length;
  const puc = everything.filter((r) => r.player === p && r.pbLamp !== "PERFECT ULTIMATE CHAIN");
  console.log(`  PUC: previstos ${puc.reduce((s, r) => s + r.pucChance, 0).toFixed(1)}, feitos ${puc.filter((r) => r.bestLamp === "PERFECT ULTIMATE CHAIN").length} (${puc.length})`);
  console.log(`  UC: previsto ${(uc.reduce((s, r) => s + r.ucChance, 0) / uc.length * 100).toFixed(1)}%, cumprido ${(hits / uc.length * 100).toFixed(1)}% (${uc.length})`);
  const left = everything.filter((r) => r.player === p && r.abandoned);
  if (left.length) table("abandonados", scoreOutcomes(left, current));
  const fresh = everything.filter((r) => r.player === p && r.pbY === null && !r.abandoned);
  table("novos: score", scoreOutcomes(fresh, current));
  table("novos: clear", lampOutcomes(fresh, current));
  // Com a correção pessoal, aprendida só com as sessões anteriores.
  const corrected = fresh.map((r) => ({ ...r, expected: r.fresh.mu, sigma: r.fresh.sigma, finish: r.fresh.finish }));
  table("corrigido: score", scoreOutcomes(corrected, current));
  table("corrigido: clear", lampOutcomes(corrected, current));
}

if (process.argv[2] === "grid") {
  const grid = [0, 0.15, 0.3, 0.4, 0.5, 0.6, 0.7, 0.85].flatMap((weight) => [-0.1, 0, 0.1, 0.2, 0.3, 0.4, 0.5].flatMap((shift) =>
    [0.6, 0.8, 1, 1.2, 1.4].map((sigma) => ({ weight, shift, sigma, lamp: 1 }))));
  const fit = (rs: Replay[]) => {
    const names = [...new Set(rs.map((r) => r.player))];
    // Cada jogador pesa o mesmo, tenha muitas ou poucas plays.
    const loss = (q: Params) => names.reduce((s, n) => s + logLoss(scoreOutcomes(rs.filter((r) => r.player === n), q)), 0);
    const best = grid.map((q) => ({ q, l: loss(q) })).sort((a, b) => a.l - b.l)[0]!.q;
    const lampLoss = (q: Params) => names.reduce((s, n) => s + logLoss(lampOutcomes(rs.filter((r) => r.player === n), q)), 0);
    return [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((lamp) => ({ q: { ...best, lamp }, l: lampLoss({ ...best, lamp }) })).sort((a, b) => a.l - b.l)[0]!.q;
  };
  for (const p of players) {
    const q = fit(all.filter((r) => r.player !== p));
    console.log(`Sem ${p}: ${JSON.stringify(q)}`);
    table("score", scoreOutcomes(all.filter((r) => r.player === p), q));
    table("clear", lampOutcomes(all.filter((r) => r.player === p), q));
  }
  console.log(`Todos: ${JSON.stringify(fit(all))}`);
  for (const [a, b] of [[0, 7], [7, 30], [30, 90], [90, 999]] as const) table(`PB ${a}-${b} dias`, scoreOutcomes(all.filter((r) => r.ageDays >= a && r.ageDays < b), fit(all)));
}
