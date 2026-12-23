import type { RatedPb } from "./volforce.ts";

export type ScoreSort = "vf" | "date" | "score" | "level";

const value: Record<ScoreSort, (r: RatedPb) => number> = {
  vf: (r) => r.vf,
  date: (r) => r.pb.timeAchieved ?? 0,
  score: (r) => r.pb.scoreData.score,
  level: (r) => r.chart.levelNum,
};

/** Procura por palavras no título, artista, dificuldade ou nível. Empates ficam por VF. */
export function sortScores(rated: readonly RatedPb[], sort: ScoreSort, text = ""): RatedPb[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return rated
    .filter(({ song, chart }) => {
      const names = `${song.title} ${song.artist}`.toLowerCase();
      return words.every((w) => names.includes(w) || chart.difficulty.toLowerCase() === w || chart.level === w || String(Math.floor(chart.levelNum)) === w);
    })
    .sort((a, b) => value[sort](b) - value[sort](a) || b.vf - a.vf);
}
