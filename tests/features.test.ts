import { afterEach, describe, expect, it, vi } from "vitest";
import { NEAR_GAP, SESSION_SIZES } from "../src/config.ts";
import { comparePlayers } from "../src/lib/compare.ts";
import { radarGoals } from "../src/lib/gameRadar.ts";
import { buildChartIndex } from "../src/lib/model.ts";
import { findNearly } from "../src/lib/nearly.ts";
import { analyzePlayer } from "../src/lib/player.ts";
import { addItem, buildSession, DEFAULT_OPTIONS, swapItem } from "../src/lib/session.ts";
import { addToHistory, readMarks, readSession, toggleMark, writeMarks } from "../src/lib/storage.ts";
import { trainingLadder } from "../src/lib/training.ts";
import type { SessionOptions } from "../src/lib/session.ts";
import type { ChartEntry, Lamp, PbsBody } from "../src/lib/types.ts";
import { nextGradeAt } from "../src/lib/volforce.ts";

/** 300 charts de 15.0 a 19.9, com Tsumami a variar muito dentro de cada nível. */
const charts: ChartEntry[] = Array.from({ length: 300 }, (_, i) => {
  const levelNum = Math.round((15 + Math.floor(i / 6) / 10) * 10) / 10;
  return {
    chartID: `C${i}`, gameID: i, title: `Song ${i}`, artist: "", aliases: [], difficulty: "MXM", levelNum, sTier: levelNum,
    maxEx: 5000, maxChain: 2000, jacket: null,
    radar: { notes: 100, peak: 100 + (i % 3), tsumami: 40 + (i % 6) * 30, tricky: 60, handtrip: 30 + (i % 5), onehand: 80 },
  };
});
const index = buildChartIndex(charts);
const none = new Set<string>();

/** Joga um chart sim, um não, até ao nível 18.4, com pior score nos mais difíceis. */
const player = (id: number, bonus = 0, change: Record<string, [number, Lamp]> = {}) => {
  const used = charts.filter((c, i) => (i % 2 === 0 && c.levelNum <= 18.4) || change[c.chartID]);
  const body: PbsBody = {
    pbs: used.map((c) => {
      const i = c.gameID;
      const [score, lamp] = change[c.chartID]
        ?? [Math.round(9_960_000 - (c.levelNum - 15) * 70_000 - (i % 7) * 9_000 + bonus), (i % 4 ? "EXCESSIVE CLEAR" : "MAXXIVE CLEAR") as Lamp];
      return { chartID: c.chartID, songID: c.chartID, timeAchieved: 1, scoreData: { score, lamp, grade: "" }, calculatedData: {} };
    }),
    charts: used.map((c) => ({ chartID: c.chartID, legacyChartID: "", level: "", levelNum: c.levelNum, difficulty: "MXM", versions: [], data: { inGameID: c.gameID } })),
    songs: used.map((c) => ({ id: c.chartID, title: c.title, artist: "" })),
  };
  return analyzePlayer({ user: { id, username: `P${id}`, customPfpLocation: null }, body, fetchedAt: 0 }, index);
};
const me = player(1);

describe("quase lá", () => {
  it("sabe qual é a grade seguinte", () => {
    expect([9_895_000, 9_900_000, 10_000_000, 0].map(nextGradeAt)).toEqual([9_900_000, null, null, 7_000_000]);
  });
  it("só mostra o que está perto, dá ganho e não está escondido", () => {
    const p = player(1, 0, { C200: [9_895_000, "MAXXIVE CLEAR"], C202: [9_920_000, "EXCESSIVE CLEAR"], C204: [9_870_000, "MAXXIVE CLEAR"] });
    const near = findNearly(p, index, none);
    expect(near.score.find((m) => m.chart.chartID === "C200")).toMatchObject({ missing: 5000, goal: { score: 9_900_000 } });
    expect(near.clear.find((m) => m.chart.chartID === "C202")).toMatchObject({ missing: 0, goal: { lamp: "MAXXIVE CLEAR" } });
    expect(near.score.some((m) => m.chart.chartID === "C204")).toBe(false);
    expect([...near.score, ...near.clear].every((m) => m.goal.gain > 0 && m.missing <= NEAR_GAP)).toBe(true);
    expect(findNearly(p, index, new Set(["C200"])).score.some((m) => m.chart.chartID === "C200")).toBe(false);
  });
});

