import { CHART_INDEX_SITE, GAME_VERSION_ID, JACKETS_URL } from "../src/config.ts";
import { jacketUrl } from "../src/lib/format.ts";
import { describe, expect, it } from "vitest";
import {
  assertSane, findIndexFilename, mergeCharts, valuesFromIndex, valuesFromPrevious,
} from "../scripts/charts-lib.ts";
import type { SeedChart } from "../scripts/charts-lib.ts";
import type { ChartEntry } from "../src/lib/types.ts";

const radar = { notes: 1, peak: 2, tsumami: 3, tricky: 4, handtrip: 5, onehand: 6 };
const songs = [{ id: "S1", title: "Song", artist: "Artist" }];
const seed = (over: Partial<SeedChart> = {}): SeedChart => ({
  id: "C1", songID: "S1", difficulty: "MXM", levelNum: 18.5, versions: [GAME_VERSION_ID],
  data: { inGameID: 7 }, ...over,
});

describe("mergeCharts", () => {
  it("ignora charts que só existem na versão omni", () => {
    const seeds = [seed(), seed({ id: "C2", versions: ["exceed", `${GAME_VERSION_ID}-omni`] })];
    expect(mergeCharts(seeds, songs, () => ({ radar: null, maxEx: null, maxChain: null, jacket: null })).map((c) => c.chartID)).toEqual(["C1"]);
  });

  it("falha se a música não existir", () => {
    expect(() => mergeCharts([seed({ songID: "S9" })], songs, () => ({ radar: null, maxEx: null, maxChain: null, jacket: null }))).toThrow("S9");
  });
});

describe("radar", () => {
  const index = [{ songid: "0007", difficulties: [
    { type: "maximum", max_exscore: "4414", max_chain: "2024", jacketArtPath: `${CHART_INDEX_SITE}//img/0007_some-song_artist/jk_0007_3_b.webp`, radar: { ...radar, extra: 99 } },
    { type: "exhaust", radar: { ...radar, peak: undefined } },
  ] }];

  it("cruza pelo inGameID e dificuldade e copia só os seis valores", () => {
    expect(valuesFromIndex(index)(seed())).toEqual({ radar, maxEx: 4414, maxChain: 2024, jacket: "some-song_artist/3" });
    expect(valuesFromIndex(index)(seed({ difficulty: "GRV" }))).toEqual({ radar: null, maxEx: null, maxChain: null, jacket: null });
    expect(valuesFromIndex(index)(seed({ data: { inGameID: 8 } })).radar).toBeNull();
  });

  it("só aceita endereços de capa com o formato esperado", () => {
    const jacket = (jacketArtPath: unknown) => valuesFromIndex([{ songid: "0007", difficulties: [{ type: "maximum", jacketArtPath }] }])(seed()).jacket;
    expect(jacket("https://x.com/img/0007_a/jk_0007_1_b.webp")).toBe("a/1");
    for (const bad of ["https://x.com/img/0007_a/jk_0008_1_b.webp", "https://x.com/img/0007_a?b/jk_0007_1_b.webp", undefined]) expect(jacket(bad)).toBeNull();
    expect(jacketUrl({ gameID: 7, jacket: "a/1" })).toBe(`${JACKETS_URL}/0007_a/jk_0007_1_s.webp`);
    expect(jacketUrl({ gameID: 7, jacket: null })).toBeNull();
  });

  it("trata um radar incompleto como inexistente", () => {
    expect(valuesFromIndex(index)(seed({ difficulty: "EXH" })).radar).toBeNull();
  });

  it("consegue reaproveitar o radar da geração anterior", () => {
    const previous = { generatedAt: "", radarFetchedAt: "", charts: mergeCharts([seed()], songs, () => ({ radar, maxEx: 5000, maxChain: 2000, jacket: null })) };
    expect(valuesFromPrevious(previous)(seed())).toEqual({ radar, maxEx: 5000, maxChain: 2000, jacket: null });
    expect(valuesFromPrevious(previous)(seed({ id: "C2" })).radar).toBeNull();
  });

  it("encontra o nome do ficheiro no JavaScript do site", () => {
    expect(findIndexFilename(`JSON.parse('{"i":"songsv1.6.0.json","G"`)).toBe("songsv1.6.0.json");
    expect(findIndexFilename("nada")).toBeNull();
  });
});

describe("assertSane", () => {
  const many = (n: number, withRadar: number): ChartEntry[] =>
    Array.from({ length: n }, (_, i) => ({
      chartID: `C${i}`, gameID: 1, title: "", artist: "", aliases: [], difficulty: "MXM", levelNum: 18, sTier: null,
      radar: i < withRadar ? radar : null, maxEx: null, maxChain: null, jacket: null,
    }));

  it("aceita um resultado normal", () => {
    expect(() => assertSane(many(100, 99), many(100, 100))).not.toThrow();
  });
  it("recusa uma descida grande de charts", () => {
    expect(() => assertSane(many(94, 94), many(100, 100))).toThrow("94 charts");
    expect(() => assertSane(many(100, 100), null)).toThrow();
  });
  it("aceita mapas novos que ainda não têm radar", () => {
    expect(() => assertSane(many(110, 100), many(100, 100))).not.toThrow();
  });
  it("recusa falta de radar", () => {
    expect(() => assertSane(many(100, 98), many(100, 100))).toThrow("98 de 100");
  });
});

describe("data e versão da música", () => {
  it("vêm da música, e um valor estranho fica de fora", () => {
    const from = (date: unknown) => valuesFromIndex([{ songid: "0007", date, difficulties: [{ type: "maximum" }] }]);
    const dated = [{ ...songs[0]!, data: { displayVersion: "gw" } }];
    expect(mergeCharts([seed()], dated, from("2015-02-03"))[0]).toMatchObject({ date: "2015-02-03", version: "gw" });
    const odd = mergeCharts([seed()], [{ ...songs[0]!, data: { displayVersion: "x" } }], from("ontem"))[0]!;
    expect([odd.date, odd.version]).toEqual([undefined, null]);
  });
});
