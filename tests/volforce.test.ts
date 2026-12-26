import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Lamp, PbsBody } from "../src/lib/types.ts";
import { chartVolforce, summarizeVolforce, sumVolforce, volforceClass, volforceRank } from "../src/lib/volforce.ts";

describe("chartVolforce", () => {
  it.each<[number, Lamp, number, number]>([
    [9_800_000, "EXCESSIVE CLEAR", 19, 0.387],
    [9_899_999, "EXCESSIVE CLEAR", 19, 0.391],
    [9_900_000, "EXCESSIVE CLEAR", 19, 0.402],
    [9_900_000, "ULTIMATE CHAIN", 18.6, 0.409],
    [9_950_000, "MAXXIVE CLEAR", 18.5, 0.402],
    [10_000_000, "PERFECT ULTIMATE CHAIN", 20.9, 0.482],
    [9_700_000, "CLEAR", 17.5, 0.339],
    [8_500_000, "FAILED", 19.4, 0.14],
  ])("%i %s nível %f = %f", (score, lamp, level, expected) => {
    expect(chartVolforce(level, score, lamp)).toBe(expected);
  });
});

/** n PBs iguais, para testar o corte nos 50. */
function body(scores: number[]): PbsBody {
  return {
    pbs: scores.map((score, i) => ({
      chartID: `C${i}`, songID: "S", timeAchieved: null,
      scoreData: { score, lamp: "CLEAR", grade: "" }, calculatedData: {},
    })),
    charts: scores.map((_, i) => ({
      chartID: `C${i}`, legacyChartID: "", level: "18", levelNum: 18, difficulty: "MXM",
      versions: [], data: { inGameID: i },
    })),
    songs: [{ id: "S", title: "", artist: "" }],
  };
}

describe("summarizeVolforce", () => {
  it("soma só os 50 melhores", () => {
    // Nível 18, CLEAR: 9.9M = 0.374 e 9.7M = 0.349.
    const s = summarizeVolforce(body([...Array(10).fill(9_700_000), ...Array(45).fill(9_900_000)]));
    expect(s.rated).toHaveLength(55);
    expect(s.b50).toHaveLength(50);
    expect(s.total).toBe(18.575);
    expect(s.floor).toBe(0.349);
  });
  it("dá 0 ao 50.º lugar com menos de 50 PBs", () => {
    expect(summarizeVolforce(body([9_900_000]))).toMatchObject({ total: 0.374, floor: 0 });
    expect(summarizeVolforce(body([]))).toMatchObject({ total: 0, floor: 0 });
  });
  it("soma sem erros de vírgula flutuante", () => {
    expect(sumVolforce([0.1, 0.2])).toBe(0.3);
  });
});

describe("volforceClass", () => {
  it.each([
    [0, "Sienna", "I"], [9.999, "Sienna", "IV"], [10, "Cobalt", "I"], [13.5, "Dandelion", "IV"],
    [14.25, "Cyan", "II"], [16.999, "Coral", "IV"], [17, "Argento", "I"], [18.749, "Eldora", "III"],
    [19.75, "Crimson", "IV"], [20, "Imperial", "I"], [23.999, "Imperial", "IV"], [24.1, "Imperial", "IV"],
  ])("%f = %s %s", (total, name, tier) => {
    expect(volforceClass(total)).toEqual({ name, tier });
  });
});

const DIR = "tests/fixtures";
const fixtures = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith(".json")) : [];
describe.skipIf(!fixtures.length)("dados reais (npm run check-player)", () => {
  it.each(fixtures)("bate com o VF7 do Tachi em todos os PBs (%s)", (file) => {
    const { body } = JSON.parse(readFileSync(`${DIR}/${file}`, "utf8")) as { body: PbsBody };
    const { rated } = summarizeVolforce(body);
    expect(rated.length).toBeGreaterThan(0);
    expect(rated.filter((r) => r.vf !== r.pb.calculatedData.VF7)
      .map((r) => `${r.song.title}: ${r.vf} != ${r.pb.calculatedData.VF7}`)).toEqual([]);
  });
});

describe("volforceRank", () => {
  it("dá a posição da classe e as estrelas do grau", () => {
    expect(volforceRank(0)).toEqual({ rank: 0, stars: 1 });
    expect(volforceRank(15.505)).toEqual({ rank: 4, stars: 3 });
    expect(volforceRank(19.999)).toEqual({ rank: 8, stars: 4 });
    expect(volforceRank(24.5)).toEqual({ rank: 9, stars: 4 });
  });
});
