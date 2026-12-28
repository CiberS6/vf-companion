import { afterEach, describe, expect, it, vi } from "vitest";
import { NEAR_GAP, SESSION_SIZES } from "../src/config.ts";
import { comparePlayers } from "../src/lib/compare.ts";
import { arrangeRadarGoals, radarGoals } from "../src/lib/gameRadar.ts";
import { buildChartIndex } from "../src/lib/model.ts";
import { findNearly } from "../src/lib/nearly.ts";
import { analyzePlayer } from "../src/lib/player.ts";
import { addItem, buildSession, cleanBlocks, DEFAULT_BLOCKS, EFFORTS, isUsual, newBlock, phaseOrder, swapItem, warmupBase } from "../src/lib/session.ts";
import { addToHistory, readMarks, readSession, toggleMark, writeMarks } from "../src/lib/storage.ts";
import { trainingLadder } from "../src/lib/training.ts";
import type { Block, ChartKind } from "../src/lib/session.ts";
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
  const change = (to: Record<string, Partial<Block>>) => DEFAULT_BLOCKS.map((b) => ({ ...b, ...to[b.id] }));
  const level = (id: string) => index.features.get(id)!.level;
  it("vai do aquecimento ao difícil, sem repetir nem usar escondidos", () => {
    const first = buildSession(me, index, none, DEFAULT_BLOCKS, [], random);
    const hidden = new Set([first[0]!.chartID]);
    const items = buildSession(me, index, hidden, DEFAULT_BLOCKS, [], random);
    expect(new Set(items.map((i) => i.chartID)).size).toBe(items.length);
    expect(items.some((i) => hidden.has(i.chartID))).toBe(false);
    const warm = items.filter((i) => i.phase === "warmup");
    expect(warm).toHaveLength(3);
    expect(warm.every((i) => level(i.chartID) <= me.model!.experience && i.target === null)).toBe(true);
    expect(level(warm[0]!.chartID)).toBeLessThan(level(warm[2]!.chartID));
    for (const phase of ["safe", "farm", "risk"] as const) {
      const list = items.filter((i) => i.phase === phase);
      expect(list.length).toBeLessThanOrEqual(SESSION_SIZES[phase]);
      expect(list.every((i) => i.target !== null)).toBe(true);
    }
  });
  it("aquece abaixo do B50, mesmo com alguns recordes muito acima dele", () => {
    const strong = { ...me, model: { ...me.model!, experience: me.model!.experience + 3 } };
    const base = warmupBase(strong, index);
    for (const warmup of ["played", "new"] as const) {
      const items = buildSession(strong, index, none, change({ warmup: { size: 5, kind: warmup } }), [], random);
      const warm = items.filter((i) => i.phase === "warmup");
      expect(warm).toHaveLength(5);
      expect(warm.every((i) => index.features.get(i.chartID)!.d <= base)).toBe(true);
    }
  });
  it("respeita a quantidade e o tipo de mapas de cada parte", () => {
    const played = new Set(me.summary.rated.map((r) => r.pb.chartID));
    const build = (kinds: Record<string, ChartKind>, sizes: Record<string, number> = { warmup: 4, safe: 2, farm: 0, risk: 2 }) => {
      const items = buildSession(me, index, none, DEFAULT_BLOCKS.map((b) => ({ ...b, size: sizes[b.id]!, kind: kinds[b.id]! })), [], random);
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
    const options = change({ warmup: { kind: "new" } });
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
    const items = buildSession(me, index, none, DEFAULT_BLOCKS, mine, random);
    expect(items.slice(0, 2)).toEqual(mine);
    expect(new Set(items.map((i) => i.chartID)).size).toBe(items.length);
  });
  it("troca um mapa por outro da mesma parte, ou deixa a lista igual", () => {
    const items = buildSession(me, index, none, DEFAULT_BLOCKS, [], random);
    const next = swapItem(items, items[0]!.chartID, me, index, none, DEFAULT_BLOCKS, random);
    expect(next[0]!.phase).toBe("warmup");
    expect(items.map((i) => i.chartID)).not.toContain(next[0]!.chartID);
    expect(next.slice(1)).toEqual(items.slice(1));
    expect(swapItem(items, items[0]!.chartID, me, index, new Set(charts.map((c) => c.chartID)), DEFAULT_BLOCKS, random)).toBe(items);
  });
});

