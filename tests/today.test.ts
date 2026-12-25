import { describe, expect, it } from "vitest";
import { VISIT_GAP_MS } from "../src/config.ts";
import { decodeGoals } from "../src/lib/companion.ts";
import { cleanGoals } from "../src/lib/goals.ts";
import type { Goals } from "../src/lib/goals.ts";
import { cleanMet, findMet, mergeMet, unseenMet, withRecords } from "../src/lib/met.ts";
import type { Met } from "../src/lib/met.ts";
import type { Recommendation } from "../src/lib/recommend.ts";
import { pickToday, recentCharts } from "../src/lib/today.ts";
import type { ChartEntry, Lamp } from "../src/lib/types.ts";
import { addVisit, changesSince, takeSnapshot } from "../src/lib/visits.ts";
import { chartVolforce, sumVolforce } from "../src/lib/volforce.ts";
import type { RatedPb, VolforceSummary } from "../src/lib/volforce.ts";

type Play = [id: string, score: number, lamp: Lamp, at?: number | null];
const LEVEL = 18;
const summary = (plays: Play[]): VolforceSummary => {
  const rated = plays.map(([chartID, score, lamp, timeAchieved = null]) =>
    ({ vf: chartVolforce(LEVEL, score, lamp), pb: { chartID, timeAchieved, scoreData: { score, lamp } }, chart: { levelNum: LEVEL } }) as unknown as RatedPb)
    .sort((a, b) => b.vf - a.vf);
  const b50 = rated.slice(0, 50);
  return { rated, b50, total: sumVolforce(b50.map((r) => r.vf)), floor: b50[49]?.vf ?? 0 };
};
const goal = { score: 9_800_000, lamp: "EXCESSIVE CLEAR" as Lamp };

describe("objetivos cumpridos", () => {
  it("guarda o recorde de partida e depois diz quanto rendeu", () => {
    const before = summary([["a", 9_600_000, "CLEAR"], ["z", 9_000_000, "CLEAR"]]);
    const goals = withRecords({ a: { target: goal, at: 10 }, n: { target: goal, at: 10 }, c: { target: null, at: 10 } }, before);
    expect(goals).toMatchObject({ a: { from: { score: 9_600_000, lamp: "CLEAR" }, at: 11 }, n: { from: null, at: 11 }, c: { target: null, at: 10 } });
    expect(withRecords(goals, before)).toBe(goals);
    expect(findMet(goals, before, 50)).toEqual([]);

    const after = summary([["a", 9_810_000, "MAXXIVE CLEAR", 40], ["n", 9_800_000, "EXCESSIVE CLEAR", 5], ["z", 9_000_000, "CLEAR"]]);
    const met = findMet(goals, after, 50);
    expect(met.map((m) => [m.chartID, m.at, m.score, m.lamp])).toEqual([["a", 40, 9_810_000, "MAXXIVE CLEAR"], ["n", 50, 9_800_000, "EXCESSIVE CLEAR"]]);
    expect(met[0]!.gain).toBeCloseTo(chartVolforce(LEVEL, 9_810_000, "MAXXIVE CLEAR") - chartVolforce(LEVEL, 9_600_000, "CLEAR"), 9);
    expect(met[1]!.gain).toBeCloseTo(chartVolforce(LEVEL, 9_800_000, "EXCESSIVE CLEAR"), 9);
  });
  it("com o B50 cheio, o ganho desconta o mapa que saiu", () => {
    const fifty = Array.from({ length: 50 }, (_, i): Play => [`p${i}`, 9_700_000, "CLEAR"]);
    const [met] = findMet({ n: { target: goal, at: 1, from: null } }, summary([...fifty, ["n", 9_800_000, "EXCESSIVE CLEAR"]]), 9);
    expect(met!.gain).toBeCloseTo(chartVolforce(LEVEL, 9_800_000, "EXCESSIVE CLEAR") - chartVolforce(LEVEL, 9_700_000, "CLEAR"), 9);
  });
  it("só score ou só clear não chega, e sem recorde de partida o ganho é desconhecido", () => {
    const goals: Goals = { a: { target: goal, at: 1 } };
    expect(findMet(goals, summary([["a", 9_990_000, "CLEAR"]]), 9)).toEqual([]);
    expect(findMet(goals, summary([["a", 9_700_000, "ULTIMATE CHAIN"]]), 9)).toEqual([]);
    const done = summary([["a", 9_900_000, "ULTIMATE CHAIN"]]);
    expect(findMet(goals, done, 9)[0]!.gain).toBeNull();
    // Já cumprido: não ganha um recorde de partida que daria um ganho de zero.
    expect(withRecords(goals, done)).toBe(goals);
  });
  it("dois aparelhos chegam à mesma lista, sem repetidos", () => {
    const m = (chartID: string, at: number, gain: number | null): Met => ({ chartID, target: goal, score: 9_800_000, lamp: goal.lamp, at, gain });
    const pc = [m("b", 9, 0.01), m("a", 5, null)], phone = [m("a", 7, 0.02), m("b", 8, 0.01)];
    const both = mergeMet(pc, phone);
    expect(both).toEqual([m("b", 8, 0.01), m("a", 7, 0.02)]);
    expect(mergeMet(phone, pc)).toEqual(both);
    expect(mergeMet(both, pc)).toBe(both);
    expect(mergeMet([], [])).toEqual([]);
  });
  it("passa pelo plugin e ignora dados estragados", () => {
    const met: Met = { chartID: "a", target: goal, score: 9_800_000, lamp: goal.lamp, at: 5, gain: null };
    const shared = { userId: 1, readAt: 2, goals: { a: { target: goal, at: 1, from: null } }, met: [met] };
    expect(decodeGoals(JSON.stringify(shared))).toEqual(shared);
    expect(decodeGoals(JSON.stringify({ userId: 1, readAt: 2, goals: {} }))).toEqual({ userId: 1, readAt: 2, goals: {} });
    expect(cleanMet([met, null, { ...met, at: "x" }, { ...met, target: null }, { ...met, lamp: "NADA" }])).toEqual([met]);
    expect(cleanMet({})).toEqual([]);
    expect(cleanGoals({ a: { target: goal, at: 1, from: { score: "x" } } })).toEqual({});
  });
});

