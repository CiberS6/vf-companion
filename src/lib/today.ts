import { NEW_CHARTS_DAYS } from "../config.ts";
import type { Recommendation } from "./recommend.ts";
import type { ChartEntry } from "./types.ts";

/** Três mapas para hoje: o que mais compensa entre os fáceis, os médios e os difíceis. `recommendations` já vem ordenado. */
export function pickToday(recommendations: readonly Recommendation[], skip: ReadonlySet<string>, count = 3): Recommendation[] {
  const pool = recommendations.filter((r) => !skip.has(r.chart.chartID));
  const kinds = [(r: Recommendation) => r.meter <= 2, (r: Recommendation) => r.meter === 3, (r: Recommendation) => r.meter >= 4];
  const first = kinds.flatMap((fits) => pool.find(fits) ?? []);
  return [...first, ...pool.filter((r) => !first.includes(r))].slice(0, count).sort((a, b) => b.probability - a.probability);
}

/** Mapas das músicas que saíram há pouco tempo, da mais recente para a mais antiga. */
export function recentCharts(charts: readonly ChartEntry[], now: number): ChartEntry[] {
  const from = new Date(now - NEW_CHARTS_DAYS * 24 * 3600_000).toISOString().slice(0, 10);
  return charts.filter((c) => c.date && c.date >= from).sort((a, b) => (a.date! < b.date! ? 1 : a.date! > b.date! ? -1 : 0));
}
