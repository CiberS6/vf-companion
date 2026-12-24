import { NEAR_GAP } from "../config.ts";
import { evaluateGoal } from "./goal.ts";
import type { GoalResult } from "./goal.ts";
import type { ChartIndex } from "./model.ts";
import type { Player } from "./player.ts";
import { LAMPS } from "./recommend.ts";
import type { ChartEntry } from "./types.ts";
import { nextGradeAt } from "./volforce.ts";
import type { RatedPb } from "./volforce.ts";

export interface NearMiss {
  chart: ChartEntry;
  current: RatedPb;
  goal: GoalResult;
  /** Pontos que faltam para a grade seguinte; 0 quando só falta o clear. */
  missing: number;
}

export interface Nearly {
  /** Falta muito pouco score para a grade seguinte. */
  score: NearMiss[];
  /** Já tem S, mas o clear pode subir um passo. */
  clear: NearMiss[];
}

const S = 9_900_000;

/** Mapas já jogados a um passo pequeno de render mais volforce. O UC tem lista própria. */
export function findNearly({ summary, model, samples }: Player, index: ChartIndex, hidden: ReadonlySet<string>): Nearly {
  const charts = new Map(index.charts.map((c) => [c.chartID, c]));
  const out: Nearly = { score: [], clear: [] };
  for (const current of summary.rated) {
    const chart = charts.get(current.pb.chartID);
    if (!chart || hidden.has(chart.chartID)) continue;
    const { score, lamp } = current.pb.scoreData;
    const add = (list: NearMiss[], goalScore: number, goalLamp: typeof lamp) => {
      const goal = evaluateGoal(chart, goalScore, goalLamp, summary, index, model, samples);
      if (goal.gain > 0) list.push({ chart, current, goal, missing: goalScore - score });
    };
    const next = nextGradeAt(score);
    // Por passar, o que falta é o clear, e não a grade.
    if (next !== null && next - score <= NEAR_GAP && lamp !== "FAILED") add(out.score, next, lamp);
    const rank = LAMPS.indexOf(lamp);
    if (score >= S && rank < LAMPS.indexOf("MAXXIVE CLEAR")) add(out.clear, score, LAMPS[rank + 1]!);
  }
  const value = (m: NearMiss) => m.goal.gain * (m.goal.probability ?? 0);
  out.score.sort((a, b) => value(b) - value(a) || a.missing - b.missing);
  out.clear.sort((a, b) => value(b) - value(a));
  return out;
}