describe("sessão", () => {
  const random = () => 0.4;
  it("vai do aquecimento ao difícil, sem repetir nem usar escondidos", () => {
    const first = buildSession(me, index, none, DEFAULT_OPTIONS, [], random);
    const hidden = new Set([first[0]!.chartID]);
    const items = buildSession(me, index, hidden, DEFAULT_OPTIONS, [], random);
    expect(new Set(items.map((i) => i.chartID)).size).toBe(items.length);
    expect(items.some((i) => hidden.has(i.chartID))).toBe(false);
    const warm = items.filter((i) => i.phase === "warmup");
    expect(warm).toHaveLength(3);
    const level = (id: string) => index.features.get(id)!.d;
    expect(warm.every((i) => level(i.chartID) <= me.model!.experience && i.target === null)).toBe(true);
    expect(level(warm[0]!.chartID)).toBeLessThan(level(warm[2]!.chartID));
    for (const phase of ["safe", "farm", "risk"] as const) {
      const list = items.filter((i) => i.phase === phase);
      expect(list.length).toBeLessThanOrEqual(SESSION_SIZES[phase]);
      expect(list.every((i) => i.target !== null)).toBe(true);
    }
  });
  it("respeita a quantidade e o tipo de mapas de cada parte", () => {
    const played = new Set(me.summary.rated.map((r) => r.pb.chartID));
    const build = (kinds: SessionOptions["kinds"], sizes = { warmup: 4, safe: 2, farm: 0, risk: 2 }) => {
      const items = buildSession(me, index, none, { sizes, kinds }, [], random);
      expect(new Set(items.map((i) => i.chartID)).size).toBe(items.length);
      return (phase: string) => { const list = items.filter((i) => i.phase === phase); return [list.length, list.filter((i) => !played.has(i.chartID)).length]; };
    };
    const a = build({ warmup: "new", safe: "played", farm: "new", risk: "mixed" });
    expect([a("warmup"), a("safe"), a("farm"), a("risk")]).toEqual([[4, 4], [2, 0], [0, 0], [2, 1]]);
    const b = build({ warmup: "mixed", safe: "new", farm: "new", risk: "played" });
    expect([b("warmup"), b("safe"), b("risk")]).toEqual([[4, 2], [2, 2], [2, 0]]);
  });
  it("aquece com mapas novos mais fáceis, e troca-os por outros novos", () => {
    const played = new Set(me.summary.rated.map((r) => r.pb.chartID));
    const options = { ...DEFAULT_OPTIONS, kinds: { ...DEFAULT_OPTIONS.kinds, warmup: "new" as const } };
    const items = buildSession(me, index, none, options, [], random);
    const warm = items.filter((i) => i.phase === "warmup");
    expect(warm.every((i) => !played.has(i.chartID) && index.features.get(i.chartID)!.d < me.model!.experience)).toBe(true);
    const next = swapItem(items, warm[1]!.chartID, me, index, none, options, random)[1]!;
    expect(next.phase).toBe("warmup");
    expect(played.has(next.chartID) || items.some((i) => i.chartID === next.chartID)).toBe(false);
  });
  it("guarda os mapas juntados à mão ao fazer outra lista, sem os repetir", () => {
    const rec = me.recommendations[0]!;
    const mine = addItem(addItem([], rec.chart.chartID, me), "C299", me);
    expect(mine).toMatchObject([{ phase: "custom", target: { score: rec.target.score } }, { phase: "custom", target: null }]);
    expect(addItem(mine, "C299", me)).toBe(mine);
    const items = buildSession(me, index, none, DEFAULT_OPTIONS, mine, random);
    expect(items.slice(0, 2)).toEqual(mine);
    expect(new Set(items.map((i) => i.chartID)).size).toBe(items.length);
  });
  it("troca um mapa por outro da mesma parte, ou deixa a lista igual", () => {
    const items = buildSession(me, index, none, DEFAULT_OPTIONS, [], random);
    const next = swapItem(items, items[0]!.chartID, me, index, none, DEFAULT_OPTIONS, random);
    expect(next[0]!.phase).toBe("warmup");
    expect(items.map((i) => i.chartID)).not.toContain(next[0]!.chartID);
    expect(next.slice(1)).toEqual(items.slice(1));
    expect(swapItem(items, items[0]!.chartID, me, index, new Set(charts.map((c) => c.chartID)), DEFAULT_OPTIONS, random)).toBe(items);
  });
});

