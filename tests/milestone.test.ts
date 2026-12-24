import { CHART_INDEX_SITE } from "../src/config.ts";
import { describe, expect, it } from "vitest";
import { exShare, gameRadar, radarPoints } from "../src/lib/gameRadar.ts";
import { nextMilestones, planMilestone } from "../src/lib/milestone.ts";
import type { Recommendation } from "../src/lib/recommend.ts";
import type { ChartEntry } from "../src/lib/types.ts";
import type { RatedPb, VolforceSummary } from "../src/lib/volforce.ts";
import { chartViewUrl } from "../src/lib/format.ts";

const rated = (id: string, vf: number, song = id, score = 9_800_000, levelNum = 18) =>
  ({ vf, pb: { chartID: id, songID: song, scoreData: { score } }, chart: { levelNum } }) as unknown as RatedPb;
const summary = (vfs: number[]): VolforceSummary => {
  const all = vfs.map((vf, i) => rated(`P${i}`, vf)).sort((a, b) => b.vf - a.vf);
  return { rated: all, b50: all.slice(0, 50), total: all.slice(0, 50).reduce((s, r) => s + r.vf, 0), floor: all[49]?.vf ?? 0 };
};
const rec = (id: string, vf: number, probability: number) =>
  ({ chart: { chartID: id }, target: { vf }, probability }) as unknown as Recommendation;

describe("nextMilestones", () => {
  it("dá o próximo grau e a próxima classe", () => {
    expect(nextMilestones(18.004)).toEqual([{ label: "Eldora II", total: 18.25 }, { label: "Crimson I", total: 19 }]);
    expect(nextMilestones(15.8)).toEqual([{ label: "Coral I", total: 16 }]);
    expect(nextMilestones(20.674)).toEqual([{ label: null, total: 20.75 }, { label: "Imperial II", total: 21 }]);
    expect(nextMilestones(25)).toEqual([]);
  });
  it("entre graus afastados há metas de 0.25", () => {
    const totals = (vf: number) => nextMilestones(vf).map((m) => m.total);
    expect(totals(20.017)).toEqual([20.25, 21]);
    expect(totals(20.25)).toEqual([20.5, 21]);
    // A meta calhava no próprio grau: fica só o grau.
    expect(totals(20.8)).toEqual([21]);
    expect(nextMilestones(12.1)).toEqual([{ label: null, total: 12.25 }, { label: "Dandelion II", total: 12.5 }, { label: "Cyan I", total: 14 }]);
    // Sem mais graus, continua a haver metas.
    expect(nextMilestones(23.4)).toEqual([{ label: null, total: 23.5 }]);
  });
});

describe("planMilestone", () => {
  const base = summary(Array(50).fill(0.4)); // total 20
  it("recalcula o B50 a cada passo", () => {
    const plan = planMilestone(base, [rec("A", 0.42, 0.9), rec("P0", 0.41, 0.8)], 20.03);
    expect(plan).toMatchObject({ reached: true, total: 20.03 });
    expect(plan.steps.map((s) => [s.rec.chart.chartID, s.gain])).toEqual([["A", 0.02], ["P0", 0.01]]);
  });
  it("tira o que não faz falta, a começar pelo mais difícil", () => {
    const plan = planMilestone(base, [rec("EASY", 0.41, 0.9), rec("HARD", 0.45, 0.25), rec("MID", 0.44, 0.5)], 20.04);
    expect(plan.reached).toBe(true);
    expect(plan.steps.map((s) => s.rec.chart.chartID)).toEqual(["MID"]);
  });
  it("diz até onde se chega quando não dá", () => {
    expect(planMilestone(base, [rec("A", 0.42, 0.9), rec("LOW", 0.39, 1)], 21)).toMatchObject({ reached: false, total: 20.02 });
    expect(planMilestone(base, [], 20).steps).toEqual([]);
  });
});

describe("radar como no jogo", () => {
  it("bate com o exemplo publicado (nível 17, Tsumami 163, 98.22%)", () => {
    expect(radarPoints(17, 163, 9_822_000)).toBeCloseTo(282.1737, 3);
  });
  it("dá pontos de EX score só perto do máximo", () => {
    // Exemplo publicado: nível 17, 2024 notas, máximo 4414, EX 4317 (faltam 97 de 126.24).
    expect(exShare(17, 4317, 4414, 2024)).toBeCloseTo(29.24 / 126.24, 5);
    expect(exShare(17.8, 4280, 4414, 2024)).toBe(0);
    expect(exShare(18.5, 7000, 7000, 2500)).toBe(1);
    expect(exShare(18.5, 7000 * 0.983, 7000, 2500)).toBeCloseTo(0.5);
    expect(exShare(17, 4317, null, 2024)).toBe(0);
  });
  it("só conta o EX score se se pedir", () => {
    const chart = { chartID: "A", maxEx: 5000, maxChain: 2000, jacket: null, radar: { notes: 200, peak: 0, tsumami: 0, tricky: 0, handtrip: 0, onehand: 0 } } as unknown as ChartEntry;
    const pb = rated("A", 0, "A", 10_000_000, 20);
    pb.pb.scoreData.optional = { exScore: 5000 };
    expect(gameRadar([pb], [chart]).values.notes).toBeCloseTo(5);
    expect(gameRadar([pb], [chart], false).values.notes).toBeCloseTo(3.75);
  });
  it("conta uma dificuldade por música, até 50, e limita o valor a 200", () => {
    const radar = (peak: number) => ({ notes: 100, peak, tsumami: 0, tricky: 0, handtrip: 0, onehand: 0 });
    const ids = Array.from({ length: 60 }, (_, i) => `C${i}`);
    const charts = [...ids, "X"].map((chartID) => ({ chartID, radar: radar(293) }) as unknown as ChartEntry);
    const g = gameRadar([...ids.map((id) => rated(id, 0, id, 10_000_000, 20)), rated("X", 0, "C0", 10_000_000, 1)], charts);
    expect(g.sources.notes).toHaveLength(50);
    expect(g.values.peak).toBeCloseTo(187.5);
    expect(radarPoints(20, 200, 10_000_000, 1)).toBeCloseTo(500);
    expect(g.values.notes).toBeCloseTo(93.75);
    expect(g.values.tsumami).toBe(0);
  });
});

it("aponta para a página certa do chart", () => {
  expect(chartViewUrl({ gameID: 1, difficulty: "MXM" } as ChartEntry)).toBe(`${CHART_INDEX_SITE}/s/0001/5/`);
  expect(chartViewUrl({ gameID: 2330, difficulty: "XCD" } as ChartEntry)).toBe(`${CHART_INDEX_SITE}/s/2330/4x/`);
});
