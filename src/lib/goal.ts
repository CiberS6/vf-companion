import { MAX_REACH } from "../config.ts";
import { predict, predictCombo, scoreProbability } from "./model.ts";
import type { BestPlay } from "./recommend.ts";
import type { ChartFeatures, ChartIndex, PlayerModel, Sample } from "./model.ts";
import { atLeastCombo, comboChance, isCombo, isRealPb, failedTries, jointProbability, knownOf, lampChanceFor, lampProbability, LAMPS, difficultyOf, meterFor, meterOf } from "./recommend.ts";
import type { Meter } from "./recommend.ts";
import type { ChartEntry, Lamp } from "./types.ts";
import { B50_SIZE, chartVolforce, nextGradeAt, sumVolforce } from "./volforce.ts";
import type { RatedPb, VolforceSummary } from "./volforce.ts";

export const MAX_SCORE = 10_000_000;
const rank = (lamp: Lamp) => LAMPS.indexOf(lamp);

export type GoalError = "invalid-score" | "puc-needs-max-score";

/** Verifica um objetivo escrito pelo jogador. Um score de 10M é sempre PUC, e só esse. */
export function checkGoal(score: number, lamp: Lamp): GoalError | null {
  if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE) return "invalid-score";
  if (lamp === "PERFECT ULTIMATE CHAIN" && score !== MAX_SCORE) return "puc-needs-max-score";
  return null;
}

export interface GoalResult {
  current: RatedPb | null;
  /** O que ficaria registado: o melhor score e o melhor lamp entre o PB e o objetivo. */
  score: number;
  lamp: Lamp;
  vf: number;
  /** Quanto sobe o volforce total. 0 se não entrar no B50 ou não melhorar. */
  gain: number;
  newTotal: number;
  inB50: boolean;
  /** Já feito: score e lamp iguais ou piores do que o PB. */
  alreadyDone: boolean;
  /** null quando não há base para estimar: poucos PBs ou chart muito acima do jogador. */
  probability: number | null;
  meter: Meter | null;
  /** Porque não há estimativa: mapa muito acima do nível, ou poucos PBs. */
  noEstimate: "far" | "few" | null;
  /** Sem estimativa, o mínimo que se sabe: é pelo menos tão difícil como isto. null se não se souber nada. */
  minDifficulty: number | null;
  /** Tentativas boas mas sem o clear, quando só falta o clear e se conhecem todas. */
  failed: number;
}

function goalProbability(
  features: ChartFeatures, maxChain: number | null, current: RatedPb | null, score: number, lamp: Lamp,
  model: PlayerModel | null, samples: Sample[], attempts: readonly BestPlay[] | null,
): number | null {
  const nowScore = current?.pb.scoreData.score ?? 0;
  const needsScore = score > nowScore;
  const needsLamp = rank(lamp) > (current ? rank(current.pb.scoreData.lamp) : 0);
  if (!needsScore && !needsLamp) return 1;
  if (!model) return null;
  if (!isRealPb(current?.pb.scoreData.score) && features.d > model.experience + MAX_REACH) return null;
  const recent = knownOf(model, current?.pb);
  const known = recent && attempts ? { ...recent, recent: attempts, all: true } : recent;
  const near = (s: number, l: Lamp) => lampProbability(samples, features.d, s, l);
  if (needsLamp && isCombo(lamp)) return comboChance(model, near, features, maxChain, known, score, lamp);
  const { mu, sigma, finish } = predict(model, features, current ? nowScore : null);
  const p = jointProbability(
    score, nowScore, mu, sigma, needsLamp ? (s) => lampChanceFor((l) => near(s, l), s, lamp, known, { ...features, fit: model.newLamps, over: features.d - model.experience }) : null, finish);
  return p === null ? null : atLeastCombo(model, near, features, maxChain, known, score, p);
}

/**
 * O mais fácil que o objetivo pode ser, quando não se consegue estimar: só a hipótese do score, sem contar
 * com o clear (a não ser UC e PUC), e como se o mapa estivesse no limite do que o modelo conhece. A hipótese real é igual ou menor.
 */
function easiestDifficulty(features: ChartFeatures, maxChain: number | null, current: RatedPb | null, score: number, lamp: Lamp, model: PlayerModel | null): number | null {
  const now = current?.pb.scoreData.score ?? null;
  if (!model || score <= (now ?? 0)) return null;
  const d = isRealPb(now ?? undefined) ? features.d : Math.min(features.d, model.experience + MAX_REACH);
  const { mu, sigma, finish } = predict(model, { ...features, d }, now);
  const difficulty = difficultyOf(isCombo(lamp) ? predictCombo(model, { ...features, d }, now, lamp, score, maxChain) : scoreProbability(score, mu, sigma, finish));
  return meterFor(difficulty) === 1 ? null : difficulty;
}

