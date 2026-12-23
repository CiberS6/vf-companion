import type { Play, PlayedSession } from "./plays.ts";

export interface Recap {
  plays: number;
  records: number;
  newCharts: number;
  gain: number;
  /** As melhores plays: primeiro as que deram VF, depois os recordes, depois as de maior VF. */
  best: Play[];
}

/** Resumo de uma sessão. Cada mapa aparece no máximo uma vez nas melhores. */
export function recapSession({ plays, gain }: PlayedSession, count = 5): Recap {
  const seen = new Set<string>();
  const best = [...plays]
    .sort((a, b) => b.gain - a.gain || Number(b.record) - Number(a.record) || b.vf - a.vf)
    .filter((p) => !seen.has(p.chartID) && seen.add(p.chartID))
    .slice(0, count);
  return { plays: plays.length, records: plays.filter((p) => p.record).length, newCharts: plays.filter((p) => !p.before).length, gain, best };
}
