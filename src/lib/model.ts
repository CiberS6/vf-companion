import {
  DEFAULT_TIER_OFFSET, EXPERIENCE_RANK, EXTRAPOLATION_SLOPE, FIT_WINDOW, MIN_ERROR, MIN_FIT_SCORE, MIN_SLOPE, PB_WEIGHT,
  PUC_NEARS, PUC_STEEPNESS, SIGMA_MAX, SIGMA_MIN, SLOPE_PRIOR, SLOPE_PRIOR_WEIGHT, TIER_CAP, TOP_SHIFT, TOP_SIGMA, UC_NEARS, UC_STEEPNESS, USUAL_CHAIN, HIGH_LEVEL, HIGH_LEVEL_NEW, NEW_LAMP, NEW_LAMP_CENTRE, NEW_LAMP_HIGH, NEW_LAMP_SPAN,
} from "../config.ts";
import { fitSkills, radarZScores, skillEffect } from "./skills.ts";
import type { SkillFit } from "./skills.ts";
import type { ClearTraits, ApiChart, ChartEntry, Lamp, PB } from "./types.ts";
import type { VolforceSummary } from "./volforce.ts";

export function median(values: number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export const lnError = (score: number) => Math.log(Math.max(MIN_ERROR, 10_000_000 - score));

/** Φ, a normal acumulada (aproximação de Abramowitz-Stegun 7.1.26, erro < 1e-7). */
export function normalCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-z * z);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Inversa da normal acumulada, entre -4 e 4. */
export function normalQuantile(p: number): number {
  let low = -4;
  let high = 4;
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2;
    if (normalCdf(mid) < p) low = mid; else high = mid;
  }
  return (low + high) / 2;
}

/** Dificuldade e radar normalizado de cada chart. Só depende do charts.json, não do jogador. */
export interface ChartFeatures {
  /** Nível do mapa, sem contar com a lista de S. */
  level: number;
  d: number;
  z: number[] | null;
  clears?: ClearTraits | null;
}

export interface ChartIndex {
  charts: ChartEntry[];
  features: Map<string, ChartFeatures>;
  difficultyOf: (levelNum: number, sTier: number | null | undefined) => number;
}

export function buildChartIndex(charts: ChartEntry[]): ChartIndex {
  const tiers = new Map<number, number[]>();
  for (const c of charts) {
    if (c.sTier === null) continue;
    const list = tiers.get(c.levelNum);
    if (list) list.push(c.sTier);
    else tiers.set(c.levelNum, [c.sTier]);
  }
  // No topo da lista de S, quem distingue os mapas é o nível.
  const uncapped = (levelNum: number, tier: number) => (tier >= TIER_CAP ? Math.max(tier, levelNum) : tier);
  const medians = new Map([...tiers].map(([level, values]) => [level, median(values)]));
  const difficultyOf: ChartIndex["difficultyOf"] = (levelNum, sTier) =>
    uncapped(levelNum, sTier ?? medians.get(levelNum) ?? levelNum + DEFAULT_TIER_OFFSET);
  const z = radarZScores(charts);
  const features = new Map(
    charts.map((c) => [c.chartID, { level: c.levelNum, d: difficultyOf(c.levelNum, c.sTier), z: z.get(c.chartID) ?? null, clears: c.clears ?? null }]),
  );
  return { charts, features, difficultyOf };
}

export function featuresOf(index: ChartIndex, chart: ApiChart): ChartFeatures {
  return index.features.get(chart.chartID)
    ?? { level: chart.levelNum, d: index.difficultyOf(chart.levelNum, chart.data.sTier?.value), z: null };
}

export interface Sample extends ChartFeatures {
  pb: PB;
  /** ln(10M - score) */
  y: number;
}

/** PBs usados para ajustar o modelo. Não são só os melhores, para não o tornar otimista. */
export function fitSamples({ rated, b50 }: VolforceSummary, index: ChartIndex): Sample[] {
  const top = Math.max(...b50.map((r) => featuresOf(index, r.chart).d));
  return rated
    .map((r) => ({ pb: r.pb, y: lnError(r.pb.scoreData.score), ...featuresOf(index, r.chart) }))
    .filter((s) => s.pb.scoreData.score >= MIN_FIT_SCORE && s.d >= top - FIT_WINDOW);
}

