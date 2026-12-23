import type { Difficulty, Lamp, PlaySession, ScoreDetail } from "./types.ts";
import { B50_SIZE, chartVolforce, sumVolforce } from "./volforce.ts";
import type { RatedPb } from "./volforce.ts";

interface Best {
  score: number;
  lamp: Lamp;
}

export interface Play extends Best {
  scoreID: string;
  chartID: string;
  title: string;
  difficulty: Difficulty;
  level: number;
  at: number;
  /** VF desta play sozinha. */
  vf: number;
  /** Recorde antes desta play, ou null se foi a primeira vez no mapa. */
  before: Best | null;
  /** Melhorou o score ou o clear do recorde. */
  record: boolean;
  /** Quanto o volforce total subiu com esta play. */
  gain: number;
  detail: ScoreDetail;
}

export interface PlayedSession {
  id: string;
  startedAt: number;
  /** Quanto o volforce total subiu na sessão. */
  gain: number;
  /** Da mais recente para a mais antiga. */
  plays: Play[];
}

const LAMPS: Lamp[] = ["FAILED", "CLEAR", "EXCESSIVE CLEAR", "MAXXIVE CLEAR", "ULTIMATE CHAIN", "PERFECT ULTIMATE CHAIN"];
const merge = (a: Best, b: Best): Best => ({
  score: Math.max(a.score, b.score),
  lamp: LAMPS.indexOf(a.lamp) >= LAMPS.indexOf(b.lamp) ? a.lamp : b.lamp,
});
const totalOf = (vfs: ReadonlyMap<string, number>) =>
  sumVolforce([...vfs.values()].sort((a, b) => b - a).slice(0, B50_SIZE));

/**
 * Refaz as plays pela ordem em que aconteceram, para saber quanto VF deu cada uma.
 * As sessões têm de ser as mais recentes, sem saltar nenhuma: o ponto de partida são os PBs
 * de hoje, trocando os mapas jogados pelo recorde que tinham antes da sessão mais antiga.
 */
export function replaySessions(sessions: PlaySession[], rated: readonly RatedPb[]): PlayedSession[] {
  const ordered = [...sessions].sort((a, b) => a.session.timeStarted - b.session.timeStarted);
  const best = new Map<string, Best>();
  const vfs = new Map(rated.map((r) => [r.pb.chartID, r.vf]));
  const started = new Set<string>();
  for (const { scores, charts, scoreInfo } of ordered) {
    const levels = new Map(charts.map((c) => [c.chartID, c.levelNum]));
    const info = new Map(scoreInfo.map((i) => [i.scoreID, i]));
    for (const { chartID, scoreID } of scores) {
      const level = levels.get(chartID);
      if (started.has(chartID) || level === undefined) continue;
      started.add(chartID);
      const previous = info.get(scoreID)?.previousPB?.scoreData;
      if (previous) {
        best.set(chartID, { score: previous.score, lamp: previous.lamp });
        vfs.set(chartID, chartVolforce(level, previous.score, previous.lamp));
      } else vfs.delete(chartID);
    }
  }

  let total = totalOf(vfs);
  return ordered.map(({ session, scores, charts, songs }) => {
    const chartById = new Map(charts.map((c) => [c.chartID, c]));
    const titles = new Map(songs.map((s) => [s.id, s.title]));
    const from = total;
    const plays = [...scores].sort((a, b) => (a.timeAchieved ?? 0) - (b.timeAchieved ?? 0)).flatMap((s): Play[] => {
      const chart = chartById.get(s.chartID);
      if (!chart) return [];
      const { score, lamp } = s.scoreData;
      const before = best.get(s.chartID) ?? null;
      const after = before ? merge(before, { score, lamp }) : { score, lamp };
      best.set(s.chartID, after);
      vfs.set(s.chartID, chartVolforce(chart.levelNum, after.score, after.lamp));
      const next = totalOf(vfs);
      const gain = Math.round((next - total) * 1000) / 1000;
      total = next;
      return [{
        scoreID: s.scoreID, chartID: s.chartID, title: titles.get(s.songID) ?? "?", difficulty: chart.difficulty, level: chart.levelNum,
        at: s.timeAchieved ?? session.timeStarted, score, lamp, vf: chartVolforce(chart.levelNum, score, lamp),
        before, record: !!before && (after.score !== before.score || after.lamp !== before.lamp), gain, detail: s.scoreData,
      }];
    }).reverse();
    return { id: session.sessionID, startedAt: session.timeStarted, gain: Math.round((total - from) * 1000) / 1000, plays };
  }).reverse();
}
