import { GAME_VERSIONS } from "./types.ts";
import type { ChartEntry, GameVersion } from "./types.ts";

/** Ignora maiúsculas, larguras japonesas e acentos latinos (mas não os sinais dos kana). */
export function normalizeText(text: string): string {
  return text.normalize("NFKC").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
}

/**
 * Prepara a pesquisa por título, artista, nomes alternativos (muitos em romaji),
 * dificuldade ("mxm") e nível ("19.4"). Todas as palavras têm de bater certo.
 */
export function createChartSearch(charts: ChartEntry[]) {
  const rows = charts.map((chart) => ({
    chart,
    title: normalizeText(chart.title),
    text: normalizeText([chart.title, chart.artist, ...chart.aliases].join("\n")),
    tags: [chart.difficulty.toLowerCase(), String(chart.levelNum)],
  }));
  return (query: string, limit = 30): ChartEntry[] => {
    const whole = normalizeText(query.trim());
    const words = whole.split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    // "mxm" e "19.4" filtram; o resto é procurado no texto e decide a ordem.
    const isTag = (w: string) => rows.some((r) => r.tags.includes(w));
    const phrase = words.filter((w) => !isTag(w)).join(" ") || whole;
    const relevance = (title: string) => (title === phrase ? 0 : title.startsWith(phrase) ? 1 : title.includes(phrase) ? 2 : 3);
    return rows
      .filter((r) => words.every((w) => r.tags.includes(w) || r.text.includes(w)))
      .map((r) => ({ chart: r.chart, rel: relevance(r.title) }))
      .sort((a, b) => a.rel - b.rel || a.chart.title.localeCompare(b.chart.title) || b.chart.levelNum - a.chart.levelNum)
      .slice(0, limit)
      .map((r) => r.chart);
  };
}

export const CHART_SORTS = ["newest", "oldest", "version", "hardest", "easiest", "title"] as const;
export type ChartSort = (typeof CHART_SORTS)[number];
const titles = new Intl.Collator("ja");
const versionOf = (c: ChartEntry) => (c.version ? GAME_VERSIONS.indexOf(c.version) : -1);
const byTitle = (a: ChartEntry, b: ChartEntry) => titles.compare(a.title, b.title) || a.gameID - b.gameID || b.levelNum - a.levelNum;
/** Sem data fica sempre no fim. As dificuldades de uma música ficam juntas. */
const byDate = (way: 1 | -1) => (a: ChartEntry, b: ChartEntry) =>
  (a.date === b.date ? 0 : !a.date ? 1 : !b.date ? -1 : a.date < b.date ? -way : way) || byTitle(a, b);
const ORDER: Record<ChartSort, (a: ChartEntry, b: ChartEntry) => number> = {
  newest: byDate(-1), oldest: byDate(1),
  version: (a, b) => versionOf(b) - versionOf(a) || b.levelNum - a.levelNum || byTitle(a, b),
  hardest: (a, b) => b.levelNum - a.levelNum || byTitle(a, b),
  easiest: (a, b) => a.levelNum - b.levelNum || byTitle(a, b),
  title: byTitle,
};
/** `level` é o nível inteiro: 18 inclui o 18.5. */
export interface ChartFilter { level: number | null; version: GameVersion | null }

/** Filtra e ordena. Sem `sort`, mantém a ordem em que vieram. */
export function arrangeCharts(charts: ChartEntry[], { level, version }: ChartFilter, sort: ChartSort | null): ChartEntry[] {
  const list = charts.filter((c) => (level === null || Math.floor(c.levelNum) === level) && (version === null || c.version === version));
  return sort ? list.sort(ORDER[sort]) : list;
}
