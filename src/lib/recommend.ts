import {
  FINE_TARGETS, LAMP_NEIGHBOURS, MAX_REACH, DIFFICULTY_EVEN, DIFFICULTY_SPREAD, METER_LIMITS, MIN_FIT_SCORE, MIN_GAIN, MIN_LAMP_EVIDENCE, MIN_PROBABILITY, MIN_PROBABILITY_NEW,
  CLEAR_ONLY, CLEAR_ONLY_ALL, CLEAR_ONLY_REACH, LAMP_ONLY, LAMP_ONLY_HIGH, LAMP_ONLY_ALL, REPLAY_LAMP_FACTOR, SCORE_STEP, TARGET_SCORES, TRY_REACH, UC_MIN_SCORE,
} from "../config.ts";
import { newLampBase, newLampLevel, normalQuantile, predict, predictCombo, scoreProbability } from "./model.ts";
import type { ChartFeatures, ChartIndex, ComboLamp, NewLampFit, PlayerModel, Sample } from "./model.ts";
import { RADAR_KEYS } from "./types.ts";
import type { ChartEntry, Lamp, Radar, ScoreDetail } from "./types.ts";
import { chartVolforce } from "./volforce.ts";
import type { RatedPb, VolforceSummary } from "./volforce.ts";

export const LAMPS: readonly Lamp[] = [
  "FAILED", "CLEAR", "EXCESSIVE CLEAR", "MAXXIVE CLEAR", "ULTIMATE CHAIN", "PERFECT ULTIMATE CHAIN",
];
const MAXXIVE = LAMPS.indexOf("MAXXIVE CLEAR");
const UC = LAMPS.indexOf("ULTIMATE CHAIN");
const lampRank = (lamp: Lamp) => LAMPS.indexOf(lamp);

/** Dificuldade do objetivo para este jogador: 1 = muito fácil, 5 = muito difícil. */
export type Meter = 1 | 2 | 3 | 4 | 5;
export const METER_LABELS: Record<Meter, string> = {
  1: "Muito fácil", 2: "Fácil", 3: "Médio", 4: "Difícil", 5: "Muito difícil",
};

/** O que é preciso fazer: mapa nunca jogado, subir o score, melhorar o clear, ou os dois. */
export type GoalKind = "new" | "score" | "lamp" | "score+lamp";

export interface Recommendation {
  chart: ChartEntry;
  current: RatedPb | null;
  /** Se score e lamp já estão como no PB, esse campo não precisa de melhorar. */
  target: { score: number; lamp: Lamp; vf: number };
  needsScore: boolean;
  needsLamp: boolean;
  gain: number;
  probability: number;
  meter: Meter;
  kind: GoalKind;
  /** Os dois atributos que mais se destacam face aos charts de nível parecido. */
  topAttributes: (keyof Radar)[];
}

/** Dificuldade para o jogador, de 1.0 (certo) a 10.0 (menos de 1%), a partir da hipótese. */
export function difficultyOf(p: number): number {
  const raw = DIFFICULTY_EVEN - DIFFICULTY_SPREAD * normalQuantile(p);
  return Math.round(Math.min(10, Math.max(1, raw)) * 10) / 10;
}
/** O nome sai do número já arredondado, para o mesmo número nunca ter dois nomes. */
export function meterFor(difficulty: number): Meter {
  const i = METER_LIMITS.findIndex((max) => difficulty <= max);
  return (i < 0 ? 5 : i + 1) as Meter;
}
export const meterOf = (p: number): Meter => meterFor(difficultyOf(p));
/** Do número mais baixo ao mais alto de cada nível, para mostrar. */
export const meterRange = (meter: Meter): [number, number] =>
  [meter === 1 ? 1 : METER_LIMITS[meter - 2]! + 0.1, METER_LIMITS[meter - 1] ?? 10];

/**
 * Uma grade e o nível de um mapa nunca jogado onde tirá-la tem a mesma hipótese. Supõe um radar normal para o nível.
 * Usa a melhor grade que calhe nos níveis que o jogador joga: quem quase não tem S não percebe nada com "um S num 13".
 * null fora do que o modelo conhece.
 */