export interface PlayerModel {
  a: number;
  b: number;
  sigma: number;
  count: number;
  /** Dificuldade até onde há experiência suficiente para confiar na reta. */
  experience: number;
  /** O mesmo do lado fácil: abaixo disto não há mapas que cheguem para comparar. */
  easiest: number;
  /** null com poucos PBs. */
  skills: SkillFit | null;
  /** Se as skills entram nas previsões ou são só informação. */
  skillsInPredictions: boolean;
  /** Correção para mapas nunca jogados; null enquanto não se leram as sessões. */
  fresh?: FreshFit | null;
  /** O mesmo para os mapas já jogados. */
  replays?: ReplayFit | null;
  /** Se o jogador faz mais ou menos UC e PUC do que os nears fariam supor. */
  combos?: ComboFit | null;
  /** Se o jogador faz mais ou menos EXCESSIVE e MAXXIVE em mapas novos do que os recordes fariam supor. Soma-se ao logaritmo de p / (1 - p). */
  newLamps?: NewLampFit | null;
  /** As plays das últimas sessões em cada mapa. */
  recent?: ReadonlyMap<string, readonly { score: number; lamp: Lamp }[]>;
}

export type NewLampFit = Record<keyof typeof NEW_LAMP, { shift: number; slope: number }>;
/** Hipótese nos PBs parecidos, em logaritmo de p / (1 - p), com o peso e a correção de nível de cada clear. */
export const newLampBase = (lamp: keyof NewLampFit, p: number, { level, clears }: Pick<ChartFeatures, "level" | "clears">) =>
  Math.log(p / (1 - p)) * NEW_LAMP[lamp].near + NEW_LAMP[lamp].high * Math.max(0, Math.min(NEW_LAMP_HIGH.to, level) - NEW_LAMP_HIGH.from)
  + NEW_LAMP[lamp].errors * (clears?.errors ?? 0);
export const newLampLevel = (level: number) => Math.max(-NEW_LAMP_SPAN, Math.min(NEW_LAMP_SPAN, level - NEW_LAMP_CENTRE));

/** Quanto somar ao logaritmo da razão p / (1 - p). Positivo = faz mais do que o previsto. */
export type ComboFit = Record<ComboLamp, { fresh: number; replay: number }>;

/** Como correm ao jogador os mapas novos, face ao modelo e em desvios padrão. */
/** Positivo = pior do que o modelo previa. */
export interface ReplayFit {
  shift: number;
  count: number;
}

export interface FreshFit {
  /** Positivo = pior do que o modelo previa. */
  shift: number;
  /** Quanto variam: 1 = tanto como os recordes. */
  spread: number;
  /** Fração dos mapas novos que não larga a meio. */
  finish: number;
  count: number;
}

export function fitLine(samples: { d: number; y: number }[]): { a: number; b: number } {
  const n = samples.length;
  if (!n) throw new Error("Sem PBs para ajustar o modelo");
  const meanD = samples.reduce((s, p) => s + p.d, 0) / n;
  const meanY = samples.reduce((s, p) => s + p.y, 0) / n;
  let sxx = SLOPE_PRIOR_WEIGHT;
  let sxy = SLOPE_PRIOR_WEIGHT * SLOPE_PRIOR;
  for (const p of samples) {
    sxx += (p.d - meanD) ** 2;
    sxy += (p.d - meanD) * (p.y - meanY);
  }
  const b = Math.max(MIN_SLOPE, sxy / sxx);
  return { a: meanY - b * meanD, b };
}

export function robustSigma(residuals: number[]): number {
  const center = median(residuals);
  const mad = median(residuals.map((r) => Math.abs(r - center)));
  return Math.min(SIGMA_MAX, Math.max(SIGMA_MIN, 1.4826 * mad));
}

export function fitModel(samples: Sample[], skillsInPredictions: boolean): PlayerModel {
  const { a, b } = fitLine(samples);
  const skills = fitSkills(samples.map((s) => ({ z: s.z, r: a + b * s.d - s.y })));
  const hardest = samples.map((s) => s.d).sort((x, y) => y - x);
  const experience = hardest[Math.min(EXPERIENCE_RANK, hardest.length) - 1]!;
  const easiest = hardest[Math.max(0, hardest.length - EXPERIENCE_RANK)]!;
  const model = { a, b, experience, easiest, sigma: 1, count: samples.length, skills, skillsInPredictions };
  return { ...model, sigma: robustSigma(samples.map((s) => s.y - expectedLnError(model, s))) };
}

/** ln(erro) esperado num chart, sem olhar para o PB. */
export function expectedLnError(model: PlayerModel, { d, z }: ChartFeatures): number {
  const beyond = Math.max(0, d - model.experience);
  const base = model.a + model.b * d + beyond * Math.max(0, EXTRAPOLATION_SLOPE - model.b);
  return model.skillsInPredictions && model.skills ? base - skillEffect(model.skills, z) : base;
}

