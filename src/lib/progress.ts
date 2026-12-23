import { PROGRESS_LEVELS } from "../config.ts";
import type { ChartIndex } from "./model.ts";
import { LAMPS } from "./recommend.ts";
import type { ChartEntry } from "./types.ts";
import type { RatedPb, VolforceSummary } from "./volforce.ts";

export const PROGRESS_GOALS = ["CLEAR", "S", "MAXXIVE", "UC", "PUC"] as const;
export type ProgressGoal = (typeof PROGRESS_GOALS)[number];

const lampAtLeast = (r: RatedPb, lamp: (typeof LAMPS)[number]) => LAMPS.indexOf(r.pb.scoreData.lamp) >= LAMPS.indexOf(lamp);
const DONE: Record<ProgressGoal, (r: RatedPb) => boolean> = {
  CLEAR: (r) => lampAtLeast(r, "CLEAR"),
  S: (r) => r.pb.scoreData.score >= 9_900_000,
  MAXXIVE: (r) => lampAtLeast(r, "MAXXIVE CLEAR"),
  UC: (r) => lampAtLeast(r, "ULTIMATE CHAIN"),
  PUC: (r) => lampAtLeast(r, "PERFECT ULTIMATE CHAIN"),
};

/** Um nível inteiro (18 = de 18.0 a 18.9) ou só um subnível (18.5; 17 e 17.5). */
export interface LevelRange {
  level: number;
  whole: boolean;
}
export const levelLabel = ({ level, whole }: LevelRange) => (whole || level < 18 ? String(level) : level.toFixed(1));

export interface LevelCount extends LevelRange {
  total: number;
  played: number;
  done: Record<ProgressGoal, number>;
}
export interface LevelProgress extends LevelCount {
  /** Os subníveis, do mais alto para o mais baixo. Vazio se o nível não os tiver. */
  parts: LevelCount[];
}

const emptyCount = (level: number, whole: boolean): LevelCount => ({ level, whole, total: 0, played: 0, done: { CLEAR: 0, S: 0, MAXXIVE: 0, UC: 0, PUC: 0 } });

/** Quantos mapas de cada nível, e de cada subnível, já têm cada resultado. */
export function levelProgress({ rated }: VolforceSummary, index: ChartIndex): LevelProgress[] {
  const pbs = new Map(rated.map((r) => [r.pb.chartID, r]));
  const rows = new Map<number, LevelCount>();
  const parts = new Map<number, LevelCount>();
  for (const chart of index.charts) {
    const pb = pbs.get(chart.chartID);
    for (const [map, level] of [[rows, Math.floor(chart.levelNum)], [parts, chart.levelNum]] as const) {
      let row = map.get(level);
      if (!row) map.set(level, (row = emptyCount(level, map === rows)));
      row.total++;
      if (!pb) continue;
      row.played++;
      for (const goal of PROGRESS_GOALS) if (DONE[goal](pb)) row.done[goal]++;
    }
  }
  const sorted = [...rows.values()].sort((a, b) => b.level - a.level).map((row): LevelProgress => {
    const own = [...parts.values()].filter((p) => Math.floor(p.level) === row.level).sort((a, b) => b.level - a.level);
    return { ...row, parts: own.length > 1 ? own : [] };
  });
  const first = sorted.findIndex((r) => r.played);
  return first < 0 ? [] : sorted.slice(first, first + PROGRESS_LEVELS);
}

/** Mapas de um nível que ainda não têm o resultado: primeiro os mais perto, depois os nunca jogados mais fáceis. */
export function missingCharts({ rated }: VolforceSummary, index: ChartIndex, { level, whole }: LevelRange, goal: ProgressGoal): { chart: ChartEntry; current: RatedPb | null }[] {
  const pbs = new Map(rated.map((r) => [r.pb.chartID, r]));
  const d = (c: ChartEntry) => index.features.get(c.chartID)!.d;
  return index.charts
    .filter((c) => (whole ? Math.floor(c.levelNum) : c.levelNum) === level)
    .map((chart) => ({ chart, current: pbs.get(chart.chartID) ?? null }))
    .filter(({ current }) => !current || !DONE[goal](current))
    .sort((a, b) => (b.current?.pb.scoreData.score ?? -1) - (a.current?.pb.scoreData.score ?? -1) || d(a.chart) - d(b.chart));
}
