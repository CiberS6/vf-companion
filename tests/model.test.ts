import { describe, expect, it } from "vitest";
import {
  buildChartIndex, expectedLnError, fitLine, fitModel, fitSamples, lnError, normalCdf, predictLnError, comboProbability, nearCost, predict,
  robustSigma, scoreProbability,
} from "../src/lib/model.ts";
import type { Sample } from "../src/lib/model.ts";
import { checkGoal, easiestForGain, evaluateGoal, gainFor, goalTable, nextGoal, TABLE_LAMPS } from "../src/lib/goal.ts";
import { difficultyOf, groupByMeter, jointProbability, lampChanceFor, lampProbability, meterFor, meterOf, meterRange, recommend, recommendUc, sameAs } from "../src/lib/recommend.ts";
import { fitSkills, radarZScores, relativeSkills, skillEffect, skillStrength } from "../src/lib/skills.ts";
import type { ChartEntry, Lamp, PbsBody } from "../src/lib/types.ts";
import { summarizeVolforce } from "../src/lib/volforce.ts";

const chart = (chartID: string, levelNum: number, sTier: number | null, notes = 100): ChartEntry => ({
  chartID, gameID: 1, maxEx: null, maxChain: null, jacket: null, title: chartID, artist: "", aliases: [], difficulty: "MXM", levelNum, sTier,
  radar: { notes, peak: 50, tsumami: 50, tricky: 50, handtrip: 50, onehand: 50 },
});
const body = (rows: [string, number, number, Lamp][]): PbsBody => ({
  pbs: rows.map(([chartID, , score, lamp]) => ({
    chartID, songID: "S", timeAchieved: null, scoreData: { score, lamp, grade: "" }, calculatedData: {},
  })),
  charts: rows.map(([chartID, levelNum], i) => ({
    chartID, legacyChartID: "", level: "", levelNum, difficulty: "MXM", versions: [], data: { inGameID: i },
  })),
  songs: [{ id: "S", title: "", artist: "" }],
});

describe("modelo", () => {
  it("calcula a normal acumulada", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 4);
    expect(normalCdf(-1.96)).toBeCloseTo(0.025, 4);
  });
  it("limita o erro mínimo", () => {
    expect(lnError(10_000_000)).toBe(Math.log(1000));
  });
  it("usa o sTier, depois a mediana do nível, depois o nível + 0.25", () => {
    const ix = buildChartIndex([chart("A", 18, 18.2), chart("B", 18, 18.6), chart("C", 18, null), chart("D", 15, null)]);
    expect(ix.features.get("A")!.d).toBe(18.2);
    expect(ix.features.get("C")!.d).toBeCloseTo(18.4);
    expect(ix.features.get("D")!.d).toBe(15.25);
  });
  it("puxa o declive para 1 e respeita o mínimo", () => {
    expect(fitLine([{ d: 18, y: 11 }]).b).toBe(1);
    const down = Array.from({ length: 200 }, (_, i) => ({ d: 17 + i / 50, y: 20 - i / 50 }));
    expect(fitLine(down).b).toBe(0.2);
  });
  it("limita sigma", () => {
    expect(robustSigma([0, 0, 0])).toBe(0.25);
    expect(robustSigma([-9, 0, 9])).toBe(1);
  });
  it("dá 50% ao score previsto e desce com o objetivo", () => {
    const mu = lnError(9_900_000);
    expect(scoreProbability(9_900_000, mu, 0.5)).toBeCloseTo(0.5, 6);
    expect(scoreProbability(9_950_000, mu, 0.5)).toBeLessThan(0.5);
  });
  it("aproxima a previsão do PB nos charts já jogados", () => {
    const m = { a: 0, b: 0.6, sigma: 0.5, count: 50, experience: 19, easiest: 10, skills: null, skillsInPredictions: true };
    const f = { level: 19, d: 19, z: null };
    expect(predictLnError(m, f, null)).toBeCloseTo(11.4);
    expect(predictLnError(m, f, 9_900_000)).toBeCloseTo(0.5 * lnError(9_900_000) + 0.5 * 11.4);
  });
  it("sobe o erro mais depressa fora da experiência do jogador", () => {
    const m = { a: 0, b: 0.4, sigma: 0.5, count: 50, experience: 16, easiest: 10, skills: null, skillsInPredictions: true };
    expect(expectedLnError(m, { level: 16, d: 16, z: null })).toBeCloseTo(6.4);
    expect(expectedLnError(m, { level: 17, d: 17, z: null })).toBeCloseTo(6.4 + 0.75);
  });
  it("exclui scores abaixo de 8M e charts muito fáceis", () => {
    const s = fitSamples(
      summarizeVolforce(body([["A", 19, 9_900_000, "CLEAR"], ["B", 19, 7_900_000, "FAILED"], ["C", 16, 9_900_000, "CLEAR"]])),
      buildChartIndex([]));
    expect(s.map((x) => x.pb.chartID)).toEqual(["A"]);
  });
});

