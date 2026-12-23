import { evaluateGoal } from "./goal.ts";
import type { GoalResult } from "./goal.ts";
import type { ChartIndex } from "./model.ts";
import type { Player } from "./player.ts";
import type { ChartEntry } from "./types.ts";
import type { RatedPb } from "./volforce.ts";

export interface Duel {
  mine: RatedPb;
  theirs: RatedPb;
}

export interface Steal {
  chart: ChartEntry;
  mine: RatedPb | null;
  theirs: RatedPb;
  /** O que eu ganhava se fizesse o mesmo score e clear. */
  goal: GoalResult;
}

export interface Comparison {
  /** Mapas que os dois jogaram, da maior diferença de VF para a menor. */
  ahead: Duel[];
  behind: Duel[];
  tied: number;
  /** Mapas do B50 da outra pessoa que não estão no meu e me davam volforce. */
  steals: Steal[];
}

const gap = (d: Duel) => Math.round((d.mine.vf - d.theirs.vf) * 1000) || (d.mine.pb.scoreData.score - d.theirs.pb.scoreData.score) / 1e8;

export function comparePlayers(me: Player, other: Player, index: ChartIndex, hidden: ReadonlySet<string>): Comparison {
  const mine = new Map(me.summary.rated.map((r) => [r.pb.chartID, r]));
  const duels = other.summary.rated.flatMap((theirs): Duel[] => {
    const m = mine.get(theirs.pb.chartID);
    return m ? [{ mine: m, theirs }] : [];
  });
  const inB50 = new Set(me.summary.b50.map((r) => r.pb.chartID));
  const charts = new Map(index.charts.map((c) => [c.chartID, c]));
  const steals = other.summary.b50.flatMap((theirs): Steal[] => {
    const chart = charts.get(theirs.pb.chartID);
    if (!chart || inB50.has(chart.chartID) || hidden.has(chart.chartID)) return [];
    const { score, lamp } = theirs.pb.scoreData;
    const goal = evaluateGoal(chart, score, lamp, me.summary, index, me.model, me.samples);
    return goal.gain > 0 ? [{ chart, mine: mine.get(chart.chartID) ?? null, theirs, goal }] : [];
  });
  return {
    ahead: duels.filter((d) => gap(d) > 0).sort((a, b) => gap(b) - gap(a)),
    behind: duels.filter((d) => gap(d) < 0).sort((a, b) => gap(a) - gap(b)),
    tied: duels.filter((d) => gap(d) === 0).length,
    steals: steals.sort((a, b) => b.goal.gain - a.goal.gain),
  };
}