export function sameAs(p: number, model: PlayerModel): { grade: string; level: number } | null {
  for (const [score, grade] of COMPARED_GRADES) {
    const chance = (d: number) => {
      const { mu, sigma, finish } = predict(model, { level: d, d, z: RADAR_KEYS.map(() => 0) }, null);
      return scoreProbability(score, mu, sigma, finish);
    };
    let low = model.easiest;
    let high = Math.min(HARDEST_LEVEL, model.experience + MAX_REACH);
    // Mais difícil do que esta grade no topo do jogador: uma grade mais baixa ainda ficava mais longe.
    if (p < chance(high)) return null;
    if (p >= chance(low)) continue;
    for (let i = 0; i < 20; i++) {
      const mid = (low + high) / 2;
      if (chance(mid) > p) low = mid; else high = mid;
    }
    // Até ao 16 só há níveis inteiros, e a dificuldade deles é o nível mais 0.25.
    return { grade, level: low < 17 ? Math.round(low - 0.25) : Math.round(low * 10) / 10 };
  }
  return null;
}
const COMPARED_GRADES = [[9_900_000, "S"], [9_800_000, "AAA+"], [9_700_000, "AAA"], [9_500_000, "AA+"], [9_300_000, "AA"], [9_000_000, "A+"]] as const;
const HARDEST_LEVEL = 20.9;