describe("skills", () => {
  it("normaliza o radar dentro do nível", () => {
    const z = radarZScores([chart("A", 18, null, 90), chart("B", 18, null, 110), chart("C", 20, null, 500)]);
    expect(z.get("A")![0]).toBeCloseTo(-1);
    expect(z.get("B")![0]).toBeCloseTo(1);
    expect(z.get("A")![1]).toBe(0);
  });
  it("encontra a skill forte e a fraca", () => {
    const rows = Array.from({ length: 300 }, (_, i) => {
      const z = [Math.sin(i), Math.cos(i * 2), Math.sin(i * 3), Math.cos(i * 5), Math.sin(i * 7), Math.cos(i * 11)];
      return { z, r: 0.1 + 0.5 * z[0]! - 0.4 * z[4]! };
    });
    const fit = fitSkills(rows)!;
    expect(fit.coef[0]).toBeGreaterThan(0.4);
    expect(fit.coef[4]).toBeLessThan(-0.3);
    expect(Math.abs(fit.coef[2]!)).toBeLessThan(0.05);
    expect(skillEffect(fit, null)).toBe(0);
  });
  it("compara as skills entre si quando todas saem negativas", () => {
    const rel = relativeSkills({ c0: 0, coef: [-0.1, -0.1, -0.3, -0.1, -0.1, 0.1] });
    expect(rel.reduce((s, v) => s + v, 0)).toBeCloseTo(0);
    expect(rel[5]).toBeCloseTo(0.2);
    expect(rel[2]).toBeCloseTo(-0.2);
  });
  it("põe as skills numa escala de 0 a 100, com o esperado em 50", () => {
    expect([0, 0.08, -0.08, 0.16, 5, -5].map(skillStrength)).toEqual([50, 60, 40, 70, 100, 0]);
  });
  it("não calcula skills com menos de 100 PBs", () => {
    expect(fitSkills(Array.from({ length: 99 }, () => ({ z: [0, 0, 0, 0, 0, 0], r: 0 })))).toBeNull();
  });
});

