import { createContext, useContext } from "react";
import { useI18n } from "../i18n/index.tsx";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import { evaluateGoal } from "../lib/goal.ts";
import type { Goals, Target } from "../lib/goals.ts";
import type { Met } from "../lib/met.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import type { ChartEntry } from "../lib/types.ts";
import { Odds } from "./ui.tsx";

/** Objetivos escolhidos pelo jogador, um por mapa. */
export const GoalsContext = createContext<{ goals: Goals; met: Met[]; choose: (chartID: string, target: Target | null) => void }>({ goals: {}, met: [], choose: () => {} });

/** O objetivo do jogador num mapa, se tiver um por cumprir. */
export function MyGoal({ chart, player, index }: { chart: ChartEntry; player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const target = useContext(GoalsContext).goals[chart.chartID]?.target;
  if (!target) return null;
  const goal = evaluateGoal(chart, target.score, target.lamp, player.summary, index, player.model, player.samples);
  if (goal.alreadyDone) return null;
  return (
    <p className="my-goal"><span>{t.goal.yours}: <b>{formatScore(goal.score)} {LAMP_SHORT[goal.lamp]}</b></span>
      <span className="nums"><b>+{formatVf(goal.gain)}</b> {goal.probability !== null && <Odds probability={goal.probability} />}</span></p>
  );
}
