import { NEW_LAMP, NEW_LAMP_MIN_SCORE, NEW_LAMP_SLOPE_VARIANCE, NEW_LAMP_VARIANCE, COMBO_PRIOR, FRESH_CLIP, FRESH_PRIOR, FRESH_SHIFT_CLIP, FRESH_SHIFT_PRIOR, QUIT_PRIOR, RISING_PBS, RISING_SHIFT, MAX_REACH, MIN_FIT_SCORE, REPLAY_CLIP, REPLAY_PRIOR } from "../config.ts";
import { lnError, newLampBase, newLampLevel, predict, predictCombo } from "./model.ts";
import type { ChartIndex, ComboFit, ComboLamp, FreshFit, NewLampFit, PlayerModel, ReplayFit, Sample } from "./model.ts";
import { lampProbability } from "./recommend.ts";
import type { Lamp, PlaySession } from "./types.ts";

const LAMPS: Lamp[] = ["FAILED", "CLEAR", "EXCESSIVE CLEAR", "MAXXIVE CLEAR", "ULTIMATE CHAIN", "PERFECT ULTIMATE CHAIN"];
const clamp = (x: number, most: number) => Math.max(-most, Math.min(most, x));
const best = (a: Lamp, b: Lamp) => (LAMPS.indexOf(a) >= LAMPS.indexOf(b) ? a : b);

/** O melhor score e o melhor clear num mapa durante uma sessão. */
export interface SessionTry {
  chartID: string;
  score: number;
  lamp: Lamp;
  /** Recorde antes da sessão; falta se o mapa nunca tinha sido jogado. */
  before?: number;
  beforeLamp?: Lamp;
  /** Todas as plays da sessão neste mapa. */
  plays: { score: number; lamp: Lamp }[];
}

type BestTry = Omit<SessionTry, "plays">;

export function sessionTries({ scores, scoreInfo }: PlaySession): SessionTry[] {
  const before = new Map(scoreInfo.flatMap((i) => (i.previousPB ? [[i.scoreID, i.previousPB.scoreData] as const] : [])));
  const out = new Map<string, SessionTry>();
  for (const { chartID, scoreID, scoreData: { score, lamp } } of scores) {
    const old = out.get(chartID);
    const known = before.get(scoreID);
    out.set(chartID, {
      ...old, chartID, score: Math.max(score, old?.score ?? 0), lamp: old ? best(lamp, old.lamp) : lamp,
      plays: [...(old?.plays ?? []), { score, lamp }],
      ...(known && { before: known.score, beforeLamp: known.lamp }),
    });
  }
  return [...out.values()];
}

/**
 * O modelo vem dos recordes, que juntam muitas tentativas. Aqui mede-se quanto as primeiras sessões do
 * jogador ficam acima ou abaixo disso, em desvios padrão. Com poucos casos, fica perto de não corrigir nada.
 */
export function fitFresh(tries: readonly BestTry[], model: PlayerModel, index: ChartIndex): FreshFit | null {
  const plain = { ...model, fresh: null };
  let quits = 0;
  const off = tries.flatMap(({ chartID, score, before }) => {
    const features = index.features.get(chartID);
    if (before !== undefined || !features || features.d > model.experience + MAX_REACH) return [];
    if (score < MIN_FIT_SCORE) { quits++; return []; }
    const { mu, sigma } = predict(plain, features, null);
    return [(lnError(score) - mu) / sigma];
  });
  const count = off.length + quits;
  if (!count) return null;
  const mean = (clip: number, prior: number) => off.reduce((s, x) => s + clamp(x, clip), 0) / (off.length + prior);
  const middle = mean(FRESH_CLIP, FRESH_PRIOR);
  return {
    shift: mean(FRESH_SHIFT_CLIP, FRESH_SHIFT_PRIOR) - RISING_SHIFT * Math.max(0, 1 - model.count / RISING_PBS),
    spread: Math.sqrt((FRESH_PRIOR + off.reduce((s, x) => s + (clamp(x, FRESH_CLIP) - middle) ** 2, 0)) / (off.length + FRESH_PRIOR)),
    finish: 1 - (quits + QUIT_PRIOR.quits) / (count + QUIT_PRIOR.plays),
    count,
  };
}

/** O mesmo nos mapas já jogados: há jogadores que, ao repetir, fazem mais do que a previsão, e outros menos. */
export function fitReplays(tries: readonly BestTry[], model: PlayerModel, index: ChartIndex): ReplayFit | null {
  const plain = { ...model, replays: null };
  const off = tries.flatMap(({ chartID, score, before }) => {
    const features = index.features.get(chartID);
    // Uma desistência não diz nada sobre como ele joga: contá-la fazia parecer que repete pior do que repete.
    if (before === undefined || before < MIN_FIT_SCORE || score < MIN_FIT_SCORE || !features) return [];
    const { mu, sigma } = predict(plain, features, before);
    return [Math.max(-REPLAY_CLIP, Math.min(REPLAY_CLIP, (lnError(score) - mu) / sigma))];
  });
  return off.length ? { shift: off.reduce((s, x) => s + x, 0) / (off.length + REPLAY_PRIOR), count: off.length } : null;
}