describe("recomendações", () => {
  const sample = (d: number, score: number, lamp: Lamp): Sample => ({
    level: d, d, z: null, y: lnError(score),
    pb: { chartID: "", songID: "", timeAchieved: null, scoreData: { score, lamp, grade: "" }, calculatedData: {} },
  });
  it("mede o lamp só nos PBs que chegaram ao score", () => {
    const five = <T,>(x: T) => Array<T>(5).fill(x);
    const s = [...five(sample(19, 9_900_000, "MAXXIVE CLEAR")), ...five(sample(19, 9_900_000, "CLEAR")), ...five(sample(19, 9_000_000, "FAILED"))];
    expect(lampProbability(s, 19, 9_900_000, "MAXXIVE CLEAR")).toBe(0.5);
    expect(lampProbability(s.slice(0, 9), 19, 9_900_000, "CLEAR")).toBeNull();
  });

  // 60 PBs em nível 19: S com MAXXIVE, exceto L, que tem o mesmo score só com CLEAR.
  const ids = Array.from({ length: 60 }, (_, i) => `P${i}`);
  const played = body([
    ...ids.map((id): [string, number, number, Lamp] => [id, 19, 9_920_000, "MAXXIVE CLEAR"]),
    ["L", 19, 9_920_000, "CLEAR"], ["M", 19, 9_890_000, "MAXXIVE CLEAR"],
  ]);
  const index = buildChartIndex([...ids, "L", "M", "NEW"].map((id) => chart(id, 19, 19)).concat(chart("EASY", 15, null)));
  const summary = summarizeVolforce(played);
  const samples = fitSamples(summary, index);
  const model = fitModel(samples, true);
  const recs = recommend(summary, index, model, samples);

  it("sugere só o lamp quando o score já chega", () => {
    const harder = buildChartIndex(index.charts.map((c) => (c.chartID === "L" ? { ...c, levelNum: 20 } : c)));
    const b = body([...ids.map((id): [string, number, number, Lamp] => [id, 19, 9_920_000, "MAXXIVE CLEAR"]),
      ["L", 20, 9_920_000, "CLEAR"]]);
    const s = summarizeVolforce(b);
    const rec = recommend(s, harder, model, samples).find((r) => r.chart.chartID === "L")!;
    expect(rec).toMatchObject({ needsScore: false, needsLamp: true, target: { score: 9_920_000, lamp: "MAXXIVE CLEAR" } });
    // Só o clear, num mapa já jogado: metade do que os PBs fariam supor, e ainda menos por ser um 20.
    expect(rec.probability).toBeGreaterThan(0.25);
    expect(rec.probability).toBeLessThan(0.35);
    expect(rec.gain).toBeCloseTo(rec.target.vf - rec.current!.vf, 6);
  });
  it("nunca sugere UC, ganhos nulos ou charts sem hipótese de entrar no B50", () => {
    expect(recs.every((r) => r.target.lamp !== "ULTIMATE CHAIN" && r.gain >= 0.001 && r.probability >= 0.15)).toBe(true);
    expect(recs.some((r) => r.chart.chartID === "EASY")).toBe(false);
  });
  it("ordena por ganho vezes probabilidade, um objetivo por chart", () => {
    const value = recs.map((r) => r.gain * r.probability);
    expect(value).toEqual([...value].sort((a, b) => b - a));
    expect(new Set(recs.map((r) => r.chart.chartID)).size).toBe(recs.length);
  });
  it("usa o 50.º lugar como base nos charts fora do B50", () => {
    const few = summarizeVolforce(body([["P0", 19, 9_920_000, "MAXXIVE CLEAR"]]));
    const rec = recommend(few, index, model, samples).find((r) => r.chart.chartID === "NEW")!;
    expect(rec.current).toBeNull();
    expect(rec.gain).toBe(rec.target.vf);
  });
  it("converte a probabilidade em 5 níveis de dificuldade", () => {
    expect([0.95, 0.8, 0.79, 0.6, 0.4, 0.39, 0.25, 0.24, 0.15].map(meterOf)).toEqual([1, 1, 2, 2, 3, 4, 4, 5, 5]);
    const groups = groupByMeter(recs);
    expect(Object.values(groups).flat()).toHaveLength(recs.length);
    expect(groups[1].every((r) => r.probability >= 0.8)).toBe(true);
  });
  it("dá objetivos abaixo de 9.70M a quem tem o 50.º lugar baixo", () => {
    const b = body(Array.from({ length: 60 }, (_, i): [string, number, number, Lamp] => [`E${i}`, 14, 9_800_000, "CLEAR"]));
    const ix = buildChartIndex([chart("HARD", 16, 15), chart("TOO_HARD", 19, 19), ...Array.from({ length: 60 }, (_, i) => chart(`E${i}`, 14, null))]);
    const s = summarizeVolforce(b);
    const sm = fitSamples(s, ix);
    const all = recommend(s, ix, fitModel(sm, true), sm);
    const rec = all.find((r) => r.chart.chartID === "HARD");
    expect(all.some((r) => r.chart.chartID === "TOO_HARD")).toBe(false);
    expect(rec?.kind).toBe("new");
    expect(rec!.target.score).toBeLessThan(9_700_000);
  });
  const goal = (id: string, score: number, lamp: Lamp) =>
    evaluateGoal(index.charts.find((c) => c.chartID === id)!, score, lamp, summary, index, model, samples);
  it("um objetivo mais difícil nunca tem mais hipótese do que um mais fácil", () => {
    const lamps: Lamp[] = ["CLEAR", "EXCESSIVE CLEAR", "MAXXIVE CLEAR", "ULTIMATE CHAIN"];
    const strong = { ...model, a: model.a - 2.5 };
    let checked = 0;
    const tuned = { ...model, newLamps: { CLEAR: { shift: -0.5, slope: 0 }, "EXCESSIVE CLEAR": { shift: -1.5, slope: 0 }, "MAXXIVE CLEAR": { shift: -2.5, slope: -0.5 } } };
    for (const m of [model, strong, tuned]) for (const id of ["NEW", "L", "P0"]) {
      const c = index.charts.find((x) => x.chartID === id);
      if (!c) continue;
      const p = (score: number, lamp: Lamp) => evaluateGoal(c, score, lamp, summary, index, m, samples).probability ?? NaN;
      const now = summary.rated.find((r) => r.pb.chartID === id)?.pb.scoreData.score ?? 0;
      const scores = [9_300_000, 9_700_000, 9_900_000, 9_950_000, 9_980_000, 9_995_000].filter((s) => s > now);
      const puc = p(10_000_000, "PERFECT ULTIMATE CHAIN");
      for (const [i, s] of scores.entries()) for (const [j, l] of lamps.entries()) {
        // Sem base para estimar não há número, e não há nada para comparar.
        const harder = p(s, l);
        const easier = [j ? p(s, lamps[j - 1]!) : 1, i ? p(scores[i - 1]!, l) : 1].filter((x) => !Number.isNaN(x));
        if (Number.isNaN(harder)) continue;
        checked++;
        expect(harder).toBeGreaterThanOrEqual(puc - 1e-9);
        for (const e of easier) expect(harder).toBeLessThanOrEqual(e + 0.01);
      }
    }
    expect(checked).toBeGreaterThan(30);
  });
  it("a tabela e o mais fácil para um ganho usam os mesmos números da calculadora", () => {
    for (const id of ["NEW", "P0"]) {
      const c = index.charts.find((x) => x.chartID === id)!;
      const now = summary.rated.find((r) => r.pb.chartID === id)?.pb.scoreData;
      const evaluate = (score: number, lamp: Lamp) => evaluateGoal(c, score, lamp, summary, index, model, samples);
      const gain = gainFor(c, summary);
      const { rows, puc, best } = goalTable(evaluate, now);
      expect(rows.length).toBeGreaterThan(1);
      expect(rows[0]!.now).toBe(!!now);
      const cells = [...rows.flatMap((r) => r.cells), puc];
      for (const x of cells) expect(gain(x.score, x.lamp)).toBeCloseTo(x.gain, 6);
      for (const x of cells) expect(best!.gain * best!.probability!).toBeGreaterThanOrEqual(x.gain * (x.probability ?? 0));
      const found = easiestForGain(evaluate, gain, now, 0.005)!;
      expect(found.gain).toBeGreaterThanOrEqual(0.005);
      // Nenhum outro objetivo com esse ganho pode ser mais fácil.
      for (const lamp of TABLE_LAMPS) for (let s = Math.max(now?.score ?? 0, 9_000_000); s < 10_000_000; s += 50_000) {
        const g = evaluate(s, lamp);
        if (g.gain >= 0.005) expect(g.probability ?? 0).toBeLessThanOrEqual(found.probability! + 0.01);
      }
      expect(easiestForGain(evaluate, gain, now, 5)).toBeNull();
    }
  });
  it("começa no passo a seguir ao recorde", () => {
    expect(nextGoal({ score: 9_995_410, lamp: "ULTIMATE CHAIN" })).toEqual({ score: 10_000_000, lamp: "PERFECT ULTIMATE CHAIN" });
    expect(nextGoal({ score: 9_992_559, lamp: "MAXXIVE CLEAR" })).toEqual({ score: 9_992_559, lamp: "ULTIMATE CHAIN" });
    // Por passar: o objetivo é o clear, e nunca um FAILED melhor.
    expect(nextGoal({ score: 9_340_222, lamp: "FAILED" })).toEqual({ score: 9_340_222, lamp: "CLEAR" });
    expect(nextGoal({ score: 5_307_189, lamp: "FAILED" })).toEqual({ score: 9_000_000, lamp: "CLEAR" });
    expect(nextGoal(undefined)).toEqual({ score: 9_800_000, lamp: "EXCESSIVE CLEAR" });
    expect(nextGoal({ score: 9_850_000, lamp: "CLEAR" })).toEqual({ score: 9_900_000, lamp: "CLEAR" });
    expect(nextGoal({ score: 9_921_281, lamp: "CLEAR" })).toEqual({ score: 9_930_000, lamp: "CLEAR" });
    expect(nextGoal({ score: 9_850_000, lamp: "CLEAR" }, { score: 9_850_000, lamp: "MAXXIVE CLEAR" }).lamp).toBe("MAXXIVE CLEAR");
  });
  it("dá os mesmos números que a recomendação para o mesmo objetivo", () => {
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) {
      const g = goal(r.chart.chartID, r.target.score, r.target.lamp);
      expect(g.vf).toBe(r.target.vf);
      expect(g.gain).toBeCloseTo(r.gain, 6);
      expect(g.probability).toBeCloseTo(r.probability, 6);
      expect(g.meter).toBe(r.meter);
    }
  });
  it("nunca dá mais hipótese a um objetivo mais difícil", () => {
    // O lamp parece mais fácil a 9.90M porque só os mapas mais fáceis lá chegam.
    const lampChance = (s: number) => (s >= 9_900_000 ? 0.9 : 0.03);
    const p = (s: number) => jointProbability(s, 0, lnError(9_880_000), 0.5, lampChance)!;
    expect(p(9_800_000)).toBeGreaterThanOrEqual(p(9_900_000));
  });
  it("recalcula o ganho quando o objetivo muda", () => {
    const high = goal("NEW", 9_950_000, "MAXXIVE CLEAR");
    const low = goal("NEW", 9_920_000, "EXCESSIVE CLEAR");
    expect(high.gain).toBeGreaterThan(0);
    expect(low).toMatchObject({ gain: 0, inB50: false, newTotal: summary.total });
  });
  it("junta o objetivo ao que já está feito, sem nunca piorar", () => {
    expect(goal("P0", 9_000_000, "CLEAR"))
      .toMatchObject({ score: 9_920_000, lamp: "MAXXIVE CLEAR", gain: 0, alreadyDone: true, probability: 1 });
    expect(goal("P0", 9_000_000, "ULTIMATE CHAIN")).toMatchObject({ score: 9_920_000, lamp: "ULTIMATE CHAIN" });
  });
  it("trata 10M como PUC, mais difícil do que o UC, e o UC do que o MAXXIVE", () => {
    const puc = goal("NEW", 10_000_000, "CLEAR");
    const uc = goal("NEW", 9_900_000, "ULTIMATE CHAIN");
    expect(puc).toMatchObject({ lamp: "PERFECT ULTIMATE CHAIN", noEstimate: null });
    expect(puc.probability!).toBeLessThanOrEqual(uc.probability!);
    expect(uc.probability!).toBeLessThanOrEqual(goal("NEW", 9_900_000, "MAXXIVE CLEAR").probability!);
  });
  it("quanto menos nears faltam, mais fácil o UC e o PUC", () => {
    const at = (lamp: "ULTIMATE CHAIN" | "PERFECT ULTIMATE CHAIN", nears: number) =>
      comboProbability(lamp, null, Math.log(nears * nearCost(1000)), 0.5, 1000);
    for (const lamp of ["ULTIMATE CHAIN", "PERFECT ULTIMATE CHAIN"] as const) {
      const all = [1, 2, 4, 8, 16, 32, 64].map((k) => at(lamp, k));
      expect(all.every((p, i) => i === 0 || p < all[i - 1]!)).toBe(true);
    }
    expect(at("ULTIMATE CHAIN", 1)).toBeGreaterThan(0.95);
    expect(at("PERFECT ULTIMATE CHAIN", 1)).toBeGreaterThan(0.5);
    expect(at("ULTIMATE CHAIN", 64)).toBeLessThan(0.01);
    // Ter de fazer mais score ao mesmo tempo nunca ajuda.
    expect(comboProbability("ULTIMATE CHAIN", 9_990_000, Math.log(20_000), 0.5, 1000)).toBeLessThan(comboProbability("ULTIMATE CHAIN", null, Math.log(20_000), 0.5, 1000));
  });
  it("no topo da lista de S, conta o nível do mapa", () => {
    const top = buildChartIndex([chart("A", 20.2, 20), chart("B", 20.9, 20.1), chart("C", 20, 19.3), chart("D", 20.9, null)]);
    expect(["A", "B", "C", "D"].map((id) => top.features.get(id)!.d)).toEqual([20.2, 20.9, 19.3, 20.9]);
  });
  it("repetir um mapa no topo do jogador rende um pouco menos", () => {
    const plain = { a: -8.5, b: 1.05, sigma: 0.5, count: 100, experience: 19, easiest: 10, skills: null, skillsInPredictions: false };
    const chance = (d: number) => { const f = { level: d, d, z: null }; const mid = 10_000_000 - Math.exp(predictLnError(plain, f, 9_700_000)); const { mu, sigma } = predict(plain, f, 9_700_000); return scoreProbability(mid, mu, sigma); };
    expect(chance(17)).toBeCloseTo(0.5);
    expect(chance(19)).toBeLessThan(0.45);
  });
  it("subir o score e o clear nunca é mais fácil do que fazer só o clear", () => {
    const only = jointProbability(9_800_000, 9_800_000, 11, 0.5, (s) => (s > 9_800_000 ? 0.5 : 0.05))!;
    const both = jointProbability(9_810_000, 9_800_000, 11, 0.5, (s) => (s > 9_800_000 ? 0.5 : 0.05))!;
    expect(both).toBeLessThanOrEqual(only);
  });
  it("em mapas novos de 19 ou mais, o EXCESSIVE sai menos vezes, e a ordem dos clears mantém-se", () => {
    const fit = { CLEAR: { shift: 0, slope: 0 }, "EXCESSIVE CLEAR": { shift: 0, slope: 0 }, "MAXXIVE CLEAR": { shift: 0, slope: 0 } };
    const similar: Partial<Record<Lamp, number>> = { CLEAR: 0.9, "EXCESSIVE CLEAR": 0.6, "MAXXIVE CLEAR": 0.4 };
    const at = (level: number, lamp: Lamp) => lampChanceFor((l) => similar[l] ?? null, 9_800_000, lamp, null, { fit, level })!;
    expect(at(20.5, "EXCESSIVE CLEAR")).toBeLessThan(at(19, "EXCESSIVE CLEAR"));
    expect(at(20.9, "EXCESSIVE CLEAR")).toBe(at(20.5, "EXCESSIVE CLEAR"));
    for (const level of [16, 18.5, 19.5, 20.5]) {
      expect(at(level, "CLEAR")).toBeGreaterThanOrEqual(at(level, "EXCESSIVE CLEAR"));
      expect(at(level, "EXCESSIVE CLEAR")).toBeGreaterThanOrEqual(at(level, "MAXXIVE CLEAR"));
    }
  });
  it("nos níveis mais altos, repetir rende menos para qualquer jogador", () => {
    const strong = { a: -8.5, b: 1.05, sigma: 0.5, count: 100, experience: 22, easiest: 10, skills: null, skillsInPredictions: false };
    const at = (level: number, pb: number | null) => { const { mu, sigma } = predict(strong, { level, d: 19, z: null }, pb); return scoreProbability(9_900_000, mu, sigma); };
    expect(at(19, 9_700_000)).toBeCloseTo(at(18.5, 9_700_000));
    expect(at(19.3, 9_700_000)).toBeLessThan(at(19, 9_700_000));
    expect(at(19.5, 9_700_000)).toBeLessThan(at(19.3, 9_700_000));
    expect(at(20.5, 9_700_000)).toBeCloseTo(at(19.5, 9_700_000));
    // Nos mapas novos também, mas por outro valor.
    expect(at(20.5, null)).toBeLessThan(at(19, null));
  });
  it("dá um número de 1.0 a 10.0 que nunca desce com a hipótese a descer", () => {
    expect([1, 0.8, 0.5, 0.25, 0.11, 0.01, 0].map(difficultyOf)).toEqual([1, 3.3, 5, 6.3, 7.5, 9.7, 10]);
    const all = Array.from({ length: 1001 }, (_, i) => difficultyOf(1 - i / 1000));
    expect(all.every((d, i) => i === 0 || d >= all[i - 1]!)).toBe(true);
  });
  it("dá sempre o mesmo nome ao mesmo número, sem buracos entre níveis", () => {
    for (const m of [1, 2, 3, 4, 5] as const) {
      const [from, to] = meterRange(m).map((x) => Math.round(x * 10) / 10) as [number, number];
      expect([meterFor(from), meterFor(to)]).toEqual([m, m]);
      if (m < 5) expect(meterFor(Math.round((to + 0.1) * 10) / 10)).toBe(m + 1);
    }
  });
  it("compara com tirar S num mapa nunca jogado", () => {
    const plain = { a: -8.5, b: 1.05, sigma: 0.5, count: 100, experience: 19, easiest: 10, skills: null, skillsInPredictions: false };
    const chance = (d: number) => { const { mu, sigma } = predict(plain, { level: d, d, z: null }, null); return scoreProbability(9_900_000, mu, sigma); };
    for (const level of [17.5, 18.4, 19.3]) expect(sameAs(chance(level), plain)).toEqual({ grade: "S", level });
    expect(sameAs(chance(15.25), plain)).toEqual({ grade: "S", level: 15 });
    expect(sameAs(chance(20.6), plain)).toBeNull();
    expect(sameAs(1, plain)).toBeNull();
  });
  it("a quem quase não tira S compara com uma grade dos mapas que joga", () => {
    // Um S com esta hipótese, só abaixo do 14, que este jogador já não joga.
    const weak = { a: 6.7, b: 0.4, sigma: 0.5, count: 150, experience: 17.6, easiest: 15.25, skills: null, skillsInPredictions: false };
    const like = sameAs(0.09, weak)!;
    expect(like.grade).not.toBe("S");
    expect(like.level).toBeGreaterThanOrEqual(15);
  });
  it("sem estimativa, diz porquê e o mínimo de dificuldade", () => {
    expect(goal("NEW", 9_900_000, "EXCESSIVE CLEAR")).toMatchObject({ noEstimate: null, minDifficulty: null });
    const far = buildChartIndex([...index.charts, chart("FAR", 20.9, 25)]);
    const at = (score: number) => evaluateGoal(far.charts.at(-1)!, score, "CLEAR", summary, far, model, samples);
    expect(at(9_990_000)).toMatchObject({ probability: null, meter: null, noEstimate: "far", minDifficulty: 10 });
    expect(at(8_000_000).minDifficulty).toBeNull();
  });
  it("recusa objetivos impossíveis", () => {
    expect(checkGoal(9_999_999, "PERFECT ULTIMATE CHAIN")).toBe("puc-needs-max-score");
    expect(checkGoal(10_000_001, "CLEAR")).toBe("invalid-score");
    expect(checkGoal(NaN, "CLEAR")).toBe("invalid-score");
    expect(checkGoal(9_800_000, "EXCESSIVE CLEAR")).toBeNull();
  });
  it("lista à parte os charts onde só falta o UC", () => {
    const ucs = recommendUc(summary, index, model, samples);
    expect(ucs.some((r) => r.current.pb.chartID === "M")).toBe(false);
    // O mesmo número que a calculadora dá.
    const { chartID, scoreData } = ucs[0]!.current.pb;
    expect(ucs[0]!.probability).toBe(goal(chartID, scoreData.score, "ULTIMATE CHAIN").probability);
  });
  it("ajusta sem erro quando as previsões são todas iguais", () => {
    expect(expectedLnError(model, { level: 19, d: 19, z: null })).toBeCloseTo(median60(), 1);
  });
  const median60 = () => lnError(9_920_000);
});

