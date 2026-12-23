import type { ChartEntry, Difficulty } from "./types.ts";

/** Um nível "18" é o nível inteiro; "18.0" e "18.5" são só esse subnível. Uma lista vazia aceita todos. */
export interface RandomFilter { levels: readonly string[]; difficulties: readonly Difficulty[] }

const matches = (chart: ChartEntry, level: string) =>
  (level.includes(".") ? chart.levelNum.toFixed(1) === level : String(Math.floor(chart.levelNum)) === level);
export const filterCharts = (charts: readonly ChartEntry[], { levels, difficulties }: RandomFilter) =>
  charts.filter((c) => (!levels.length || levels.some((l) => matches(c, l))) && (!difficulties.length || difficulties.includes(c.difficulty)));

/** Níveis por onde escolher, do mais alto para o mais baixo. Os subníveis só onde há mais do que um. */
export function levelChoices(charts: readonly ChartEntry[]): string[] {
  const subs = new Map<number, Set<string>>();
  for (const { levelNum } of charts) {
    const whole = Math.floor(levelNum);
    subs.set(whole, (subs.get(whole) ?? new Set()).add(levelNum.toFixed(1)));
  }
  return [...subs].sort((a, b) => b[0] - a[0]).flatMap(([whole, set]) => [String(whole), ...(set.size > 1 ? [...set].sort((a, b) => Number(b) - Number(a)) : [])]);
}

export const DIFFICULTIES: readonly Difficulty[] = ["NOV", "ADV", "EXH", "MXM", "INF", "GRV", "HVN", "VVD", "XCD", "NBL", "ULT"];
export type RandomSource = "any" | "recs" | "choose";
export interface RandomChoice extends RandomFilter { source: RandomSource }
/** O que ficou guardado, sem o que estiver estragado. */
export function cleanChoice(raw: unknown): RandomChoice {
  const { source, levels, difficulties } = (raw ?? {}) as Partial<Record<keyof RandomChoice, unknown>>;
  const list = (x: unknown) => (Array.isArray(x) ? x as unknown[] : []);
  return {
    source: source === "recs" || source === "choose" ? source : "any",
    levels: list(levels).filter((l): l is string => typeof l === "string" && /^\d{1,2}(\.\d)?$/.test(l)),
    difficulties: DIFFICULTIES.filter((d) => list(difficulties).includes(d)),
  };
}

/** Junta à lista, ou tira se já lá estiver. */
export const toggled = <T>(list: readonly T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

/** Um ao calhas, diferente do anterior se houver outro. */
export function drawOne<T>(pool: readonly T[], last: T | null, random: () => number = Math.random): T | null {
  const rest = pool.length > 1 ? pool.filter((x) => x !== last) : pool;
  return rest[Math.floor(random() * rest.length)] ?? null;
}
