import { describe, expect, it } from "vitest";
import { COMPANION_SESSION_MAX, SAVED_SESSIONS_MAX } from "../src/config.ts";
import { decide, decodeShared, encodeShared } from "../src/lib/companion.ts";
import type { Shared } from "../src/lib/companion.ts";
import { cleanSaved, keptSessions, mergeSaved, putSession, saveSession } from "../src/lib/savedSessions.ts";
import type { SessionItem } from "../src/lib/session.ts";

const item = (chartID: string, done = false): SessionItem => ({ chartID, phase: "farm", target: { score: 9_800_000, lamp: "CLEAR" }, done });
const one = saveSession([], " Sexta ", [item("a", true)], 10)!;

describe("sessões guardadas", () => {
  it("guarda sem o que já estava feito, e o mesmo nome substitui", () => {
    expect(one).toMatchObject([{ name: "Sexta", at: 10, items: [{ chartID: "a", done: false }] }]);
    const again = saveSession(one, "sexta", [item("b")], 5)!;
    expect(again).toMatchObject([{ id: one[0]!.id, at: 11, items: [{ chartID: "b" }] }]);
  });
  it("tem um limite, mas deixa sempre substituir", () => {
    let all = one;
    for (let i = 1; i < SAVED_SESSIONS_MAX; i++) all = saveSession(all, `n${i}`, [item("a")], 10 + i)!;
    expect(saveSession(all, "mais", [item("a")], 99)).toBeNull();
    expect(saveSession(all, "n1", [item("b")], 99)).not.toBeNull();
  });
  it("dois aparelhos ficam com todas, e uma apagada não volta", () => {
    const other = saveSession([], "Domingo", [item("c")], 20)!;
    expect(keptSessions(mergeSaved(one, other)).map((s) => s.name)).toEqual(["Domingo", "Sexta"]);
    const gone = putSession(one, one[0]!.id, null, 30);
    expect(keptSessions(mergeSaved(one, gone))).toEqual([]);
    expect(mergeSaved(gone, one)).toBe(gone);
    expect(keptSessions(putSession(gone, one[0]!.id, one[0]!.items, 1))).toHaveLength(1);
  });
  it("ignora dados estragados", () => {
    expect(cleanSaved([one[0], null, { id: "x" }, { ...one[0], items: [{}] }, { ...one[0], items: null }])).toHaveLength(2);
    expect(cleanSaved("x")).toEqual([]);
  });
  it("seguem com a sessão para o jogo, e só se envia se houver novidade", () => {
    const base: Shared = { userId: 1, at: 5, readAt: 9, items: [item("a")] };
    const mine = { ...base, saved: one };
    expect(decodeShared(encodeShared(mine, []))).toEqual(mine);
    expect(decide(mine, base)).toBe("push");
    expect(decide(mine, mine)).toBe("same");
    expect(decide({ ...base, saved: [] }, mine)).toBe("same");
  });
  it("se não couberem no plugin, a sessão de hoje segue sem elas", () => {
    const big = saveSession([], "x", Array.from({ length: 2000 }, (_, i) => item(`chart-${i}`)), 1)!;
    const body = encodeShared({ userId: 1, at: 5, readAt: 9, items: [item("a")], saved: big }, []);
    expect(body.length).toBeLessThan(COMPANION_SESSION_MAX);
    expect(decodeShared(body)).toMatchObject({ items: [{ chartID: "a" }] });
  });
});