describe("CLEAR num mapa ainda por passar", () => {
  const near = (l: Lamp) => (l === "CLEAR" ? 0.94 : 0.2);
  const failed = (n: number, all = false) => ({ score: 9_330_000, lamp: "FAILED" as const, all, recent: Array.from({ length: n }, () => ({ score: 9_200_000, lamp: "FAILED" as const })) });
  const at = (n: number, over: number, lamp: Lamp = "CLEAR", all = false) => lampChanceFor(near, 9_330_000, lamp, failed(n, all) as Parameters<typeof lampChanceFor>[3], { level: 19, over })!;
  it("cada falha e um mapa acima do nível do jogador baixam a hipótese", () => {
    expect(at(4, 0)).toBeLessThan(at(1, 0));
    expect(at(1, 1.4)).toBeLessThan(at(1, 0));
    expect(at(1, -3)).toBe(at(1, 0));
    expect(at(1, 5)).toBe(at(1, 1.5));
  });
  it("um mapa muito acima e já falhado muitas vezes não sai como médio", () => {
    expect(at(4, 1.35)).toBeLessThan(0.25);
    expect(at(10, 1.35, "CLEAR", true)).toBeLessThan(at(4, 1.35));
  });
  it("nunca tem menos hipótese do que o EXCESSIVE", () => {
    for (const n of [0, 3, 10]) for (const over of [0, 1.5]) expect(at(n, over)).toBeGreaterThanOrEqual(at(n, over, "EXCESSIVE CLEAR"));
  });
});