/** As melhores de cada nível do medidor, para as fáceis não esconderem as difíceis nem o contrário. */
export function groupByMeter(recommendations: Recommendation[]): Record<Meter, Recommendation[]> {
  const groups: Record<Meter, Recommendation[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  for (const r of recommendations) groups[r.meter].push(r);
  return groups;
}

/** PBs por proximidade de dificuldade. Guardado, porque é pedido muitas vezes para o mesmo d. */
const nearestCache = new WeakMap<Sample[], Map<number, Sample[]>>();
function byDistance(samples: Sample[], d: number): Sample[] {
  let cache = nearestCache.get(samples);
  if (!cache) nearestCache.set(samples, (cache = new Map()));
  let sorted = cache.get(d);
  if (!sorted) cache.set(d, (sorted = [...samples].sort((a, b) => Math.abs(a.d - d) - Math.abs(b.d - d))));
  return sorted;
}

/**
 * Hipótese de ter pelo menos este lamp num chart onde se chega a este score.
 * Só olha para PBs que chegaram ao score: score e lamp andam ligados, e multiplicar
 * as duas probabilidades como se fossem independentes dá valores demasiado baixos.
 */
export function lampProbability(samples: Sample[], d: number, score: number, lamp: Lamp): number | null {
  let count = 0;
  let hits = 0;
  // Pedido milhares de vezes por jogador: para assim que tem os que precisa.
  for (const { pb: { scoreData } } of byDistance(samples, d)) {
    if (scoreData.score < score) continue;
    count++;
    if (lampRank(scoreData.lamp) >= lampRank(lamp)) hits++;
    if (count === LAMP_NEIGHBOURS) break;
  }
  return count < MIN_LAMP_EVIDENCE ? null : (hits + 1) / (count + 2);
}

/** Se o PB diz alguma coisa sobre o jogador. Muito baixo é quase sempre uma play abandonada. */
export const isRealPb = (score: number | null | undefined): score is number => (score ?? 0) >= MIN_FIT_SCORE;

/** O que o jogador já fez num mapa: o recorde e as plays das últimas sessões. */
export interface Known extends ScoreDetail {
  score: number;
  lamp: Lamp;
  recent?: readonly BestPlay[];
  /** `recent` tem todas as tentativas de sempre no mapa. */
  all?: boolean;
}
export interface BestPlay { score: number; lamp: Lamp }
export const knownOf = (model: PlayerModel, pb: RatedPb["pb"] | null | undefined): Known | null =>
  pb ? { ...pb.scoreData, recent: model.recent?.get(pb.chartID) } : null;

/** Plays quase tão boas como o recorde, mas sem este clear. As desistências não contam. */
export function failedTries({ score, recent = [] }: Known, lamp: Lamp): number {
  const far = 10_000_000 - (10_000_000 - score) * TRY_REACH;
  return recent.filter((x) => x.score >= far && lampRank(x.lamp) < lampRank(lamp)).length;
}

/** O que se sabe do mapa, a correção pessoal dos mapas novos e quanto o mapa está acima da experiência do jogador. */
export type LampChart = Pick<ChartFeatures, "level" | "clears"> & { fit?: NewLampFit | null; over?: number };

/** Quanto o MAXXIVE é mais difícil neste mapa do que os PBs parecidos dizem, em logaritmo. */
const highLevelCost = ({ level, clears }: LampChart): number =>
  LAMP_ONLY_HIGH.level * Math.max(0, Math.min(LAMP_ONLY_HIGH.span, level - LAMP_ONLY_HIGH.from))
  + (level >= LAMP_ONLY_HIGH.errorsFrom ? LAMP_ONLY_HIGH.errors * (clears?.errors ?? 0) : 0);
const lower = (p: number, cost: number): number => p / (p + (1 - p) * Math.exp(cost));

/**
 * Como `lampProbability`, mas para este jogador neste chart. Quem já o jogou e não tem o clear melhora-o menos
 * vezes, sobretudo com muitos errors no recorde ou se já o tentou há pouco tempo: há mapas onde a barra cai
 * mesmo com um bom score. `near` dá a hipótese nos PBs parecidos.
 */
export function lampChanceFor(near: (lamp: Lamp) => number | null, score: number, lamp: Lamp, known: Known | null, chart: LampChart | null = null): number | null {
  const p = near(lamp);
  if (p === null) return p;
  if (!known || !isRealPb(known.score)) {
    if (!chart?.fit || (lamp !== "MAXXIVE CLEAR" && lamp !== "EXCESSIVE CLEAR" && lamp !== "CLEAR")) return p;
    const { shift, slope } = chart.fit[lamp];
    const own = 1 / (1 + Math.exp(-(newLampBase(lamp, p, chart) + shift + slope * newLampLevel(chart.level))));
    if (lamp === "CLEAR") return own;
    // Um clear mais fácil nunca tem menos hipótese do que o mais difícil.
    const most = lampChanceFor(near, score, "CLEAR", known, chart) ?? 1;
    return Math.min(most, lamp === "MAXXIVE CLEAR" ? own : Math.max(own, lampChanceFor(near, score, "MAXXIVE CLEAR", known, chart) ?? 0));
  }
  // Quem já falhou a barra num mapa volta a falhá-la mais vezes do que os PBs parecidos fazem supor.
  if (lamp === "CLEAR") {
    const k = known.all ? CLEAR_ONLY_ALL : CLEAR_ONLY;
    const over = Math.max(0, Math.min(CLEAR_ONLY_REACH, chart?.over ?? 0));
    // Quem sobe o score até aqui passa o mapa tantas vezes como nos parecidos: cortar para metade era pessimista.
    const own = score > known.score ? p
      : 1 / (1 + Math.exp(-(k.base + k.near * Math.log(p / (1 - p)) - k.tries * Math.log(1 + failedTries(known, lamp)) - k.over * over)));
    return Math.max(own, lampChanceFor(near, score, "EXCESSIVE CLEAR", known, chart) ?? 0);
  }
  const errors = known.judgements?.miss;
  // Só foi medido para o score que já está feito; ao subir o score, a conta simples acertava mais.
  if (score > known.score || (lamp !== "MAXXIVE CLEAR" && lamp !== "EXCESSIVE CLEAR")) return p * REPLAY_LAMP_FACTOR;
  const hard = lamp === "MAXXIVE CLEAR" && chart ? highLevelCost(chart) : 0;
  if (typeof errors !== "number") return lower(p * REPLAY_LAMP_FACTOR, hard);
  const failed = failedTries(known, lamp);
  const k = (known.all ? LAMP_ONLY_ALL : LAMP_ONLY)[lamp];
  const own = 1 / (1 + Math.exp(-(k.base + k.near * Math.log(p / (1 - p)) - k.errors * Math.log(1 + errors) - k.tries * Math.log(1 + failed) + k.chart * (chart?.clears?.excessive ?? 0) - hard)));
  // Um clear mais fácil nunca tem menos hipótese do que o mais difícil.
  return lamp === "EXCESSIVE CLEAR" ? Math.max(own, lampChanceFor(near, score, "MAXXIVE CLEAR", known, chart) ?? 0) : own;
}

/** Os scores redondos do último mapa: `jointProbability` percorre-os todos para cada objetivo dele. */
const steps = { mu: NaN, sigma: NaN, chances: [] as (number | undefined)[] };
function scoreChance(score: number, mu: number, sigma: number): number {
  if (score % SCORE_STEP) return scoreProbability(score, mu, sigma);
  if (steps.mu !== mu || steps.sigma !== sigma) { steps.mu = mu; steps.sigma = sigma; steps.chances = []; }
  return (steps.chances[score / SCORE_STEP] ??= scoreProbability(score, mu, sigma));
}

/**
 * Hipótese de chegar ao score e ao lamp. Chegar a um score mais alto com o mesmo lamp também
 * cumpre o objetivo, por isso o resultado nunca pode ser menor do que o de um objetivo mais difícil.
 * As estimativas do lamp têm ruído e nem sempre respeitam isso: aqui são ajustadas.
 */
export function jointProbability(
  score: number, nowScore: number, mu: number, sigma: number, lampChance: ((score: number) => number | null) | null, finish = 1,
): number | null {
  const at = (s: number) => (s > nowScore ? finish * scoreChance(s, mu, sigma) : 1);
  if (!lampChance) return at(score);
  const own = lampChance(score);
  if (own === null) return null;
  // Limite de baixo: o melhor dos objetivos mais difíceis.
  let lower = own * at(score);
  for (let s = (Math.floor(score / SCORE_STEP) + 1) * SCORE_STEP; s < 10_000_000; s += SCORE_STEP) {
    const pScore = at(s);
    if (pScore <= lower) break;
    const pLamp = lampChance(s);
    if (pLamp === null) break;
    lower = Math.max(lower, pScore * pLamp);
  }
  // Limite de cima: o pior dos objetivos mais fáceis.
  let upper = own * at(score);
  for (let s = Math.max(nowScore, LOWEST_TARGET); s < score; s = (Math.floor(s / SCORE_STEP) + 1) * SCORE_STEP) {
    upper = Math.min(upper, at(s) * (lampChance(s) ?? 1));
  }
  // O meio dos dois também nunca sobe com a dificuldade, e não puxa para nenhum dos lados.
  const middle = (lower + upper) / 2;
  // Fazer só o clear, com o score que já existe, tem uma conta própria. Subir também o score nunca é mais fácil.
  return isRealPb(nowScore) && score > nowScore ? Math.min(middle, jointProbability(nowScore, nowScore, mu, sigma, lampChance, finish) ?? 1) : middle;
}

export const isCombo = (lamp: Lamp): lamp is ComboLamp => lampRank(lamp) >= UC;

/**
 * Hipótese de UC ou PUC. Nunca passa da de fazer o mesmo score com MAXXIVE, contada pelos PBs parecidos: tirar
 * este limite, ou usar nele o MAXXIVE já corrigido para mapas novos, fazia prever pior.
 * `kept` guarda esse limite entre chamadas para o mesmo mapa ou para mapas com a mesma previsão.
 */
export function comboChance(
  model: PlayerModel, near: (score: number, lamp: Lamp) => number | null, features: ChartFeatures, maxChain: number | null,
  current: Known | null, score: number, lamp: ComboLamp, kept: Map<number, number | null> = new Map(),
): number {
  const now = current?.score ?? 0;
  const { mu, sigma, finish } = predict(model, features, current?.score ?? null);
  const puc = predictCombo(model, features, current?.score ?? null, "PERFECT ULTIMATE CHAIN", null, maxChain);
  if (current?.lamp === "ULTIMATE CHAIN") return puc;
  const uc = (at: number) => {
    const combo = predictCombo(model, features, current?.score ?? null, "ULTIMATE CHAIN", at > now ? at : null, maxChain);
    let easier = kept.get(at);
    // Sem PBs que cheguem a este score, vale o limite do mais alto que os tenha: senão pedir mais score parecia mais fácil.
    let base = Math.min(at, 9_999_999);
    while (easier === undefined && base > now && base > LOWEST_TARGET && near(base, "MAXXIVE CLEAR") === null) base = Math.max(now, base - SCORE_STEP);
    if (easier === undefined) kept.set(at, (easier = jointProbability(base, now, mu, sigma,
      lampRank(current?.lamp ?? "FAILED") < MAXXIVE ? (s) => lampChanceFor((l) => near(s, l), s, "MAXXIVE CLEAR", current) : null, finish)));
    return easier === null ? combo : Math.min(combo, easier);
  };
  const any = uc(now);
  // O PUC cumpre qualquer UC, tenha o score que tiver, e nenhum UC é mais fácil do que o que não pede score.
  const most = Math.min(puc, any);
  return lamp === "PERFECT ULTIMATE CHAIN" ? most : Math.max(most, score > now ? Math.min(any, uc(score)) : any);
}

/** O máximo que `comboChance` pode dar para UC, sem as contas dos clears: chega quase sempre para saber que não interessa. */
function comboLimit(model: PlayerModel, features: ChartFeatures, maxChain: number | null, current: Known | null): (score: number, enough: number) => number {
  const now = current?.score ?? null;
  const uc = (score: number | null) => predictCombo(model, features, now, "ULTIMATE CHAIN", score, maxChain);
  let puc: number | null = null;
  let any: number | null = null;
  return (score, enough) => {
    puc ??= predictCombo(model, features, now, "PERFECT ULTIMATE CHAIN", null, maxChain);
    if (current?.lamp === "ULTIMATE CHAIN") return puc;
    // Pedir também um score nunca dá mais: só vale a pena essa conta se esta passar do que já se tem.
    any ??= Math.max(puc, uc(null));
    return any <= enough || score <= (now ?? 0) ? any : Math.max(puc, uc(score));
  };
}

/**
 * Um UC ou PUC cumpre também os objetivos mais fáceis do mapa, por isso nenhum pode ter menos hipótese do que eles.
 * É daqui que vem boa parte da hipótese dos scores acima de 9.98M. `p` é a hipótese sem contar com isso.
 */
export const atLeastCombo = (
  model: PlayerModel, near: (score: number, lamp: Lamp) => number | null, features: ChartFeatures, maxChain: number | null, current: Known | null, score: number, p: number,
) => Math.max(p, comboChance(model, near, features, maxChain, current, score, "ULTIMATE CHAIN"));

const LOWEST_TARGET = Math.min(...TARGET_SCORES);

function topAttributes(z: number[] | null): (keyof Radar)[] {
  if (!z) return [];
  return RADAR_KEYS.map((key, k) => ({ key, z: z[k]! })).sort((a, b) => b.z - a.z).slice(0, 2).map((x) => x.key);
}

/** A mesma função para cada clear, sem repetir contas já feitas. */
function remember(chance: (score: number) => number | null, kept: Map<Lamp, (score: number) => number | null>, lamp: Lamp): (score: number) => number | null {
  let own = kept.get(lamp);
  if (!own) {
    const done = new Map<number, number | null>();
    kept.set(lamp, (own = (score) => {
      let p = done.get(score);
      if (p === undefined) done.set(score, (p = chance(score)));
      return p;
    }));
  }
  return own;
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** Que mapas e dificuldades servem quando não se exige que o objetivo dê volforce. */
export interface AnyGain { charts: readonly ChartEntry[]; meters: readonly Meter[] }

/**
 * Com `only`, melhora só o score ou só o clear de mapas já jogados. Com `free`, entram também mapas que não mexem no total:
 * o `gain` passa a ser quanto o próprio mapa melhora.
 */
export function recommend(
  summary: VolforceSummary, index: ChartIndex, model: PlayerModel, samples: Sample[], only: "score" | "lamp" | null = null, free: AnyGain | null = null,
): Recommendation[] {
  const targets = free ? [...TARGET_SCORES, ...FINE_TARGETS] : TARGET_SCORES;
  const pbs = new Map(summary.rated.map((r) => [r.pb.chartID, r]));
  const inB50 = new Set(summary.b50.map((r) => r.pb.chartID));
  // Pedido milhões de vezes: chaves em número, porque criar um texto de cada vez demorava segundos.
  const lampCache = new Map<number, Map<number, number | null>>();
  const nearAt = (d: number) => {
    let cache = lampCache.get(d);
    if (!cache) lampCache.set(d, (cache = new Map()));
    const known = cache;
    return (score: number, lamp: Lamp) => {
      const key = score * LAMPS.length + lampRank(lamp);
      let p = known.get(key);
      if (p === undefined) known.set(key, (p = lampProbability(samples, d, score, lamp)));
      return p;
    };
  };

  const jointCache = new Map<string, Record<"joints" | "easier", Map<number, number | null>>>();
  const out: Recommendation[] = [];
  for (const chart of free?.charts ?? index.charts) {
    const current = pbs.get(chart.chartID) ?? null;
    if (only && !current) continue;
    const level = current?.chart.levelNum ?? chart.levelNum;
    const baseline = free ? current?.vf ?? chartVolforce(level, LOWEST_TARGET, "CLEAR")
      : current && inB50.has(chart.chartID) ? current.vf : summary.floor;
    // Atalho: nem com o melhor objetivo possível este chart daria ganho.
    const bestScore = Math.max(current?.pb.scoreData.score ?? 0, ...targets);
    const bestLamp = LAMPS[Math.max(MAXXIVE, current ? lampRank(current.pb.scoreData.lamp) : 0)]!;
    if (round3(chartVolforce(level, bestScore, bestLamp) - baseline) < MIN_GAIN) continue;

    const features = index.features.get(chart.chartID)!;
    if (!isRealPb(current?.pb.scoreData.score) && features.d > model.experience + MAX_REACH) continue;
    const { mu, sigma, finish } = predict(model, features, current?.pb.scoreData.score ?? null);
    const near = nearAt(features.d);
    const known = knownOf(model, current?.pb);
    const nowScore = known?.score ?? 0;
    const nowLamp = current ? lampRank(current.pb.scoreData.lamp) : lampRank("FAILED");
    // UC e PUC nunca são objetivo aqui; quem já os tem mantém-nos.
    // Subir o score de um mapa que continua por passar não é objetivo.
    const lamps = LAMPS.filter((lamp, i) => lamp !== "FAILED" && (i === nowLamp || (i > nowLamp && i <= MAXXIVE))).reverse();

    // Cada objetivo percorre os mesmos scores: sem guardar as contas, um jogador com menos de 50 PBs esperava 20 segundos.
    const lampChart = { ...features, fit: model.newLamps, over: features.d - model.experience };
    const lampAt = (lamp: Lamp) => remember((s) => lampChanceFor((l) => near(s, l), s, lamp, known, lampChart), lampChances, lamp);
    const lampChances = new Map<Lamp, (score: number) => number | null>();
    const limitAt = comboLimit(model, features, chart.maxChain, known);
    // Mapas nunca jogados com a mesma previsão e o mesmo nível têm as mesmas hipóteses.
    const alike = current ? null : `${mu}|${sigma}|${features.d}|${level}|${features.clears?.errors ?? 0}`;
    const { joints, easier } = (alike !== null && jointCache.get(alike)) || { joints: new Map<number, number | null>(), easier: new Map<number, number | null>() };
    if (alike !== null) jointCache.set(alike, { joints, easier });

    const minProbability = current ? MIN_PROBABILITY : MIN_PROBABILITY_NEW;
    let best: Recommendation | null = null;
    // Do maior ganho para o menor: num mapa fácil o primeiro já ganha a todos, e os outros nem se calculam.
    for (const score of new Set([nowScore, ...targets.filter((t) => t > nowScore)].sort((x, y) => y - x))) {
      const pScore = score === nowScore ? 1 : scoreProbability(score, mu, sigma, finish);
      if (score === 0 || pScore < minProbability) continue;
      let combo: number | null = null;
      for (const lamp of lamps) {
        const needsLamp = lampRank(lamp) > nowLamp;
        const needsScore = score > nowScore;
        if ((!needsLamp && !needsScore) || (only === "score" && needsLamp) || (only === "lamp" && needsScore)) continue;
        const vf = chartVolforce(level, score, lamp);
        const gain = round3(vf - baseline);
        if (gain < MIN_GAIN) continue;
        // Já não chega ao melhor, nem que o clear fosse certo. Sem isto, quem tem poucos PBs esperava muito mais.
        if (best && gain * pScore <= best.gain * best.probability) continue;
        const key = score * LAMPS.length + lampRank(lamp);
        let joint = joints.get(key);
        if (joint === undefined) joints.set(key, (joint = jointProbability(score, nowScore, mu, sigma, needsLamp ? lampAt(lamp) : null, finish)));
        if (joint === null) continue;
        // Tal como em `atLeastCombo`. O UC é igual para todos os clears deste score.
        if (combo === null && limitAt(score, joint) > joint) combo ??= comboChance(model, near, features, chart.maxChain, known, score, "ULTIMATE CHAIN", easier);
        const probability = Math.max(joint, combo ?? 0);
        if (probability < minProbability || (free && !free.meters.includes(meterOf(probability)))) continue;
        if (best && gain * probability <= best.gain * best.probability) continue;
        best = {
          chart, current, target: { score, lamp, vf }, needsScore, needsLamp, gain, probability,
          meter: meterOf(probability),
          kind: !current ? "new" : needsScore && needsLamp ? "score+lamp" : needsScore ? "score" : "lamp",
          topAttributes: topAttributes(features.z),
        };
      }
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.gain * b.probability - a.gain * a.probability);
}

/** Mapas nunca jogados que, com 9.95M e MAXXIVE, passariam o último lugar do B50. */
export function countUnplayed(summary: VolforceSummary, index: ChartIndex): number {
  const played = new Set(summary.rated.map((r) => r.pb.chartID));
  return index.charts.filter((c) => !played.has(c.chartID) &&
    chartVolforce(c.levelNum, Math.max(...TARGET_SCORES), LAMPS[MAXXIVE]!) > summary.floor).length;
}

export interface UcRecommendation {
  current: RatedPb;
  vf: number;
  gain: number;
  probability: number;
}

/** Charts já com S onde só falta o UC. Fica numa lista à parte. Com `free`, também os que não mexem no total. */
export function recommendUc(summary: VolforceSummary, index: ChartIndex, model: PlayerModel, samples: Sample[], free: ((features: ChartFeatures) => boolean) | null = null): UcRecommendation[] {
  const inB50 = new Set(summary.b50.map((r) => r.pb.chartID));
  const chains = new Map(index.charts.map((c) => [c.chartID, c.maxChain]));
  return summary.rated.flatMap((current): UcRecommendation[] => {
    const { score, lamp } = current.pb.scoreData;
    const features = index.features.get(current.pb.chartID);
    if (!features || score < UC_MIN_SCORE || lampRank(lamp) >= UC || (free && !free(features))) return [];
    const vf = chartVolforce(current.chart.levelNum, score, LAMPS[UC]!);
    const gain = round3(vf - (free || inB50.has(current.pb.chartID) ? current.vf : summary.floor));
    if (gain < MIN_GAIN) return [];
    return [{ current, vf, gain, probability: comboChance(model, (s, l) => lampProbability(samples, features.d, s, l), features, chains.get(current.pb.chartID) ?? null, knownOf(model, current.pb), score, "ULTIMATE CHAIN") }];
  }).sort((a, b) => b.gain * b.probability - a.gain * a.probability);
}
