import { describe, expect, it } from "vitest";
import { arrangeCharts, createChartSearch } from "../src/lib/search.ts";
import type { ChartEntry, Difficulty } from "../src/lib/types.ts";

const c = (title: string, difficulty: Difficulty, levelNum: number, aliases: string[] = [], artist = ""): ChartEntry =>
  ({ chartID: title + difficulty, gameID: 1, maxEx: null, maxChain: null, jacket: null, title, artist, aliases, difficulty, levelNum, sTier: null, radar: null });
const search = createChartSearch([
  c("無意識レクイエム", "MXM", 19.1, ["muishiki requiem"]), c("Max Burning!!", "MXM", 19), c("MAX", "EXH", 17),
  c("Climax", "MXM", 19.4), c("Climax", "EXH", 17), c("Éclair", "GRV", 17.5, [], "かめりあ"), c("ガール", "ADV", 12),
]);
const titles = (q: string) => search(q).map((x) => `${x.title} ${x.difficulty}`);

describe("pesquisa de mapas", () => {
  it("encontra pelo romaji, sem acentos e pelo artista", () => {
    expect(titles("muishiki")).toEqual(["無意識レクイエム MXM"]);
    expect(titles("eclair")).toEqual(["Éclair GRV"]);
    expect(titles("かめりあ")).toEqual(["Éclair GRV"]);
  });
  it("mostra primeiro o título mais parecido", () => {
    expect(titles("max")).toEqual(["MAX EXH", "Max Burning!! MXM", "Climax MXM", "Climax EXH"]);
  });
  it("filtra por dificuldade e nível", () => {
    expect(titles("climax exh")).toEqual(["Climax EXH"]);
    expect(titles("19.4")).toEqual(["Climax MXM"]);
  });
  it("distingue os sinais dos kana e devolve vazio sem pesquisa", () => {
    expect(titles("カール")).toEqual([]);
    expect(titles("  ")).toEqual([]);
  });
});

describe("lista de todos os mapas", () => {
  const list = [
    { ...c("B", "MXM", 18.5), gameID: 1, date: "2012-01-18", version: "booth" as const }, { ...c("B", "EXH", 15), gameID: 1, date: "2012-01-18", version: "booth" as const },
    { ...c("A", "MXM", 19), gameID: 2, date: "2026-11-12", version: "v7" as const }, { ...c("C", "MXM", 18), gameID: 3 },
  ];
  const all = { level: null, version: null };
  const order = (...args: Parameters<typeof arrangeCharts>) => arrangeCharts(...args).map((x) => `${x.title}${x.levelNum}`);
  it("ordena por data, versão, nível e título, com os mapas sem data no fim", () => {
    expect(order(list, all, "newest")).toEqual(["A19", "B18.5", "B15", "C18"]);
    expect(order(list, all, "oldest")).toEqual(["B18.5", "B15", "A19", "C18"]);
    expect(order(list, all, "version")).toEqual(["A19", "B18.5", "B15", "C18"]);
    expect(order(list, all, "hardest")).toEqual(["A19", "B18.5", "C18", "B15"]);
    expect(order(list, all, "easiest")).toEqual(["B15", "C18", "B18.5", "A19"]);
    expect(order(list, all, "title")).toEqual(["A19", "B18.5", "B15", "C18"]);
  });
  it("filtra por nível inteiro e por versão, sem mexer na lista original", () => {
    expect(order(list, { level: 18, version: null }, "title")).toEqual(["B18.5", "C18"]);
    expect(order(list, { level: null, version: "booth" }, null)).toEqual(["B18.5", "B15"]);
    expect(list[0]!.title).toBe("B");
  });
});
