/** Lê o tempo na imagem de uma chart do site das charts (tira vertical, o início em baixo). */
export interface Pixels {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** Em que linha da imagem está cada segundo. A distância entre segundos muda com o BPM. */
export type SecondRows = number[];

/** As marcas do tempo estão à esquerda da pista. */
const TIME_WIDTH = 46;

/** Há uma marca por segundo, a começar em 0:00. null se a imagem não tiver o formato que conhecemos. */
export function readSeconds({ data, width, height }: Pixels): SecondRows | null {
  const rows: number[] = [];
  let inside = false;
  for (let y = height - 1; y >= 0; y--) {
    let on = false;
    for (let x = 0; x < TIME_WIDTH && !on; x++) on = data[(y * width + x) * 4 + 3]! > 0;
    if (on && !inside) rows.push(y);
    inside = on;
  }
  return rows.length < 10 ? null : rows;
}

export function secondsAt(y: number, rows: SecondRows): number {
  let low = 0;
  let high = rows.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (rows[mid]! >= y) low = mid; else high = mid - 1;
  }
  return Math.max(0, low + (rows[low]! - y) / (rows[low]! - rows[low + 1]!));
}
