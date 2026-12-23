import { CHART_IMAGES_URL } from "../src/config.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readSeconds, secondsAt } from "../src/lib/chartImage.ts";
import { chartAtScale, columnBottom, CROP, fitChart, piecesOf } from "../src/lib/chartLayout.ts";
import { addPart, partBetween } from "../src/lib/chartParts.ts";
import { chartImagesUrl, formatTime } from "../src/lib/format.ts";
import { readParts, readPartsShown, writeParts, writePartsShown } from "../src/lib/storage.ts";

describe("ler o tempo da imagem", () => {
  const HEIGHT = 2000;
  /** Uma marca por segundo: 60 píxeis por segundo até aos 10 s, 30 daí para a frente. */
  const ROWS = [...Array.from({ length: 11 }, (_, i) => HEIGHT - 13 - i * 60), ...Array.from({ length: 30 }, (_, i) => HEIGHT - 613 - (i + 1) * 30)];
  it("segue as marcas, mesmo quando a velocidade muda", () => {
    const data = new Uint8Array(151 * HEIGHT * 4);
    for (const y of ROWS) for (let j = y - 6; j <= y; j++) data[(j * 151 + 30) * 4 + 3] = 255;
    const rows = readSeconds({ data, width: 151, height: HEIGHT })!;
    expect(rows).toEqual(ROWS);
    expect(secondsAt(HEIGHT - 13 - 90, rows)).toBeCloseTo(1.5);
    expect(secondsAt(HEIGHT - 613 - 45, rows)).toBeCloseTo(11.5);
    expect(secondsAt(HEIGHT, rows)).toBe(0);
  });
  it("não inventa quando a imagem não é a que conhecemos", () => {
    expect(readSeconds({ data: new Uint8Array(151 * 100 * 4), width: 151, height: 100 })).toBeNull();
  });
});

it("endereço das imagens e tempo", () => {
  const chart = { gameID: 88, jacket: "gott_x/5", difficulty: "HVN" as const };
  expect(chartImagesUrl(chart, false)).toBe(`${CHART_IMAGES_URL}/0088_gott_x/0088_gott_x_4i_xl_layers`);
  expect(chartImagesUrl({ ...chart, jacket: null }, true)).toBeNull();
  expect(formatTime(83.9)).toBe("1:23");
});

describe("chart em colunas", () => {
  it("cabe toda na caixa, e com o maior tamanho possível", () => {
    for (const box of [{ width: 1400, height: 650 }, { width: 340, height: 480 }]) {
      const { scale, rows, columns } = fitChart(20_000, box);
      expect(columns * rows).toBeGreaterThanOrEqual(20_000 - 13);
      expect(columns * CROP.width * scale).toBeLessThanOrEqual(box.width + 1e-6);
      expect(rows * scale).toBeLessThanOrEqual(box.height + 1e-6);
      // Usa a maior parte do espaço.
      expect(columns * CROP.width * scale * rows * scale).toBeGreaterThan(box.width * box.height * 0.7);
    }
  });
  it("ao aumentar, enche a altura e nunca passa dela", () => {
    const layout = chartAtScale(20_000, 650, 1);
    expect(layout).toEqual({ scale: 1, rows: 576, columns: 35 });
    expect(columnBottom(1, 20_000, layout)).toBe(20_000 - 13 - 576);
  });
  it("uma parte que passa de coluna fica marcada nas duas", () => {
    expect(piecesOf(480, 720, chartAtScale(20_000, 650, 1))).toEqual([{ column: 0, bottom: 480, size: 96 }, { column: 1, bottom: 0, size: 144 }]);
  });
});

describe("partes marcadas pelo jogador", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("encostam aos tempos, em qualquer sentido", () => {
    expect(partBetween(100, 200)).toEqual({ from: 96, to: 240 });
    expect(partBetween(200, 100)).toEqual({ from: 96, to: 240 });
    expect(partBetween(10, 10)).toEqual({ from: 0, to: 48 });
  });
  it("ficam por ordem e as que se tocam juntam-se", () => {
    const two = addPart(addPart([], { from: 480, to: 960 }), { from: 0, to: 96 });
    expect(two).toEqual([{ from: 0, to: 96 }, { from: 480, to: 960 }]);
    expect(addPart(two, { from: 96, to: 528 })).toEqual([{ from: 0, to: 960 }]);
    expect(addPart(two, { from: 576, to: 624 })).toEqual(two);
  });
  it("ficam guardadas por chart, e as marcas começam visíveis", () => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => items.set(k, v) });
    expect(readPartsShown()).toBe(true);
    writePartsShown(false);
    expect(readPartsShown()).toBe(false);
    writeParts("A", [{ from: 0, to: 96 }]);
    writeParts("B", [{ from: 48, to: 96 }]);
    expect(readParts("A")).toEqual([{ from: 0, to: 96 }]);
    writeParts("A", []);
    expect(readParts("A")).toEqual([]);
    expect(readParts("B")).toHaveLength(1);
    items.set("vf:chart-parts", '{"B":[{"from":5},null,{"from":9,"to":3}]}');
    expect(readParts("B")).toEqual([]);
  });
});
