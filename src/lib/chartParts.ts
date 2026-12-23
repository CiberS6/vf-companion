/** Partes de uma chart marcadas pelo jogador, em linhas da imagem a contar do início da música. */
export interface Part {
  from: number;
  to: number;
}

/** Um tempo tem sempre esta altura na imagem. As marcas encostam aos tempos. */
export const BEAT_ROWS = 48;

/** Parte entre dois pontos quaisquer, com tempos inteiros. */
export const partBetween = (a: number, b: number): Part => ({
  from: Math.floor(Math.min(a, b) / BEAT_ROWS) * BEAT_ROWS,
  to: (Math.floor(Math.max(a, b) / BEAT_ROWS) + 1) * BEAT_ROWS,
});

/** Junta uma parte à lista, por ordem. Se tocar noutras, ficam uma só. */
export function addPart(parts: readonly Part[], part: Part): Part[] {
  const touching = parts.filter((p) => p.from <= part.to && p.to >= part.from);
  const merged = { from: Math.min(part.from, ...touching.map((p) => p.from)), to: Math.max(part.to, ...touching.map((p) => p.to)) };
  return [...parts.filter((p) => !touching.includes(p)), merged].sort((a, b) => a.from - b.from);
}
