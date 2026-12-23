import { readSeconds } from "./chartImage.ts";
import type { Pixels, SecondRows } from "./chartImage.ts";
import { chartImagesUrl } from "./format.ts";
import type { ChartEntry } from "./types.ts";

/** Por ordem, da de baixo para a de cima. */
export const VIEW_LAYERS = ["lane", "holds_normal", "laser_left_normal", "laser_right_normal", "text_time_normal", "buttons_normal"];
/** Há browsers que não aceitam um canvas tão alto como uma chart. */
const TILE = 4096;

async function readPixels(url: string): Promise<Pixels> {
  const res = await fetch(url);
  // Sem a rota local, o servidor pode responder com a página do site.
  if (!res.ok || !res.headers.get("content-type")?.startsWith("image/")) throw new Error(`${url}: ${res.status}`);
  const image = await createImageBitmap(await res.blob());
  const { width, height } = image;
  const data = new Uint8ClampedArray(width * height * 4);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.min(TILE, height);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  for (let y = 0; y < height; y += TILE) {
    context.clearRect(0, 0, width, canvas.height);
    context.drawImage(image, 0, -y);
    data.set(context.getImageData(0, 0, width, Math.min(TILE, height - y)).data, y * width * 4);
  }
  image.close();
  return { data, width, height };
}

/** Espera que uma imagem esteja pronta a mostrar e diz a altura. Falha se não existir. */
async function showable(src: string): Promise<number> {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image.naturalHeight;
}

export interface LoadedChart {
  layers: string[];
  height: number;
  /** null quando não se consegue ler o tempo: a chart vê-se na mesma. */
  seconds: SecondRows | null;
}

export async function loadChartImages(chart: ChartEntry): Promise<LoadedChart> {
  const layers = VIEW_LAYERS.map((name) => `${chartImagesUrl(chart, false)}/${name}.png`);
  const [seconds, [height]] = await Promise.all([
    // Sem a rota local (site publicado), o browser não deixa ler os píxeis.
    readPixels(`${chartImagesUrl(chart, true)}/text_time_normal.png`).then(readSeconds, () => null),
    Promise.all(layers.map(showable)),
  ]);
  return { layers, height: height!, seconds };
}
