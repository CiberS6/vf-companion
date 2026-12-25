import { MAX_SKILL_Z, MIN_SKILL_PBS, SKILL_LEVEL_WINDOW, SKILL_RIDGE, SKILL_SPREAD } from "../config.ts";
import { RADAR_KEYS } from "./types.ts";
import type { ChartEntry, Radar } from "./types.ts";

/** Radar de cada chart face aos charts de nível parecido, pela ordem de RADAR_KEYS. */
export function radarZScores(charts: ChartEntry[]): Map<string, number[]> {
  const byLevel = new Map<number, number[][]>();
  for (const c of charts) {
    if (!c.radar) continue;
    const row = RADAR_KEYS.map((k) => c.radar![k]);
    const list = byLevel.get(c.levelNum);
    if (list) list.push(row);
    else byLevel.set(c.levelNum, [row]);
  }
  const stats = new Map<number, { mean: number; sd: number }[]>();
  for (const level of byLevel.keys()) {
    // 1e-9: 19.5 - 19 pode dar um pouco mais do que 0.5 em vírgula flutuante.
    const rows = [...byLevel].filter(([l]) => Math.abs(l - level) <= SKILL_LEVEL_WINDOW + 1e-9).flatMap(([, r]) => r);
    stats.set(level, RADAR_KEYS.map((_, k) => {
      const mean = rows.reduce((s, r) => s + r[k]!, 0) / rows.length;
      return { mean, sd: Math.sqrt(rows.reduce((s, r) => s + (r[k]! - mean) ** 2, 0) / rows.length) };
    }));
  }
  return new Map(
    charts.filter((c) => c.radar).map((c) => {
      const s = stats.get(c.levelNum)!;
      return [c.chartID, RADAR_KEYS.map((key, k) => {
        const z = s[k]!.sd > 0 ? (c.radar![key] - s[k]!.mean) / s[k]!.sd : 0;
        return Math.max(-MAX_SKILL_Z, Math.min(MAX_SKILL_Z, z));
      })];
    }),
  );
}

/** Radar médio dos charts de nível parecido, para comparar com um chart. */
export function averageRadar(charts: ChartEntry[], level: number): Radar | null {
  const near = charts.flatMap((c) => (c.radar && Math.abs(c.levelNum - level) <= SKILL_LEVEL_WINDOW + 1e-9 ? [c.radar] : []));
  if (!near.length) return null;
  return Object.fromEntries(RADAR_KEYS.map((k) => [k, near.reduce((s, x) => s + x[k], 0) / near.length])) as unknown as Radar;
}

export interface SkillFit {
  c0: number;
  /** Pela ordem de RADAR_KEYS. Positivo = o jogador pontua acima do previsto. */
  coef: number[];
}

/** Resolve A·x = b por eliminação de Gauss com pivô. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const m = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r]![col]! / m[col]![col]!;
      for (let k = col; k <= n; k++) m[r]![k]! -= f * m[col]![k]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/** Regressão ridge dos desvios nos seis atributos. A constante c0 não é penalizada. */
export function fitSkills(samples: { z: number[] | null; r: number }[], ridge = SKILL_RIDGE): SkillFit | null {
  const rows = samples.filter((s): s is { z: number[]; r: number } => s.z !== null);
  if (rows.length < MIN_SKILL_PBS) return null;
  const keys = RADAR_KEYS.map((_, k) => k);
  const meanZ = keys.map((k) => rows.reduce((s, p) => s + p.z[k]!, 0) / rows.length);
  const meanR = rows.reduce((s, p) => s + p.r, 0) / rows.length;
  const A = keys.map((i) => keys.map((j) =>
    rows.reduce((s, p) => s + (p.z[i]! - meanZ[i]!) * (p.z[j]! - meanZ[j]!), i === j ? ridge : 0)));
  const coef = solve(A, keys.map((i) => rows.reduce((s, p) => s + (p.z[i]! - meanZ[i]!) * (p.r - meanR), 0)));
  return { c0: meanR - coef.reduce((s, c, k) => s + c * meanZ[k]!, 0), coef };
}

/**
 * Coeficientes face à média dos seis, para mostrar ao jogador.
 * Sem sTier (nível 16 e abaixo), um radar alto quer dizer também "mapa mais difícil do que
 * o nível indica" e puxa todos os coeficientes para baixo. A média retira essa parte comum.
 */
export function relativeSkills(fit: SkillFit): number[] {
  const mean = fit.coef.reduce((s, c) => s + c, 0) / fit.coef.length;
  return fit.coef.map((c) => c - mean);
}

/** Uma skill de relativeSkills numa escala de 0 a 100, em que 50 é o esperado. */
export const skillStrength = (value: number): number => Math.max(0, Math.min(100, Math.round(50 + (10 * value) / SKILL_SPREAD)));

export function skillEffect(fit: SkillFit, z: number[] | null): number {
  return z ? fit.c0 + fit.coef.reduce((s, c, k) => s + c * z[k]!, 0) : 0;
}