describe("clear que falta num mapa já jogado", () => {
  const near = () => 0.8;
  const pb = (miss: number | undefined, plays = 0) => ({
    score: 9_920_000, lamp: "CLEAR" as const, ...(miss !== undefined && { judgements: { critical: 5000, near: 20, miss } }),
    recent: Array.from({ length: plays }, () => ({ score: 9_910_000, lamp: "CLEAR" as const })),
  });
  const chance = (known: Parameters<typeof lampChanceFor>[3], lamp: "MAXXIVE CLEAR" | "EXCESSIVE CLEAR" = "MAXXIVE CLEAR", score = 9_920_000) => lampChanceFor(near, score, lamp, known)!;
  it("desce com os errors do recorde e com as tentativas falhadas", () => {
    expect(chance(pb(2))).toBeGreaterThan(chance(pb(30)));
    expect(chance(pb(30))).toBeLessThan(0.3);
    expect(chance(pb(30, 4))).toBeLessThan(chance(pb(30, 1)));
    expect(chance(pb(30, 5))).toBeLessThan(0.1);
  });
  it("não conta desistências nem plays que já tinham o clear", () => {
    const quits = { ...pb(30), recent: [{ score: 4_000_000, lamp: "FAILED" as const }, { score: 9_910_000, lamp: "MAXXIVE CLEAR" as const }] };
    expect(chance(quits)).toBe(chance(pb(30)));
  });
  it("o MAXXIVE fica mais difícil do 19 para cima e nos mapas que dão mais ERROR; o EXCESSIVE não muda", () => {
    const at = (level: number, errors = 0, lamp: Lamp = "MAXXIVE CLEAR", miss: number | undefined = 3) => lampChanceFor(near, 9_920_000, lamp, pb(miss), { level, clears: { errors, excessive: 0 } })!;
    expect(at(18)).toBe(at(19));
    expect(at(20)).toBeLessThan(at(19.5));
    expect(at(19.5)).toBeLessThan(at(19));
    expect(at(20, 0.95)).toBeLessThan(at(20));
    expect(at(18, 0.95)).toBe(at(18));
    expect(lampChanceFor(near, 9_920_000, "MAXXIVE CLEAR", pb(undefined), { level: 20 })!).toBeLessThan(0.4);
    // Num 20 o EXCESSIVE também não pode ficar abaixo do MAXXIVE.
    for (const level of [18, 19, 20.9]) expect(at(level, 0.95, "EXCESSIVE CLEAR")).toBeGreaterThanOrEqual(at(level, 0.95));
  });
  it("com todas as tentativas conhecidas, também desce com cada uma", () => {
    const all = (plays: number) => chance({ ...pb(30, plays), all: true });
    expect(all(4)).toBeLessThan(all(1));
    expect(all(4)).toBeLessThan(0.1);
  });
  it("sem judgements, ou a subir o score, usa a conta simples; num mapa novo não mexe", () => {
    expect(chance(pb(undefined))).toBe(0.4);
    expect(chance(pb(30), "MAXXIVE CLEAR", 9_950_000)).toBe(0.4);
    expect(chance(null)).toBe(0.8);
  });
  it("o EXCESSIVE nunca tem menos hipótese do que o MAXXIVE", () => {
    for (const miss of [0, 3, 10, 40]) for (const plays of [0, 2, 6]) expect(chance(pb(miss, plays), "EXCESSIVE CLEAR")).toBeGreaterThanOrEqual(chance(pb(miss, plays)));
  });
});
