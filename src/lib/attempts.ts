import type { ApiScore, Lamp, ScoreDetail } from "./types.ts";
import { chartVolforce } from "./volforce.ts";

export interface Attempt {
  scoreID: string;
  at: number | null;
  score: number;
  lamp: Lamp;
  vf: number;
  /** Foi o melhor score até esse dia. */
  record: boolean;
  detail: ScoreDetail;
}

/** Todas as tentativas num mapa, da mais antiga para a mais recente. As que não têm data ficam primeiro. */
export function listAttempts(scores: ApiScore[], level: number): Attempt[] {
  let best = -1;
  return [...scores].sort((a, b) => (a.timeAchieved ?? 0) - (b.timeAchieved ?? 0)).map((s) => {
    const { score, lamp } = s.scoreData;
    const record = score > best;
    best = Math.max(best, score);
    return { scoreID: s.scoreID, at: s.timeAchieved, score, lamp, vf: chartVolforce(level, score, lamp), record, detail: s.scoreData };
  });
}
