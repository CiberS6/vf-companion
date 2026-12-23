/** Divide a tira da chart em colunas, da esquerda para a direita. Cada coluna lê-se de baixo para cima. */

/** O zero do tempo não calha mesmo no fundo da imagem. */
const BOTTOM_MARGIN = 13;

/** Parte da imagem que interessa: tempo à esquerda, pista, e BPM à direita. */
export const CROP = { left: 18, width: 110 };
/** Um compasso de 4/4 tem sempre esta altura na imagem. */
export const MEASURE_ROWS = 192;

export interface ChartLayout {
  scale: number;
  /** Linhas da imagem em cada coluna: compassos inteiros, para as colunas começarem a tempo. */
  rows: number;
  columns: number;
}

function layoutAt(height: number, boxHeight: number, scale: number): ChartLayout {
  const rows = MEASURE_ROWS * Math.max(1, Math.floor(boxHeight / (MEASURE_ROWS * scale)));
  return { scale, rows, columns: Math.ceil((height - BOTTOM_MARGIN) / rows) };
}

/** O maior tamanho em que a chart cabe toda na caixa, sem rolar. */
export function fitChart(height: number, box: { width: number; height: number }): ChartLayout {
  let best = layoutAt(height, box.height, 0.05);
  // Para cada número de compassos por coluna, o tamanho é o que a altura e a largura deixarem.
  for (let measures = 1; measures * MEASURE_ROWS < height + MEASURE_ROWS; measures++) {
    const rows = measures * MEASURE_ROWS;
    const columns = Math.ceil((height - BOTTOM_MARGIN) / rows);
    const scale = Math.min(box.height / rows, box.width / (columns * CROP.width));
    if (scale > best.scale) best = { scale, rows, columns };
  }
  return best;
}

/** Com o tamanho pedido: enche a altura e o resto fica para o lado. */
export const chartAtScale = layoutAt;

/** Linha da imagem onde começa (em baixo) uma coluna. */
export const columnBottom = (column: number, height: number, { rows }: Pick<ChartLayout, "rows">) => height - BOTTOM_MARGIN - column * rows;

/** Em que colunas, e em que linhas de cada uma a contar de baixo, fica uma parte da chart. */
export function piecesOf(from: number, to: number, layout: ChartLayout): { column: number; bottom: number; size: number }[] {
  const end = Math.min(layout.columns * layout.rows, to);
  const out = [];
  for (let column = Math.floor(from / layout.rows); column * layout.rows < end; column++) {
    const bottom = Math.max(0, from - column * layout.rows);
    out.push({ column, bottom, size: Math.min(layout.rows, end - column * layout.rows) - bottom });
  }
  return out;
}