/**
 * Calcula o efeito de um score e lamp escolhidos pelo jogador em qualquer chart.
 * `attempts` são todas as tentativas dele no mapa; sem elas, contam só as das últimas sessões.
 */
export function evaluateGoal(
  chart: ChartEntry, goalScore: number, goalLamp: Lamp,
  summary: VolforceSummary, index: ChartIndex, model: PlayerModel | null, samples: Sample[],
  attempts: readonly BestPlay[] | null = null,
): GoalResult {
  const error = checkGoal(goalScore, goalLamp);
  if (error) throw new RangeError(error);
  const current = summary.rated.find((r) => r.pb.chartID === chart.chartID) ?? null;
  const wantedLamp: Lamp = goalScore === MAX_SCORE ? "PERFECT ULTIMATE CHAIN" : goalLamp;
  const score = Math.max(goalScore, current?.pb.scoreData.score ?? 0);
  const lamp = current && rank(current.pb.scoreData.lamp) > rank(wantedLamp) ? current.pb.scoreData.lamp : wantedLamp;
  const vf = chartVolforce(current?.chart.levelNum ?? chart.levelNum, score, lamp);

  const others = summary.rated.filter((r) => r !== current).map((r) => r.vf);
  const newTotal = sumVolforce([...others, vf].sort((a, b) => b - a).slice(0, B50_SIZE));
  const features = index.features.get(chart.chartID)!;
  const probability = goalProbability(features, chart.maxChain, current, score, lamp, model, samples, attempts);
  return {
    current, score, lamp, vf, newTotal,
    gain: Math.round((newTotal - summary.total) * 1000) / 1000,
    inB50: others.filter((v) => v >= vf).length < B50_SIZE,
    alreadyDone: !!current && score === current.pb.scoreData.score && lamp === current.pb.scoreData.lamp,
    probability,
    meter: probability === null ? null : meterOf(probability),
    noEstimate: probability !== null ? null
      : model && !isRealPb(current?.pb.scoreData.score) && features.d > model.experience + MAX_REACH ? "far" : "few",
    failed: attempts && current && score === current.pb.scoreData.score && (lamp === "MAXXIVE CLEAR" || lamp === "EXCESSIVE CLEAR")
      ? failedTries({ ...current.pb.scoreData, recent: attempts }, lamp) : 0,
    minDifficulty: probability === null ? easiestDifficulty(features, chart.maxChain, current, score, lamp, model) : null,
  };
}

/** Por onde começar num mapa: o objetivo recomendado ou o passo a seguir ao recorde, para se ver logo a dificuldade. */
export function nextGoal(best: { score: number; lamp: Lamp } | undefined, suggested?: { score: number; lamp: Lamp }): { score: number; lamp: Lamp } {
  if (suggested) return { score: suggested.score, lamp: suggested.lamp };
  if (!best || best.score < 1_000_000) return { score: 9_800_000, lamp: "EXCESSIVE CLEAR" };
  // Um mapa que ainda não passou: primeiro passá-lo, e só depois o score.
  if (best.lamp === "FAILED") return { score: Math.max(best.score, 9_000_000), lamp: "CLEAR" };
  if (best.score === MAX_SCORE) return { score: best.score, lamp: best.lamp };
  // A menos de 10 000 pontos do perfeito, o que falta é o UC ou o PUC.
  if (best.score >= MAX_SCORE - 10_000) return best.lamp === "ULTIMATE CHAIN" ? { score: MAX_SCORE, lamp: "PERFECT ULTIMATE CHAIN" } : { score: best.score, lamp: "ULTIMATE CHAIN" };
  return { score: nextGradeAt(best.score) ?? (Math.floor(best.score / 10_000) + 1) * 10_000, lamp: best.lamp };
}

export const TABLE_LAMPS = ["CLEAR", "EXCESSIVE CLEAR", "MAXXIVE CLEAR", "ULTIMATE CHAIN"] as const satisfies readonly Lamp[];
const TABLE_SCORES = [9_300_000, 9_500_000, 9_700_000, 9_800_000, 9_900_000, 9_950_000, 9_980_000];
const TABLE_ROWS = 5;