describe("visitas", () => {
  const snap = (at: number, plays: Play[] = []) => takeSnapshot(summary(plays), at);
  it("compara com a visita anterior, e atualizar a meio não a muda", () => {
    const first = addVisit(null, snap(100));
    expect(first.base).toBeNull();
    const second = addVisit(first, snap(200));
    expect(second.base!.at).toBe(100);
    expect(addVisit(second, snap(300)).base!.at).toBe(100);
    expect(addVisit(second, snap(200))).toBe(second);
    expect(addVisit(second, snap(201 + VISIT_GAP_MS)).base!.at).toBe(200);
  });
  it("diz o que melhorou", () => {
    const base = snap(1, [["a", 9_600_000, "CLEAR"], ["b", 9_700_000, "CLEAR"], ["c", 9_000_000, "CLEAR"]]);
    const now = summary([["a", 9_600_000, "EXCESSIVE CLEAR"], ["b", 9_700_000, "CLEAR"], ["c", 9_100_000, "CLEAR"], ["n", 9_900_000, "CLEAR"]]);
    const changes = changesSince(base, now)!;
    expect(changes.improved.map((i) => [i.current.pb.chartID, i.before?.score ?? null])).toEqual([["n", null], ["a", 9_600_000], ["c", 9_000_000]]);
    expect(changes.fresh).toBe(1);
    expect(changes.gain).toBeCloseTo(now.total - base.total, 9);
    expect(changesSince(null, now)).toBeNull();
  });
});

describe("mapas para hoje", () => {
  const rec = (id: string, meter: number) => ({ chart: { chartID: id }, meter, probability: 1 - meter / 10 }) as unknown as Recommendation;
  it("um fácil, um médio e um difícil, sem os que já têm objetivo", () => {
    const all = [rec("h1", 5), rec("h2", 4), rec("m1", 3), rec("e1", 1), rec("e2", 2)];
    const ids = (skip: string[]) => pickToday(all, new Set(skip)).map((r) => r.chart.chartID);
    expect(ids([])).toEqual(["e1", "m1", "h1"]);
    expect(ids(["m1"])).toEqual(["e1", "h2", "h1"]);
    expect(pickToday([], new Set())).toEqual([]);
  });
});

describe("avisos", () => {
  it("um objetivo cumprido só é novidade uma vez, mesmo com outra data", () => {
    const m = (at: number, score = 9_800_000): Met => ({ chartID: "a", target: { score, lamp: "CLEAR" }, score, lamp: "CLEAR", at, gain: null });
    expect(unseenMet([m(5)], [])).toHaveLength(1);
    expect(unseenMet([m(5)], [m(9)])).toEqual([]);
    expect(unseenMet([m(5, 9_900_000)], [m(9)])).toHaveLength(1);
  });
  it("mapas novos: só os dos últimos 60 dias, do mais recente para o mais antigo", () => {
    const list = [["old", "2026-10-01"], ["b", "2026-11-12"], ["none", undefined], ["a", "2026-12-20"]].map(([chartID, date]) => ({ chartID, date }) as ChartEntry);
    expect(recentCharts(list, Date.UTC(2026, 11, 25)).map((c) => c.chartID)).toEqual(["a", "b"]);
  });
});
