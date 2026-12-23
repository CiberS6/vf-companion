import { describe, expect, it } from "vitest";
import { measure, traitsOf } from "../scripts/traits-lib.ts";
import type { Row } from "../scripts/traits-lib.ts";
import { lampChanceFor } from "../src/lib/recommend.ts";
import type { Known } from "../src/lib/recommend.ts";
import type { Lamp } from "../src/lib/types.ts";

// 20 jogadores, 30 mapas iguais, menos o "duro": o mesmo score, mas mais ERROR e nunca com EXCESSIVE.
const rows: Row[] = Array.from({ length: 20 }, (_, p) => Array.from({ length: 30 }, (_, c): Row => ({
  player: `p${p}`, chart: c === 0 ? "duro" : `m${c}`, level: 18.5, score: 9_700_000 + ((p * 7 + c * 13) % 20) * 10_000,
  excessive: c !== 0 && (p + c) % 4 !== 0, errors: c === 0 ? 40 : 10,
}))).flat();

describe("clears por mapa", () => {
  const parts = measure(rows, 100);
  const all = traitsOf(parts);
  it("encontra o mapa em que a barra cai mais", () => {
    expect(Object.keys(all)).toHaveLength(30);
    expect(all.duro!.excessive).toBeLessThan(-1);
    expect(all.duro!.errors).toBeGreaterThan(0.5);
    for (const [id, t] of Object.entries(all)) if (id !== "duro") expect(t.excessive).toBeGreaterThan(all.duro!.excessive + 1);
  });
  it("com menos jogadores fica mais perto de zero", () => {
    expect(Math.abs(traitsOf(parts, "p0").duro!.errors)).toBeLessThan(Math.abs(all.duro!.errors));
  });
  it("muda o MAXXIVE nos mapas novos e o EXCESSIVE que falta nos já jogados", () => {
    const near = (l: Lamp) => ({ CLEAR: 0.95, "EXCESSIVE CLEAR": 0.7, "MAXXIVE CLEAR": 0.4 } as Partial<Record<Lamp, number>>)[l] ?? null;
    const zero = { shift: 0, slope: 0 };
    const fit = { CLEAR: zero, "EXCESSIVE CLEAR": zero, "MAXXIVE CLEAR": zero };
    const known: Known = { score: 9_800_000, lamp: "CLEAR", judgements: { critical: 1, near: 10, miss: 20 } };
    const at = (lamp: Lamp, played: Known | null, clears: { errors: number; excessive: number } | null) => lampChanceFor(near, 9_800_000, lamp, played, { level: 18.5, clears, fit })!;
    expect(at("MAXXIVE CLEAR", null, all.duro!)).toBeLessThan(at("MAXXIVE CLEAR", null, null));
    expect(at("EXCESSIVE CLEAR", known, all.duro!)).toBeLessThan(at("EXCESSIVE CLEAR", known, null));
    expect(at("MAXXIVE CLEAR", known, all.duro!)).toBe(at("MAXXIVE CLEAR", known, null));
  });
});
