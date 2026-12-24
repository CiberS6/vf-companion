import type { Recommendation } from "./recommend.ts";

/** Três mapas para hoje: o que mais compensa entre os fáceis, os médios e os difíceis. `recommendations` já vem ordenado. */
export function pickToday(recommendations: readonly Recommendation[], skip: ReadonlySet<string>, count = 3): Recommendation[] {
  const pool = recommendations.filter((r) => !skip.has(r.chart.chartID));
  const kinds = [(r: Recommendation) => r.meter <= 2, (r: Recommendation) => r.meter === 3, (r: Recommendation) => r.meter >= 4];
  const first = kinds.flatMap((fits) => pool.find(fits) ?? []);
  return [...first, ...pool.filter((r) => !first.includes(r))].slice(0, count).sort((a, b) => b.probability - a.probability);
}
