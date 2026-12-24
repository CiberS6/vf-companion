import { afterEach, describe, expect, it, vi } from "vitest";
import { decide, decodeShared, encodeShared } from "../src/lib/companion.ts";
import type { Shared } from "../src/lib/companion.ts";
import { cleanNotes, decodePlays, encodeNotes, marksOf, mergeNotes, wasPlayed } from "../src/lib/notes.ts";
import type { Notes } from "../src/lib/notes.ts";
import { cleanChoice, drawOne, filterCharts, levelChoices } from "../src/lib/random.ts";
import { cleanNames } from "../src/lib/session.ts";
import { readNotes, readParts, writeMarks, writeNotes, writeParts } from "../src/lib/storage.ts";
import type { ChartEntry, Difficulty } from "../src/lib/types.ts";

const chart = (chartID: string, difficulty: Difficulty, levelNum: number, gameID = 7) => ({ chartID, difficulty, levelNum, gameID }) as ChartEntry;
const charts = [chart("a", "MXM", 18.5), chart("b", "EXH", 17), chart("c", "HVN", 18, 8), chart("d", "MXM", 18.2, 9)];

describe("anotações em todos os aparelhos", () => {
  afterEach(() => vi.unstubAllGlobals());
  const base: Notes = { marks: { a: { list: "favourites", at: 5 } }, parts: { a: { parts: [{ from: 0, to: 96 }], at: 5 } } };
  it("fica a mudança mais recente de cada mapa, e tirar também conta", () => {
    const other: Notes = { marks: { a: { list: null, at: 9 }, b: { list: "hidden", at: 1 } }, parts: { a: { parts: [], at: 2 } } };
    const both = mergeNotes(base, other);
    expect([...marksOf(both).favourites, "|", ...marksOf(both).hidden]).toEqual(["|", "b"]);
    expect(both.parts.a!.parts).toHaveLength(1);
    expect(mergeNotes(both, other)).toBe(both);
    expect(mergeNotes(other, base).marks).toEqual(both.marks);
  });
  it("o jogo recebe os escondidos e as partes, com tempos ou compassos", () => {
    const lines = encodeNotes({ marks: { b: { list: "hidden", at: 1 } }, parts: {
      a: { parts: [{ from: 0, to: 96 }, { from: 192, to: 768 }], at: 1 }, c: { parts: [{ from: 0, to: 96 }], at: 1, height: 960, times: ["0:00-0:01"] }, d: { parts: [], at: 2 },
    } }, charts).split("\n").slice(1);
    expect(lines).toEqual(["A\t7\tMXM 18.5\t0\t0-96,192-768\tbar 1, bars 2-4", "H\t7\tEXH 17", "A\t8\tHVN 18\t960\t0-96\t0:00-0:01"]);
  });
  it("ignora dados estragados", () => {
    expect(cleanNotes("x")).toEqual({ marks: {}, parts: {} });
    expect(cleanNotes({ marks: { a: null, b: { list: "x", at: 1 } }, parts: { a: { at: 1, parts: [{ from: 9, to: 1 }] } } })).toEqual({ marks: {}, parts: {} });
  });
  it("guarda a hora de cada mudança e lê o que já existia sem hora", () => {
    const items = new Map([["vf:marks", '{"favourites":["a"],"hidden":[]}'], ["vf:chart-parts", '{"a":[{"from":0,"to":48}]}']]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => items.set(k, v) });
    expect(readNotes()).toEqual({ marks: { a: { list: "favourites", at: 1 } }, parts: { a: { parts: [{ from: 0, to: 48 }], at: 1 } } });
    writeMarks({ favourites: new Set(), hidden: new Set(["b"]) });
    writeParts("a", [], { height: 9 });
    const notes = readNotes();
    expect(notes.marks.a!.list).toBeNull();
    expect(notes.marks.a!.at).toBeGreaterThan(1);
    expect(notes.parts.a).toMatchObject({ parts: [], height: 9 });
    writeNotes(mergeNotes(notes, { marks: {}, parts: { b: { parts: [{ from: 0, to: 96 }], at: 3 } } }));
    expect(readParts("b")).toHaveLength(1);
    expect(mergeNotes(notes, readNotes()).marks).toBe(notes.marks);
  });
});

describe("mapas jogados e nomes das partes", () => {
  it("só conta a dificuldade certa e depois da última vez", () => {
    const plays = decodePlays("7\t5\t100\n8\t4\t50\nlixo\n");
    expect(plays).toHaveLength(2);
    expect(charts.map((c) => wasPlayed(c, plays, 60))).toEqual([true, false, false, false]);
  });
  it("seguem com a sessão", () => {
    const shared: Shared = { userId: 1, at: 1, readAt: 1, items: [], names: { farm: "Treta" }, playsAt: 100 };
    const text = encodeShared(shared, []);
    expect(text.endsWith("\nA\t100")).toBe(true);
    expect(decodeShared(text)).toEqual(shared);
    expect(decide(shared, { ...shared, playsAt: undefined })).toBe("push");
    expect(decide(shared, shared)).toBe("same");
    expect(cleanNames({ farm: "  ", risk: ` ${"x".repeat(40)}`, "não serve": "a", p1a2: "Minha" })).toEqual({ risk: "x".repeat(24), p1a2: "Minha" });
  });
});

describe("mapa ao calhas", () => {
  it("filtra por nível inteiro, subnível e dificuldade", () => {
    const ids = (levels: string[], ...difficulties: Difficulty[]) => filterCharts(charts, { levels, difficulties }).map((c) => c.chartID).join("");
    expect([ids([]), ids(["18"]), ids(["18.0"]), ids(["18"], "MXM"), ids(["20"]), ids(["17", "18.5"]), ids([], "EXH", "HVN")]).toEqual(["abcd", "acd", "c", "ad", "", "ab", "bc"]);
    expect(levelChoices(charts)).toEqual(["18", "18.5", "18.2", "18.0", "17"]);
  });
  it("lê as escolhas guardadas e ignora o que estiver estragado", () => {
    const saved = { source: "choose", levels: ["18", "18.5"], difficulties: ["MXM"] };
    expect(cleanChoice(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(cleanChoice({ source: "x", levels: ["a", 3], difficulties: "MXM" })).toEqual({ source: "any", levels: [], difficulties: [] });
    expect(cleanChoice(null).source).toBe("any");
  });
  it("não repete o anterior se houver outro", () => {
    expect(drawOne(["a", "b"], "a", () => 0)).toBe("b");
    expect(drawOne(["a"], "a")).toBe("a");
    expect(drawOne([], null)).toBeNull();
  });
});
