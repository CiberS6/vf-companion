import { slotOf } from "./chartBook.ts";
import type { Part } from "./chartParts.ts";
import type { Marks } from "./storage.ts";
import type { ChartEntry } from "./types.ts";

/** Favorito, escondido ou nenhum (null), e quando mudou. */
export interface Mark { list: keyof Marks | null; at: number }
/** Partes marcadas numa chart. `height` e `times` só servem para o jogo as mostrar, e faltam nas marcas antigas. */
export interface PartNote { parts: Part[]; at: number; height?: number; times?: string[] }
/** O que o jogador anotou nos mapas e deve ser igual em todos os aparelhos. Por chartID. */
export interface Notes { marks: Readonly<Record<string, Mark>>; parts: Readonly<Record<string, PartNote>> }

export const isPart = (p: unknown): p is Part =>
  Number.isFinite((p as Part | null)?.from) && Number.isFinite((p as Part).to) && (p as Part).from >= 0 && (p as Part).to > (p as Part).from;

const entries = <T>(raw: unknown, ok: (value: T) => boolean): Record<string, T> =>
  Object.fromEntries(Object.entries((raw && typeof raw === "object" ? raw : {}) as Record<string, T>).filter(([, v]) => !!v && ok(v)));
export function cleanNotes(raw: unknown): Notes {
  const { marks, parts } = (raw ?? {}) as { marks?: unknown; parts?: unknown };
  return {
    marks: entries<Mark>(marks, (m) => Number.isFinite(m.at) && (m.list === null || m.list === "favourites" || m.list === "hidden")),
    parts: entries<PartNote>(parts, (p) => Number.isFinite(p.at) && Array.isArray(p.parts) && p.parts.every(isPart)
      && (p.height === undefined || Number.isFinite(p.height)) && (p.times === undefined || (Array.isArray(p.times) && p.times.every((x) => typeof x === "string")))),
  };
}

function newest<T extends { at: number }>(a: Readonly<Record<string, T>>, b: Readonly<Record<string, T>>) {
  const newer = Object.entries(b).filter(([id, x]) => x.at > (a[id]?.at ?? -1));
  return newer.length ? { ...a, ...Object.fromEntries(newer) } : a;
}
/** Fica, em cada mapa, com a mudança mais recente. Devolve `a` se `b` não trouxer nada de novo. */
export function mergeNotes(a: Notes, b: Notes): Notes {
  const marks = newest(a.marks, b.marks), parts = newest(a.parts, b.parts);
  return marks === a.marks && parts === a.parts ? a : { marks, parts };
}

export const marksOf = (notes: Notes): Marks => {
  const of = (list: keyof Marks) => new Set(Object.entries(notes.marks).filter(([, m]) => m.list === list).map(([id]) => id));
  return { favourites: of("favourites"), hidden: of("hidden") };
};

/** Linhas de um compasso 4/4 na imagem da chart. */
const BAR_ROWS = 192;
/** Partes que o jogo mostra por mapa. */
const PARTS_SHOWN = 12;
/** Os tempos, se este aparelho os souber ler; senão, os compassos. O texto da janela do jogo é em inglês. */
const describe = ({ parts, times }: PartNote) => (times?.length === parts.length ? times
  : parts.map((p) => { const a = Math.floor(p.from / BAR_ROWS) + 1, b = Math.ceil(p.to / BAR_ROWS); return a >= b ? `bar ${a}` : `bars ${a}-${b}`; }));

/** A primeira linha é para as apps; as seguintes são o que o jogo usa: "H" escondidos e "A" partes marcadas. */
export function encodeNotes(notes: Notes, charts: readonly ChartEntry[]): string {
  const lines = charts.flatMap((c) => {
    const id = [String(c.gameID), `${c.difficulty} ${c.levelNum}`];
    const note = notes.parts[c.chartID];
    const parts = note?.parts.slice(0, PARTS_SHOWN) ?? [];
    return [
      ...(notes.marks[c.chartID]?.list === "hidden" ? [["H", ...id]] : []),
      ...(parts.length ? [["A", ...id, String(note!.height ?? 0), parts.map((p) => `${p.from}-${p.to}`).join(","), describe(note!).slice(0, PARTS_SHOWN).join(", ")]] : []),
    ];
  });
  return [JSON.stringify(notes), ...lines.map((l) => l.join("\t"))].join("\n");
}

/** Um mapa que o jogo viu ser jogado. `at` é a hora do PC do jogo. */
export interface Play { gameID: number; slot: number; at: number }
export const decodePlays = (text: string): Play[] => text.split("\n").flatMap((line) => {
  const [gameID, slot, at] = line.split("\t").map(Number);
  return gameID && slot && at ? [{ gameID, slot, at }] : [];
});
export const wasPlayed = (chart: ChartEntry, plays: readonly Play[], since: number) =>
  plays.some((p) => p.at > since && p.gameID === chart.gameID && p.slot === slotOf(chart.difficulty));