/**
 * Compara os UC e PUC feitos com os previstos, em separado nos mapas novos e nos já jogados.
 * Só corrige a hipótese do clear: os scores já têm as correções acima, que `model` tem de trazer.
 */
export function fitCombos(tries: readonly BestTry[], model: PlayerModel, index: ChartIndex): ComboFit | null {
  if (!tries.length) return null;
  const plain = { ...model, combos: null };
  const chains = new Map(index.charts.map((c) => [c.chartID, c.maxChain]));
  const shiftOf = (goal: ComboLamp, replay: boolean) => {
    let done = COMBO_PRIOR;
    let expected = COMBO_PRIOR;
    for (const { chartID, lamp, before, beforeLamp } of tries) {
      const features = index.features.get(chartID);
      const known = before !== undefined && before >= MIN_FIT_SCORE;
      if (!features || known !== replay || (!known && features.d > model.experience + MAX_REACH)) continue;
      if (beforeLamp && best(beforeLamp, goal) === beforeLamp) continue;
      if (best(lamp, goal) === lamp) done++;
      expected += predictCombo(plain, features, before ?? null, goal, null, chains.get(chartID) ?? null);
    }
    return Math.log(done / expected);
  };
  const both = (goal: ComboLamp) => ({ fresh: shiftOf(goal, false), replay: shiftOf(goal, true) });
  return { "ULTIMATE CHAIN": both("ULTIMATE CHAIN"), "PERFECT ULTIMATE CHAIN": both("PERFECT ULTIMATE CHAIN") };
}

export function recentPlays(tries: readonly SessionTry[]): Map<string, SessionTry["plays"]> {
  const out = new Map<string, SessionTry["plays"]>();
  for (const { chartID, plays } of tries) out.set(chartID, [...(out.get(chartID) ?? []), ...plays]);
  return out;
}

/**
 * Os recordes juntam muitas tentativas, e o clear nem sempre sai logo na primeira sessão.
 * Procura o desvio que melhor explica os que saíram, dado o score feito, sem se afastar muito do ponto de
 * partida, que é igual para todos e fica sozinho quando não há sessões lidas. No
 * MAXXIVE esse desvio muda com o nível; nos outros isso não ajudou a prever.
 */
export function fitNewLamps(tries: readonly BestTry[], model: PlayerModel, index: ChartIndex, samples: Sample[]): NewLampFit {
  const fresh = tries.flatMap(({ chartID, score, lamp, before }) => {
    const features = index.features.get(chartID);
    return !features || (before ?? 0) >= MIN_FIT_SCORE || score < NEW_LAMP_MIN_SCORE || features.d > model.experience + MAX_REACH ? [] : [{ features, score, lamp }];
  });
  // Os recordes destes mapas já incluem estas plays: contá-los era responder à pergunta com a própria resposta.
  const own = new Set(tries.map((x) => x.chartID));
  const others = samples.filter((s) => !own.has(s.pb.chartID));
  const shiftOf = (goal: keyof NewLampFit) => {
    const cases = fresh.flatMap(({ features, score, lamp }) => {
      const p = lampProbability(others, features.d, score, goal);
      return p === null ? [] : [{ x: newLampLevel(features.level), at: newLampBase(goal, p, features), done: best(lamp, goal) === lamp ? 1 : 0 }];
    });
    const byLevel = goal === "MAXXIVE CLEAR";
    const { shift: middle, slope: start } = NEW_LAMP[goal];
    let shift: number = middle;
    let slope: number = start;
    // Newton a duas variáveis: o desvio e quanto ele muda por nível.
    for (let i = 0; i < 25; i++) {
      let gShift = -(shift - middle) / NEW_LAMP_VARIANCE, gSlope = -(slope - start) / NEW_LAMP_SLOPE_VARIANCE;
      let hShift = 1 / NEW_LAMP_VARIANCE, hSlope = 1 / NEW_LAMP_SLOPE_VARIANCE, both = 0;
      for (const { x, at, done } of cases) {
        const p = 1 / (1 + Math.exp(-(at + shift + slope * x)));
        const weight = p * (1 - p);
        gShift += done - p;
        hShift += weight;
        if (!byLevel) continue;
        gSlope += (done - p) * x;
        hSlope += weight * x * x;
        both += weight * x;
      }
      const det = hShift * hSlope - both * both;
      const step = (v: number) => Math.max(-1, Math.min(1, v));
      shift += step((gShift * hSlope - gSlope * both) / det);
      slope += step((gSlope * hShift - gShift * both) / det);
    }
    return { shift, slope };
  };
  return { CLEAR: shiftOf("CLEAR"), "EXCESSIVE CLEAR": shiftOf("EXCESSIVE CLEAR"), "MAXXIVE CLEAR": shiftOf("MAXXIVE CLEAR") };
}
