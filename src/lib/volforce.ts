import type { ApiChart, ApiSong, Lamp, PB, PbsBody } from "./types.ts";

export const B50_SIZE = 50;

/** Score mínimo, grade e coeficiente, do maior para o menor. */
const GRADES = [
  [9_900_000, "S", 105],
  [9_800_000, "AAA+", 102],
  [9_700_000, "AAA", 100],
  [9_500_000, "AA+", 97],
  [9_300_000, "AA", 94],
  [9_000_000, "A+", 91],
  [8_700_000, "A", 88],
  [8_000_000, "B", 85],
  [7_000_000, "C", 82],
  [0, "D", 80],
] as const;

const LAMP_COEF: Record<Lamp, number> = {
  "PERFECT ULTIMATE CHAIN": 110,
  "ULTIMATE CHAIN": 106,
  "MAXXIVE CLEAR": 104,
  "EXCESSIVE CLEAR": 102,
  CLEAR: 100,
  FAILED: 50,
};

function gradeCoef(score: number): number {
  const row = GRADES.find(([min]) => score >= min);
  if (!row) throw new RangeError(`Score inválido: ${score}`);
  return row[2];
}

/** VF de um chart na versão atual do jogo (VF7 do Tachi). A ordem das operações importa para os arredondamentos. */
export function chartVolforce(level: number, score: number, lamp: Lamp): number {
  return (
    Math.floor((level * 2 * (score / 10_000_000) * gradeCoef(score) * LAMP_COEF[lamp]) / 1000) / 1000
  );
}

/** Soma em milésimos inteiros, para não acumular erros de vírgula flutuante. */
export function sumVolforce(values: number[]): number {
  return values.reduce((sum, vf) => sum + Math.round(vf * 1000), 0) / 1000;
}

export interface RatedPb {
  pb: PB;
  chart: ApiChart;
  song: ApiSong;
  vf: number;
}

export interface VolforceSummary {
  /** Todos os PBs, do maior VF para o menor. */
  rated: RatedPb[];
  b50: RatedPb[];
  total: number;
  /** VF do 50.º lugar; 0 com menos de 50 PBs. */
  floor: number;
}

export function summarizeVolforce({ pbs, charts, songs }: PbsBody): VolforceSummary {
  const chartById = new Map(charts.map((c) => [c.chartID, c]));
  const songById = new Map(songs.map((s) => [s.id, s]));
  const rated = pbs
    .map((pb): RatedPb => {
      const chart = chartById.get(pb.chartID);
      const song = songById.get(pb.songID);
      if (!chart || !song) throw new Error(`PB sem chart ou música na resposta: ${pb.chartID}`);
      return { pb, chart, song, vf: chartVolforce(chart.levelNum, pb.scoreData.score, pb.scoreData.lamp) };
    })
    // Em caso de empate, o score mais alto primeiro; o ID torna a ordem estável.
    .sort((a, b) =>
      b.vf - a.vf ||
      b.pb.scoreData.score - a.pb.scoreData.score ||
      a.pb.chartID.localeCompare(b.pb.chartID));
  const b50 = rated.slice(0, B50_SIZE);
  return { rated, b50, total: sumVolforce(b50.map((r) => r.vf)), floor: b50[B50_SIZE - 1]?.vf ?? 0 };
}

/** Nome, limite inferior e tamanho de cada grau. */
const CLASSES = [
  ["Imperial", 20, 1],
  ["Crimson", 19, 0.25],
  ["Eldora", 18, 0.25],
  ["Argento", 17, 0.25],
  ["Coral", 16, 0.25],
  ["Scarlet", 15, 0.25],
  ["Cyan", 14, 0.25],
  ["Dandelion", 12, 0.5],
  ["Cobalt", 10, 0.5],
  ["Sienna", 0, 2.5],
] as const;

export interface VolforceClass {
  name: (typeof CLASSES)[number][0];
  tier: "I" | "II" | "III" | "IV";
}

/** Onde começa o próximo grau, ou null em Imperial IV. */
export function nextClassAt(total: number): { current: number; next: number } | null {
  const row = CLASSES.findIndex(([, lower]) => total >= lower);
  const [, min, step] = CLASSES[row]!;
  const index = Math.min(3, Math.floor((total - min) / step));
  if (row === 0 && index === 3) return null;
  return { current: min + index * step, next: min + (index + 1) * step };
}

export function volforceClass(total: number): VolforceClass {
  const [name, min, step] = CLASSES.find(([, lower]) => total >= lower) ?? CLASSES[CLASSES.length - 1]!;
  const index = Math.min(3, Math.max(0, Math.floor((total - min) / step)));
  return { name, tier: (["I", "II", "III", "IV"] as const)[index]! };
}

/** Para o emblema: `rank` vai de 0 (Sienna) a 9 (Imperial) e `stars` de 1 a 4, o grau. */
export function volforceRank(total: number): { rank: number; stars: number } {
  const { name, tier } = volforceClass(total);
  return { rank: CLASSES.length - 1 - CLASSES.findIndex(([n]) => n === name), stars: ["I", "II", "III", "IV"].indexOf(tier) + 1 };
}

export const gradeOf = (score: number): string =>
  score === 10_000_000 ? "PUC" : GRADES.find(([min]) => score >= min)![1];

/** Score mínimo da grade seguinte, ou null se já tiver S. */
export const nextGradeAt = (score: number): number | null =>
  GRADES.reduce<number | null>((next, [min]) => (min > score ? min : next), null);
