import { describe, expect, it } from "vitest";
import type { ChartIndex, PlayerModel } from "../src/lib/model.ts";
import type { Recommendation } from "../src/lib/recommend.ts";
import { whyRecommended } from "../src/lib/why.ts";

const DAY = 86_400_000, NOW = 1000 * DAY;
// Neste nível o jogador faz 9.80M: ln(200 000).
const model = { a: Math.log(200_000), b: 0, experience: 19, skills: { c0: 0, coef: [0.2, 0, 0, 0, 0, -0.2] }, skillsInPredictions: false } as unknown as PlayerModel;
const index = (d = 18.2, z = [0, 0, 0, 0, 0, 0]) => ({ features: new Map([["a", { level: 18, d, z }]]), difficultyOf: () => 18.2 }) as unknown as ChartIndex;
const rec = (score: number | null, needsScore: boolean, needsLamp: boolean, days = 1) => ({
  chart: { chartID: "a", levelNum: 18, sTier: 18 }, needsScore, needsLamp,
  current: score === null ? null : { pb: { timeAchieved: NOW - days * DAY, scoreData: { score } } },
}) as unknown as Recommendation;

describe("porquê este mapa", () => {
  it("só falta o clear", () => expect(whyRecommended(rec(9_950_000, false, true), model, index(), NOW)).toEqual([{ kind: "clear" }]));
  it("perto da grade seguinte e abaixo do costume", () => {
    expect(whyRecommended(rec(9_690_000, true, false), model, index(), NOW)).toEqual([{ kind: "grade", missing: 10_000, grade: "AAA" }, { kind: "usual", usual: 9_800_000, days: null }]);
  });
  it("diz a idade só dos recordes antigos", () => {
    expect(whyRecommended(rec(9_600_000, true, false, 90), model, index(), NOW)).toEqual([{ kind: "usual", usual: 9_800_000, days: 90 }]);
  });
  it("uma play abandonada não conta, nem um mapa acima da experiência", () => {
    expect(whyRecommended(rec(5_000_000, true, false), model, index(), NOW)).toEqual([]);
    expect(whyRecommended(rec(9_600_000, true, false), model, index(19.5), NOW)).toEqual([]);
  });
  it("skill forte que se destaca no mapa, e S fácil", () => {
    expect(whyRecommended(rec(null, true, true), model, index(18, [1, 0, 0, 0, 0, 2]), NOW)).toEqual([{ kind: "skill", skill: "notes" }, { kind: "easy" }]);
    expect(whyRecommended(rec(null, true, true), model, index(18.1, [0.5, 2, 0, 0, 0, 2]), NOW)).toEqual([]);
    expect(whyRecommended(rec(null, true, true), null, index(), NOW)).toEqual([]);
  });
});