export interface GoalCell {
  score: number;
  lamp: Lamp;
  gain: number;
  /** null quando não há base para estimar. */
  probability: number | null;
  /** Sem estimativa, o mínimo que se sabe da dificuldade. */
  atLeast: number | null;
  done: boolean;
}
export interface GoalTable {
  /** Uma linha por score, com um clear por coluna. A primeira é o score que o jogador já tem, se tiver um a sério. */
  rows: { score: number; now: boolean; cells: GoalCell[] }[];
  puc: GoalCell;
  /** O que rende mais, contando com a hipótese. null se nada der ganho. */
  best: GoalCell | null;
}

type Evaluate = (score: number, lamp: Lamp) => GoalResult;
const cellOf = (evaluate: Evaluate, score: number, lamp: Lamp): GoalCell => {
  const g = evaluate(score, lamp);
  return { score, lamp, gain: g.gain, probability: g.probability, atLeast: g.minDifficulty, done: g.alreadyDone };
};

/** Os objetivos possíveis num mapa, lado a lado. */
export function goalTable(evaluate: Evaluate, now: { score: number; lamp: Lamp } | undefined): GoalTable {
  const real = isRealPb(now?.score) ? now!.score : 0;
  const above = TABLE_SCORES.filter((s) => s > real);
  // Num mapa novo, os scores mais baixos quase nunca interessam.
  const scores = [...(real && real < MAX_SCORE ? [real] : []), ...above.slice(real ? 0 : -TABLE_ROWS).slice(0, TABLE_ROWS)];
  const rows = scores.map((score) => ({ score, now: score === real, cells: TABLE_LAMPS.map((lamp) => cellOf(evaluate, score, lamp)) }))
    .filter((r) => !r.cells.every((c) => c.done));
  const puc = cellOf(evaluate, MAX_SCORE, "PERFECT ULTIMATE CHAIN");
  const value = (c: GoalCell) => c.gain * (c.probability ?? 0);
  const best = [...rows.flatMap((r) => r.cells), puc].reduce((a, b) => (value(b) > value(a) ? b : a));
  return { rows, puc, best: value(best) > 0 ? best : null };
}

/**
 * O objetivo mais fácil que dá pelo menos este ganho. Para cada clear basta ver o score mais baixo que chega,
 * de 10 000 em 10 000 pontos: os mais altos são sempre mais difíceis.
 */
export function easiestForGain(evaluate: Evaluate, gainOf: (score: number, lamp: Lamp) => number, now: { score: number; lamp: Lamp } | undefined, wanted: number): GoalCell | null {
  const from = now?.score ?? 0;
  const enough = (score: number, lamp: Lamp) => gainOf(score, lamp) >= wanted - 1e-9;
  const cells = TABLE_LAMPS.filter((l) => !now || rank(l) >= rank(now.lamp)).flatMap((lamp): GoalCell[] => {
    if (from && enough(from, lamp)) return [cellOf(evaluate, from, lamp)];
    let low = Math.max(Math.floor(from / 10_000), 800);
    let high = 999;
    if (low >= high || !enough(high * 10_000, lamp)) return [];
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (enough(mid * 10_000, lamp)) high = mid; else low = mid;
    }
    return [cellOf(evaluate, high * 10_000, lamp)];
  });
  if (enough(MAX_SCORE, "PERFECT ULTIMATE CHAIN")) cells.push(cellOf(evaluate, MAX_SCORE, "PERFECT ULTIMATE CHAIN"));
  // Em caso de empate, ou sem estimativa, fica o clear mais fácil.
  return cells.length ? cells.reduce((a, b) => ((b.probability ?? 0) > (a.probability ?? 0) ? b : a)) : null;
}

/** Quanto sobe o total com um resultado neste mapa, sem calcular a hipótese. */
export function gainFor(chart: ChartEntry, summary: VolforceSummary): (score: number, lamp: Lamp) => number {
  const current = summary.rated.find((r) => r.pb.chartID === chart.chartID);
  const base = current && summary.b50.includes(current) ? current.vf : summary.floor;
  const now = current?.pb.scoreData;
  // Tal como em evaluateGoal, o que já existe nunca se perde.
  return (score, lamp) => {
    const vf = chartVolforce(current?.chart.levelNum ?? chart.levelNum, Math.max(score, now?.score ?? 0), now && rank(now.lamp) > rank(lamp) ? now.lamp : lamp);
    return Math.max(0, Math.round((vf - base) * 1000) / 1000);
  };
}
