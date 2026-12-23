import { describe, expect, it } from "vitest";
import { applyGoals, cleanGoals, mergeGoals, reconcile, withEdits } from "../src/lib/goals.ts";
import type { Goals, Target } from "../src/lib/goals.ts";
import { decodeEdits, decodeGoals } from "../src/lib/companion.ts";
import type { ChartEntry } from "../src/lib/types.ts";
import type { SessionItem } from "../src/lib/session.ts";

const A: Target = { score: 9_900_000, lamp: "MAXXIVE CLEAR" }, B: Target = { score: 9_800_000, lamp: "CLEAR" };
const item = (chartID: string, target: Target | null): SessionItem => ({ chartID, phase: "farm", target, done: false });

describe("objetivos escolhidos", () => {
  it("em cada mapa ganha a escolha mais recente, e dois aparelhos chegam ao mesmo", () => {
    const pc: Goals = { x: { target: A, at: 5 }, y: { target: B, at: 1 } }, phone: Goals = { x: { target: null, at: 6 }, z: { target: B, at: 2 } };
    expect(mergeGoals(pc, phone)).toEqual({ x: { target: null, at: 6 }, y: { target: B, at: 1 }, z: { target: B, at: 2 } });
    expect(mergeGoals(phone, pc)).toEqual(mergeGoals(pc, phone));
    expect(mergeGoals(pc, pc)).toBe(pc);
  });
  it("só envia ao jogo o que lá falta", () => {
    const goals: Goals = { x: { target: A, at: 5 } };
    const mine = { userId: 1, readAt: 10, goals };
    expect(reconcile(mine, null).push).toBe(true);
    expect(reconcile({ ...mine, goals: {} }, null).push).toBe(false);
    expect(reconcile(mine, mine)).toEqual({ goals, push: false });
    expect(reconcile({ ...mine, readAt: 11 }, mine).push).toBe(true);
    expect(reconcile({ ...mine, goals: {} }, mine)).toEqual({ goals, push: false });
    // Outro jogador: os objetivos dele não passam para este.
    expect(reconcile(mine, { userId: 2, readAt: 99, goals: { q: { target: B, at: 9 } } })).toEqual({ goals, push: true });
  });
  it("na sessão usa o escolhido, e voltar ao sugerido repõe o que lá estava", () => {
    const items = [item("x", B), item("y", null)];
    const chosen = applyGoals(items, { x: { target: A, at: 1 } }, () => false);
    expect(chosen[0]).toMatchObject({ target: A, suggested: B });
    expect(chosen[1]).toBe(items[1]);
    expect(applyGoals(chosen, { x: { target: A, at: 1 } }, () => false)).toBe(chosen);
    expect(applyGoals(chosen, { x: { target: null, at: 2 } }, () => false)).toEqual(items);
    // Já cumprido: uma lista nova mantém o objetivo dela.
    expect(applyGoals(items, { x: { target: A, at: 1 } }, () => true)).toBe(items);
  });
  it("junta as escolhas feitas na janela do jogo", () => {
    const edits = decodeEdits(["E\t1660\tMXM 20\t9950000\tMAXXIVE\t50", "E\t1660\tEXH 18.3\t0\tFAILED\t60", "E\t9\tMXM 1\t1\tCLEAR\t5", "x", "E\t1\tMXM 20\t1\tNADA\t5"]);
    expect(edits).toHaveLength(3);
    const charts = [{ chartID: "x", gameID: 1660, difficulty: "MXM", levelNum: 20 }, { chartID: "y", gameID: 1660, difficulty: "EXH", levelNum: 18.3 }] as ChartEntry[];
    const remote = { userId: 1, readAt: 1, goals: { x: { target: B, at: 70 } } };
    // O outro aparelho tinha o relógio adiantado: a escolha do jogo ganha na mesma.
    expect(withEdits(remote, edits, charts).goals).toEqual({ x: { target: { score: 9_950_000, lamp: "MAXXIVE CLEAR" }, at: 71 }, y: { target: null, at: 60 } });
  });
  it("ignora dados estragados", () => {
    expect(cleanGoals({ a: { at: 1, target: A }, b: { at: "1", target: A }, c: null, d: { at: 1 }, e: { at: 2, target: null } })).toEqual({ a: { at: 1, target: A }, e: { at: 2, target: null } });
    expect(cleanGoals([1])).toEqual({});
    for (const line of ["", "x", "null", "{}"]) expect(decodeGoals(line)).toBeNull();
  });
});