export function predictLnError(model: PlayerModel, features: ChartFeatures, pbScore: number | null): number {
  const expected = expectedLnError(model, features);
  return pbScore === null || pbScore < MIN_FIT_SCORE ? expected : PB_WEIGHT * lnError(pbScore) + (1 - PB_WEIGHT) * expected;
}

/** `finish` é a hipótese de não largar o mapa a meio: multiplica a de qualquer score. */
export interface Prediction { mu: number; sigma: number; finish: number }

/** Previsão para a próxima sessão. Conta com a correção pessoal e, num mapa já jogado, com o topo do jogador. */
export function predict(model: PlayerModel, features: ChartFeatures, pbScore: number | null): Prediction {
  const mu = predictLnError(model, features, pbScore);
  const { sigma, fresh } = model;
  const high = Math.max(0, Math.min(1, (features.level - HIGH_LEVEL.from) / (HIGH_LEVEL.full - HIGH_LEVEL.from)));
  if (pbScore !== null && pbScore >= MIN_FIT_SCORE) {
    const top = Math.max(0, Math.min(1, features.d - model.experience + 1));
    const spread = sigma * (1 - top * (1 - TOP_SIGMA)) * (1 - high * (1 - HIGH_LEVEL.sigma));
    return { mu: mu + (top * TOP_SHIFT + high * HIGH_LEVEL.shift) * sigma + (model.replays?.shift ?? 0) * spread, sigma: spread, finish: 1 };
  }
  const spread = sigma * (1 - high * (1 - HIGH_LEVEL_NEW.sigma));
  const start = mu + high * HIGH_LEVEL_NEW.shift * sigma;
  return fresh ? { mu: start + fresh.shift * spread, sigma: spread * fresh.spread, finish: fresh.finish } : { mu: start, sigma: spread, finish: 1 };
}

export const scoreProbability = (target: number, mu: number, sigma: number, finish = 1) =>
  finish * normalCdf((lnError(target) - mu) / sigma);

export type ComboLamp = "ULTIMATE CHAIN" | "PERFECT ULTIMATE CHAIN";

/** Pontos que custa um near neste mapa. */
export const nearCost = (maxChain: number | null) => 5_000_000 / (maxChain ?? USUAL_CHAIN);
/** Hipótese de um score com tantos nears a menos ser UC. Igual nos três jogadores com que foi medida. */
export const ucShare = (nears: number) => 1 / (1 + (nears / UC_NEARS) ** UC_STEEPNESS);
export const pucShare = (nears: number) => Math.min(ucShare(nears), 1 / (1 + (nears / PUC_NEARS) ** PUC_STEEPNESS));

/** A curva normal de -4 a 4 desvios, já calculada. */
const NORMAL = Array.from({ length: 161 }, (_, i) => { const x = (i - 80) / 20; return { x, density: Math.exp((-x * x) / 2) }; });
const NORMAL_TOTAL = NORMAL.reduce((sum, { density }) => sum + density, 0);

/**
 * Hipótese de fazer UC ou PUC. Um near custa sempre o mesmo, por isso o score previsto diz quantos se
 * esperam: quanto menos, mais vezes é UC. `minScore` é o score que falta fazer ao mesmo tempo, se houver.
 */
export function comboProbability(
  lamp: ComboLamp, minScore: number | null, mu: number, sigma: number, maxChain: number | null,
): number {
  const puc = lamp === "PERFECT ULTIMATE CHAIN";
  const share = puc ? pucShare : ucShare;
  const cost = Math.log(nearCost(maxChain));
  const most = puc || minScore === null ? Infinity : lnError(minScore);
  let sum = 0;
  for (const { x, density } of NORMAL) {
    const error = mu + x * sigma;
    if (error <= most) sum += density * share(Math.exp(error - cost));
  }
  return sum / NORMAL_TOTAL;
}

/** Hipótese de UC ou PUC com a previsão do mapa e o que se sabe do jogador. */
export function predictCombo(
  model: PlayerModel, features: ChartFeatures, pbScore: number | null, lamp: ComboLamp, minScore: number | null, maxChain: number | null,
): number {
  const { mu, sigma, finish } = predict(model, features, pbScore);
  const p = finish * comboProbability(lamp, minScore, mu, sigma, maxChain);
  const shift = model.combos?.[lamp][pbScore !== null && pbScore >= MIN_FIT_SCORE ? "replay" : "fresh"] ?? 0;
  const odds = p * Math.exp(shift);
  const tuned = odds / (1 - p + odds);
  // No PUC o score já é o perfeito, e a hipótese dele não se tira da curva do score.
  return minScore === null || lamp === "PERFECT ULTIMATE CHAIN" ? tuned : Math.min(tuned, scoreProbability(minScore, mu, sigma, finish));
}
