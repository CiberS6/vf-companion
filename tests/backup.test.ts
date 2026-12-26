import { beforeEach, describe, expect, it, vi } from "vitest";
import { countBackup, makeBackup, parseBackup, restoreBackup } from "../src/lib/backup.ts";
import { readGoals, readGroup, readHistory, readMarks, readMet, readParts, readSaved, readSession, readSessionNames, writeGoals, writeGroup, writeHistory, writeMarks, writeMet, writeParts, writeSaved, writeSession, writeSessionAt, writeSessionNames } from "../src/lib/storage.ts";
import type { SessionItem } from "../src/lib/session.ts";

const newStore = () => {
  const store = Object.create({
    getItem(this: Record<string, string>, k: string) { return this[k] ?? null; },
    setItem(this: Record<string, string>, k: string, v: string) { this[k] = v; },
    removeItem(this: Record<string, string>, k: string) { delete this[k]; },
  }) as Storage;
  vi.stubGlobal("localStorage", store);
  return store;
};
const target = { score: 9_900_000, lamp: "CLEAR" as const };
const item: SessionItem = { chartID: "a", phase: "farm", target, done: false };

function fill() {
  writeMarks({ favourites: new Set(["a", "b"]), hidden: new Set(["c"]) });
  writeParts("a", [{ from: 0, to: 96 }]);
  writeGoals(7, { a: { target, at: 5 }, b: { target: null, at: 6 } });
  writeMet(7, [{ chartID: "z", target, score: 9_910_000, lamp: "CLEAR", at: 9, gain: 0.01 }]);
  writeSaved(7, [{ id: "s1", name: "Treino", at: 3, items: [item] }]);
  writeSession(7, [item]);
  writeSessionAt(7, 50);
  writeSessionNames(7, { farm: "VF" });
  writeHistory(7, [{ at: 1_000, total: 15 }]);
  writeGroup([{ id: 9, name: "Amigo", total: 16, at: 1 }]);
}

describe("cópia dos dados", () => {
  beforeEach(() => { newStore(); });

  it("num browser vazio fica tudo como estava", () => {
    fill();
    localStorage.setItem("vf:companion", '"chave"');
    localStorage.setItem("vf:import", '{"key":"chave"}');
    localStorage.setItem("vf:imports", '{"7":{"key":"chave"}}');
    const text = JSON.stringify(makeBackup(100));
    expect(text).not.toContain("chave");
    newStore();
    const backup = parseBackup(text)!;
    expect(countBackup(backup)).toEqual({ favourites: 2, hidden: 1, parts: 1, goals: 1, met: 1, sessions: 1 });
    restoreBackup(backup);
    expect([...readMarks().favourites].sort()).toEqual(["a", "b"]);
    expect(readMarks().hidden.has("c")).toBe(true);
    expect(readParts("a")).toEqual([{ from: 0, to: 96 }]);
    expect(readGoals(7)).toMatchObject({ a: { target }, b: { target: null } });
    expect(readMet(7)).toHaveLength(1);
    expect(readSaved(7)[0]!.name).toBe("Treino");
    expect(readSession(7)).toEqual([item]);
    expect(readSessionNames(7)).toEqual({ farm: "VF" });
    expect(readHistory(7)).toEqual([{ at: 1_000, total: 15 }]);
    expect(readGroup().map((f) => f.id)).toEqual([9]);
    expect(JSON.stringify(makeBackup(100))).toBe(JSON.stringify(parseBackup(JSON.stringify(makeBackup(100)))));
  });

  it("não apaga nem envelhece o que já cá está", () => {
    fill();
    const old = parseBackup(JSON.stringify(makeBackup(100)))!;
    const newer = { score: 9_950_000, lamp: "CLEAR" as const };
    writeGoals(7, { a: { target: newer, at: 60 }, n: { target, at: 61 } });
    writeSession(7, []);
    writeSessionAt(7, 80);
    writeMarks({ favourites: new Set(["b", "x"]), hidden: new Set() });
    restoreBackup(old);
    expect(readGoals(7)).toMatchObject({ a: { target: newer }, n: { target } });
    expect(readSession(7)).toEqual([]);
    expect([...readMarks().favourites].sort()).toEqual(["b", "x"]);
  });

  it("recusa ficheiros que não são da app e limpa os estragados", () => {
    for (const text of ["", "null", "[]", "{}", '{"app":3,"format":1,"at":1,"users":{}}', '{"app":"outra","format":1,"at":1,"users":{}}', '{"app":"vf-companion","format":2,"at":1,"users":{}}']) expect(parseBackup(text)).toBeNull();
    const backup = parseBackup(JSON.stringify({ app: "vf-companion", format: 1, at: 1, notes: { marks: { a: 3 } }, group: [{ id: "x" }],
      users: { x: {}, "7": { goals: { a: { at: "1" } }, met: [1], saved: "a", history: [{ at: 1 }], session: { items: "x", at: 1 } }, "8": null } }))!;
    expect(backup.users).toEqual({ "7": { goals: {}, met: [], saved: [], history: [], session: null } });
    expect(backup.group).toEqual([]);
    expect(() => restoreBackup(backup)).not.toThrow();
  });
});
