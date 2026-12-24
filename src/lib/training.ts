import { TRAINING_MIN_Z, TRAINING_RANGE, TRAINING_STEPS } from "../config.ts";
import { expectedLnError, predict } from "./model.ts";
import type { ChartIndex, PlayerModel } from "./model.ts";
import type { GameRadar } from "./gameRadar.ts";
import { relativeSkills } from "./skills.ts";
import { RADAR_KEYS } from "./types.ts";
import type { ChartEntry, Radar } from "./types.ts";
import type { RatedPb } from "./volforce.ts";

export interface TrainingStep {
  chart: ChartEntry;
  current: RatedPb | null;
  /** Score normal deste jogador num mapa assim. */
  expected: number;
}

/** A skill a treinar por omissão: a mais fraca face ao nível ou, sem PBs que cheguem, a mais baixa do radar. */
export function weakestSkill(model: PlayerModel | null, radar: GameRadar): keyof Radar {
  const values = model?.skills ? relativeSkills(model.skills) : RADAR_KEYS.map((k) => radar.values[k]);
  return RADAR_KEYS[values.indexOf(Math.min(...values))]!;
}

/**
 * Escada de mapas para treinar um atributo: espalhados pela dificuldade, com os que mais
 * se destacam nesse atributo e menos nos outros. `page` dá os seguintes.
 */
export function trainingLadder(
  skill: keyof Radar, rated: RatedPb[], index: ChartIndex, model: PlayerModel, hidden: ReadonlySet<string>, page = 0,
): TrainingStep[] {
  const k = RADAR_KEYS.indexOf(skill);
  const pbs = new Map(rated.map((r) => [r.pb.chartID, r]));
  const [from, to] = TRAINING_RANGE;
  const width = (to - from) / TRAINING_STEPS;
  const steps: { chart: ChartEntry; d: number; focus: number }[][] = Array.from({ length: TRAINING_STEPS }, () => []);
  for (const chart of index.charts) {
    const { d, z } = index.features.get(chart.chartID)!;
    const step = Math.floor((d - model.experience - from) / width + 1e-9);
    if (!z || hidden.has(chart.chartID) || !steps[step] || z[k]! < TRAINING_MIN_Z) continue;
    const others = z.reduce((s, x, i) => (i === k ? s : s + Math.max(0, x)), 0) / (z.length - 1);
    steps[step].push({ chart, d, focus: z[k]! - others });
  }
  for (const list of steps) list.sort((a, b) => b.focus - a.focus);
  // Um de cada degrau à vez: se um degrau não tiver mapas, os outros dão mais.
  const order = Array.from({ length: Math.max(...steps.map((s) => s.length)) }, (_, turn) => steps.flatMap((s) => s[turn] ?? [])).flat();
  return order.slice(page * TRAINING_STEPS, (page + 1) * TRAINING_STEPS)
    .sort((a, b) => a.d - b.d || a.chart.levelNum - b.chart.levelNum)
    .map(({ chart }) => {
      const features = index.features.get(chart.chartID)!;
      const mu = pbs.has(chart.chartID) ? expectedLnError(model, features) : predict(model, features, null).mu;
      // Arredonda para baixo: o esperado nunca é um PUC.
      const expected = Math.max(0, Math.floor((10_000_000 - Math.exp(mu)) / 10_000) * 10_000);
      return { chart, current: pbs.get(chart.chartID) ?? null, expected };
    });
}
