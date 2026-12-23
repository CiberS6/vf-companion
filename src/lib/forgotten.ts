import { FORGOTTEN_DAYS } from "../config.ts";
import { evaluateGoal } from "./goal.ts";
import type { GoalResult } from "./goal.ts";
import { expectedLnError } from "./model.ts";
import type { ChartIndex } from "./model.ts";
import type { Player } from "./player.ts";
import type { ChartEntry, Lamp } from "./types.ts";
import type { RatedPb } from "./volforce.ts";

export interface Forgotten {
  chart: ChartEntry;
  current: RatedPb;
  /** O score que o jogador costuma fazer em mapas assim ou, se não der ganho, o objetivo recomendado. */
  goal: GoalResult;
  /** null se o Kamaitachi não souber a data. */
  days: number | null;
}

const DAY = 86_400_000;
const STEP = 10_000;

/** Recordes antigos abaixo do que o jogador faz hoje, e que davam volforce se os atualizasse. */
export function findForgotten(
  { summary, model, samples, data, recommendations }: Player, index: ChartIndex, hidden: ReadonlySet<string>, now = data.fetchedAt,
): Forgotten[] {
  if (!model) return [];
  const charts = new Map(index.charts.map((c) => [c.chartID, c]));
  const targets = new Map(recommendations.map((r) => [r.chart.chartID, r.target]));
  return summary.rated.flatMap((current): Forgotten[] => {
    const chart = charts.get(current.pb.chartID);
    const { timeAchieved, scoreData } = current.pb;
    const days = timeAchieved === null ? null : Math.floor((now - timeAchieved) / DAY);
    if (!chart || hidden.has(chart.chartID) || (days !== null && days < FORGOTTEN_DAYS)) return [];
    const usual = Math.floor((10_000_000 - Math.exp(expectedLnError(model, index.features.get(chart.chartID)!))) / STEP) * STEP;
    if (usual <= scoreData.score) return [];
    const evaluate = (score: number, lamp: Lamp) => evaluateGoal(chart, score, lamp, summary, index, model, samples);
    let goal = evaluate(usual, scoreData.lamp === "FAILED" ? "CLEAR" : scoreData.lamp);
    // Quem tem VF alto precisa de mais do que o seu normal para ganhar: usa o objetivo recomendado.
    const target = targets.get(chart.chartID);
    if (goal.gain <= 0 && target) goal = evaluate(target.score, target.lamp);
    return goal.gain > 0 ? [{ chart, current, goal, days }] : [];
  }).sort((a, b) => b.goal.gain * (b.goal.probability ?? 0) - a.goal.gain * (a.goal.probability ?? 0));
}
