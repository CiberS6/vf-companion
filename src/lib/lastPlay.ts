import type { Target } from "./goals.ts";
import { replaySessions } from "./plays.ts";
import { LAMPS } from "./recommend.ts";
import type { Lamp, PlaySession } from "./types.ts";
import type { RatedPb } from "./volforce.ts";

/** A última play que o Kamaitachi conhece, para a mostrar no mapa atual. */
export interface LastPlay {
  scoreID: string;
  chartID: string;
  at: number;
  score: number;
  lamp: Lamp;
  before: { score: number; lamp: Lamp } | null;
  /** Quanto o volforce total subiu com ela. */
  gain: number;
}

/** `session`: a sessão mais recente do jogador; `rated`: os recordes de hoje. */
export function lastPlayOf(session: PlaySession, rated: readonly RatedPb[]): LastPlay | null {
  const play = replaySessions([session], rated)[0]?.plays[0];
  if (!play) return null;
  const { scoreID, chartID, at, score, lamp, before, gain } = play;
  return { scoreID, chartID, at, score, lamp, before, gain };
}

export type PlayNote = "first" | "score" | "clear" | "below" | "same";
/** O que dizer da play face ao recorde que havia. `points`: a diferença de score. */
export function notePlay({ score, lamp, before }: LastPlay): { note: PlayNote; points: number } {
  if (!before) return { note: "first", points: 0 };
  if (score > before.score) return { note: "score", points: score - before.score };
  if (LAMPS.indexOf(lamp) > LAMPS.indexOf(before.lamp)) return { note: "clear", points: 0 };
  return score < before.score ? { note: "below", points: before.score - score } : { note: "same", points: 0 };
}

/** O objetivo só conta se já estava escolhido quando se jogou. */
export const metBy = (play: LastPlay, goal: { target: Target | null; at: number } | undefined): boolean =>
  !!goal?.target && goal.at <= play.at && play.score >= goal.target.score && LAMPS.indexOf(play.lamp) >= LAMPS.indexOf(goal.target.lamp);
