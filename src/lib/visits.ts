import { VISIT_GAP_MS } from "../config.ts";
import { LAMPS } from "./recommend.ts";
import type { Target } from "./goals.ts";
import type { RatedPb, VolforceSummary } from "./volforce.ts";

/** Os recordes de um jogador numa certa altura: [score, posição do clear em LAMPS], pelo fim do chartID. */
export interface Snapshot { at: number; total: number; pbs: Readonly<Record<string, readonly [number, number]>> }
/** `base` é a visita anterior, com que se compara; null na primeira. `last` são os scores mais recentes. */
export interface Visits { base: Snapshot | null; last: Snapshot }

/** O fim do chartID chega para os distinguir, e poupa espaço no browser. */
const shortID = (chartID: string) => chartID.slice(-10);

export const takeSnapshot = ({ rated, total }: VolforceSummary, at: number): Snapshot =>
  ({ at, total, pbs: Object.fromEntries(rated.map(({ pb: { chartID, scoreData: s } }) => [shortID(chartID), [s.score, LAMPS.indexOf(s.lamp)]])) });

/** Scores lidos pouco depois dos últimos são da mesma visita: continua-se a comparar com a anterior. */
export function addVisit(visits: Visits | null, now: Snapshot): Visits {
  if (!visits) return { base: null, last: now };
  if (now.at <= visits.last.at) return visits;
  return { base: !visits.base || now.at - visits.last.at > VISIT_GAP_MS ? visits.last : visits.base, last: now };
}

export interface Improved { current: RatedPb; /** null = mapa novo. */ before: Target | null }
export interface Changes { since: number; gain: number; fresh: number; improved: Improved[] }

/** O que mudou desde a visita anterior: primeiro os mapas que valem mais. null na primeira visita. */
export function changesSince(base: Snapshot | null, { rated, total }: VolforceSummary): Changes | null {
  if (!base) return null;
  const improved = rated.flatMap((current): Improved[] => {
    const { chartID, scoreData: { score, lamp } } = current.pb;
    const old = base.pbs[shortID(chartID)];
    if (old && score <= old[0] && LAMPS.indexOf(lamp) <= old[1]) return [];
    return [{ current, before: old ? { score: old[0], lamp: LAMPS[old[1]] ?? "FAILED" } : null }];
  });
  return { since: base.at, gain: Math.round((total - base.total) * 1000) / 1000, fresh: improved.filter((i) => !i.before).length, improved };
}