describe("treino e radar", () => {
  it("sobe de dificuldade e só usa mapas que se destacam na skill", () => {
    const steps = trainingLadder("tsumami", me.summary.rated, index, me.model!, none);
    const d = steps.map((s) => index.features.get(s.chart.chartID)!.d);
    expect(steps).toHaveLength(8);
    expect(d).toEqual([...d].sort((a, b) => a - b));
    expect(steps.every((s) => s.chart.radar!.tsumami >= 160)).toBe(true);
    const next = trainingLadder("tsumami", me.summary.rated, index, me.model!, none, 1).map((s) => s.chart.chartID);
    expect(steps.some((s) => next.includes(s.chart.chartID))).toBe(false);
    expect(trainingLadder("tsumami", me.summary.rated, index, me.model!, none, 99)).toEqual([]);
  });
  it("dá o ganho que o radar teria mesmo", () => {
    const goal = radarGoals("tsumami", me.radar.withEx, me.summary.rated, index, me.model!).find((g) => !g.current)!;
    const after = player(1, 0, { [goal.chart.chartID]: [goal.score, "CLEAR"] });
    expect(after.radar.withEx.values.tsumami - me.radar.withEx.values.tsumami).toBeCloseTo(goal.gain, 5);
  });
});

describe("comparar", () => {
  it("conta quem está à frente e o que se pode ir buscar", () => {
    const other = player(2, 5_000, { C221: [9_950_000, "MAXXIVE CLEAR"] });
    const result = comparePlayers(me, other, index, none);
    expect(result.ahead.length + result.behind.length + result.tied).toBe(me.summary.rated.length);
    expect(result.behind.length).toBeGreaterThan(result.ahead.length);
    expect(result.steals[0]).toMatchObject({ chart: { chartID: "C221" }, mine: null });
    expect(comparePlayers(me, me, index, none)).toMatchObject({ ahead: [], behind: [], steals: [] });
  });
});

describe("o que fica guardado", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("um mapa não é favorito e escondido ao mesmo tempo", () => {
    let m = toggleMark({ favourites: none, hidden: none }, "favourites", "A");
    m = toggleMark(m, "hidden", "A");
    expect([...m.favourites, "|", ...m.hidden]).toEqual(["|", "A"]);
    expect(toggleMark(m, "hidden", "A").hidden.size).toBe(0);
  });
  it("guarda um valor por dia, o último", () => {
    const at = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
    let list = addToHistory([], { at: at(20, 9), total: 18 });
    list = addToHistory(list, { at: at(20, 21), total: 18.1 });
    list = addToHistory(list, { at: at(22, 9), total: 18.2 });
    expect(list.map((p) => p.total)).toEqual([18.1, 18.2]);
  });
  it("aguenta dados estragados ou sem armazenamento", () => {
    const data: Record<string, string> = { "vf:marks": "{oops", "vf:session:1": '[{"chartID":3}]' };
    vi.stubGlobal("localStorage", { getItem: (k: string) => data[k] ?? null, setItem: () => { throw new Error("cheio"); } });
    expect(readMarks().favourites.size).toBe(0);
    expect(readSession(1)).toBeNull();
    expect(() => writeMarks(readMarks())).not.toThrow();
  });
});