describe("partes da sessão à escolha", () => {
  const random = () => 0.4;
  const pb = new Map(me.summary.rated.map((r) => [r.pb.chartID, r.pb.scoreData]));
  const level = (id: string) => index.features.get(id)!.level;
  const only = (b: Partial<Block>, p = me) => buildSession(p, index, none, [{ ...newBlock("p1"), size: 6, ...b }], [], random);

  it("respeita os níveis, com e sem objetivo", () => {
    for (const goal of ["none", "any"] as const) {
      for (const kind of ["new", "played", "mixed"] as const) {
        const list = only({ goal, kind, from: 17.5, to: 18.2 });
        expect(list.length, `${goal} ${kind}`).toBeGreaterThan(0);
        expect(list.every((i) => level(i.chartID) >= 17.5 && level(i.chartID) <= 18.2 && (i.target === null) === (goal === "none"))).toBe(true);
      }
    }
    const spread = only({ goal: "none", from: 16, to: 18 }).map((i) => level(i.chartID));
    expect(spread).toHaveLength(6);
    expect(spread[5]! - spread[0]!).toBeGreaterThan(1.5);
    expect(only({ goal: "none", from: 15.5 }).every((i) => level(i.chartID) >= 15.5)).toBe(true);
    expect(only({ goal: "none", to: 15.5 }).every((i) => level(i.chartID) <= 15.5)).toBe(true);
    expect(only({ goal: "none", from: 21, to: 22 })).toEqual([]);
  });
  it("sobe só o score, só o clear ou só o UC, em mapas já jogados", () => {
    const score = only({ goal: "score" });
    expect(score).toHaveLength(6);
    expect(score.every((i) => i.target!.score > pb.get(i.chartID)!.score && i.target!.lamp === pb.get(i.chartID)!.lamp)).toBe(true);
    const clear = only({ goal: "clear" });
    expect(clear.length).toBeGreaterThan(0);
    expect(clear.every((i) => i.target!.score === pb.get(i.chartID)!.score && i.target!.lamp !== pb.get(i.chartID)!.lamp)).toBe(true);
    const close = player(1, 0, Object.fromEntries(["C200", "C202", "C204"].map((id) => [id, [9_996_000, "MAXXIVE CLEAR"]])));
    const uc = only({ goal: "uc" }, close);
    expect(uc.length).toBeGreaterThan(0);
    expect(uc.every((i) => i.target!.lamp === "ULTIMATE CHAIN" && ["C200", "C202", "C204"].includes(i.chartID))).toBe(true);
  });
  it("encontra mapas abaixo do B50, onde nada dá volforce", () => {
    const strong = player(1, 20_000);
    const low = { from: 15, to: 16 };
    expect(strong.recommendations.some((r) => r.chart.levelNum <= 16)).toBe(false);
    for (const goal of ["any", "score", "clear"] as const) for (const effort of EFFORTS) {
      const list = only({ goal, effort, ...low }, strong);
      // O jogador inventado tem poucos clears a que possa chegar.
      expect(list.length, `${goal} ${effort}`).toBeGreaterThanOrEqual(goal === "clear" ? 1 : 6);
      expect(list.every((i) => i.target && level(i.chartID) >= 15 && level(i.chartID) <= 16)).toBe(true);
    }
    const scores = new Map(strong.summary.rated.map((r) => [r.pb.chartID, r.pb.scoreData]));
    expect(only({ goal: "score", ...low }, strong).every((i) => i.target!.score > scores.get(i.chartID)!.score)).toBe(true);
    // Os que dão volforce continuam primeiro.
    const gains = new Set(strong.recommendations.map((r) => r.chart.chartID));
    expect(only({ goal: "any", size: 5 }, strong).filter((i) => gains.has(i.chartID))).toHaveLength(Math.min(5, gains.size));
  });
  it("varia os níveis dentro do intervalo, por ordem, sem ficar preso às pontas", () => {
    let seed = 1;
    const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const goal of ["none", "any"] as const) {
      const seen = new Map<number, number>();
      for (let k = 0; k < 60; k++) {
        const levels = buildSession(me, index, none, [{ ...newBlock("warmup"), size: 3, goal, from: 17, to: 18.4 }], [], dice).map((i) => level(i.chartID));
        expect(levels).toHaveLength(3);
        if (goal === "none") expect(levels).toEqual([...levels].sort((a, b) => a - b));
        for (const l of levels) seen.set(l, (seen.get(l) ?? 0) + 1);
      }
      // 15 níveis no intervalo: todos aparecem e nenhum domina.
      expect(seen.size, goal).toBe(15);
      expect(Math.max(...seen.values()), goal).toBeLessThan(40);
    }
  });
  it("não repete sempre os poucos mapas que dão volforce", () => {
    const strong = player(1, 20_000);
    const levels = [...new Set(strong.recommendations.map((r) => r.chart.levelNum))].sort((x, y) => x - y);
    let seed = 7;
    const dice = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const lowest = levels[0]!;
    const seen = new Set<string>();
    for (let k = 0; k < 30; k++) for (const i of buildSession(strong, index, none, [{ ...newBlock("p1"), size: 3, goal: "any", from: 15, to: lowest }], [], dice)) seen.add(i.chartID);
    expect(seen.size).toBeGreaterThan(20);
  });
  it("segue a ordem escolhida, com os mapas à mão a seguir à primeira parte", () => {
    const mine = addItem([], "C299", me);
    const blocks = [{ ...newBlock("p2"), size: 2 }, { ...DEFAULT_BLOCKS[0]!, size: 2 }, { ...newBlock("p1"), size: 2 }];
    const items = buildSession(me, index, none, blocks, mine, random);
    expect(phaseOrder(items)).toEqual(["p2", "custom", "warmup", "p1"]);
    expect(new Set(items.map((i) => i.chartID)).size).toBe(7);
    expect(phaseOrder(mine)).toEqual(["custom"]);
  });
  it("troca mapas dentro das regras da parte, mesmo que ela já não exista", () => {
    const b = { ...newBlock("p1"), size: 3, goal: "none" as const, from: 16, to: 17 };
    const items = buildSession(me, index, none, [b], [], random);
    for (const blocks of [[b], []]) {
      const next = swapItem(items, items[1]!.chartID, me, index, none, blocks, random)[1]!;
      expect(next.chartID).not.toBe(items[1]!.chartID);
      expect(next).toMatchObject({ phase: "p1", target: null });
      expect(Math.abs(level(next.chartID) - level(items[1]!.chartID))).toBeLessThanOrEqual(1);
    }
  });
  it("lê as opções antigas e ignora o que estiver estragado", () => {
    const old = cleanBlocks({ sizes: { warmup: 5, farm: 99 }, kinds: { farm: "new" } })!;
    expect(old.map((b) => [b.id, b.size, b.kind])).toEqual([["warmup", 5, "played"], ["safe", 3, "mixed"], ["farm", 5, "new"], ["risk", 2, "mixed"]]);
    expect(old.every(isUsual)).toBe(true);
    expect(cleanBlocks(null)).toBeNull();
    const good: Block = { ...newBlock("p1"), name: "Treta", from: 18, to: 18.5 };
    expect(cleanBlocks([good, good, null, { id: "custom" }, { id: "a b" }, { id: "p2", size: -1, goal: "x" }])).toEqual([good, { ...newBlock("p2"), size: 0 }]);
    expect(cleanBlocks(Array.from({ length: 20 }, (_, i) => newBlock(`p${i}`)))).toHaveLength(8);
    expect(isUsual({ ...DEFAULT_BLOCKS[0]!, from: 17 })).toBe(false);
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
    expect(after.radar.withEx.sources.tsumami.find((s) => s.rated.pb.chartID === goal.chart.chartID)!.points / 100).toBeCloseTo(goal.worth, 5);
  });
  it("a lista completa do radar filtra e ordena sem perder mapas", () => {
    const goals = radarGoals("tsumami", me.radar.withEx, me.summary.rated, index, me.model!);
    const all = { level: null, top: null, played: "" } as const;
    expect(goals.length).toBeGreaterThan(10);
    expect(arrangeRadarGoals(goals, all, "gain", index)).toEqual(goals);
    const fresh = arrangeRadarGoals(goals, { ...all, played: "new" }, "gain", index), old = arrangeRadarGoals(goals, { ...all, played: "played" }, "gain", index);
    expect(fresh.every((g) => !g.current) && old.every((g) => g.current)).toBe(true);
    expect(fresh.length + old.length).toBe(goals.length);
    expect(arrangeRadarGoals(goals, { ...all, level: 18 }, "gain", index).every((g) => Math.floor(g.chart.levelNum) === 18)).toBe(true);
    const near = arrangeRadarGoals(goals, { ...all, top: 18 }, "gain", index);
    expect(near.length).toBeGreaterThan(0);
    expect(near.length).toBeLessThan(goals.length);
    expect(near.every((g) => index.features.get(g.chart.chartID)!.d <= 18)).toBe(true);
    const levels = arrangeRadarGoals(goals, all, "easiest", index).map((g) => g.chart.levelNum);
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(arrangeRadarGoals(goals, all, "hardest", index)[0]!.chart.levelNum).toBe(Math.max(...levels));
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
