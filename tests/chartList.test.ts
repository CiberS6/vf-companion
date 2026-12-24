import { describe, expect, it } from "vitest";
import { latestList, newerList } from "../src/lib/chartList.ts";
import type { ListStore } from "../src/lib/chartList.ts";
import type { ChartsFile } from "../src/lib/types.ts";

const list = (day: number, n = 100, over: object = {}): ChartsFile => ({
  generatedAt: `2026-12-${day}T00:00:00.000Z`, radarFetchedAt: "",
  charts: Array.from({ length: n }, (_, i) => ({ chartID: `C${i}`, gameID: i, title: "T", artist: "", aliases: [], difficulty: "MXM", levelNum: 17, sTier: null, radar: null, maxEx: null, maxChain: null, jacket: null, ...over })),
});
const memory = (file?: ChartsFile, checkedAt = 0) => {
  let kept = file ? { file: file as unknown, checkedAt } : null;
  return { store: { read: async () => kept, write: async (f, at) => { kept = { file: f, checkedAt: at }; } } as ListStore, kept: () => kept };
};
const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const never = (() => { throw new Error("não devia pedir"); }) as unknown as typeof fetch;
const NOW = Date.parse("2026-12-30T00:00:00Z");

describe("lista de mapas mais recente", () => {
  it("só troca por uma mais nova e inteira", () => {
    const own = list(24);
    expect(newerList(own, list(25, 101)).charts).toHaveLength(101);
    for (const bad of [null, {}, list(23), list(24), list(25, 50), list(25, 100, { levelNum: "17" }), list(25, 100, { aliases: undefined })]) expect(newerList(own, bad)).toBe(own);
  });
  it("guarda a do site e não volta a pedir tão cedo", async () => {
    const m = memory();
    expect((await latestList(list(24), { store: m.store, now: NOW, get: answer(list(26, 102)) })).charts).toHaveLength(102);
    expect((await latestList(list(24), { store: m.store, now: NOW + 3600_000, get: never })).charts).toHaveLength(102);
  });
  it("sem rede, com erro ou com a rede lenta usa a que tem", async () => {
    const m = memory(list(25, 101), 0);
    const offline = (async () => { throw new TypeError("rede"); }) as unknown as typeof fetch;
    const slow = (() => new Promise(() => {})) as unknown as typeof fetch;
    for (const get of [offline, slow, answer({}, 500), answer({ charts: [] })]) expect((await latestList(list(24), { store: m.store, now: NOW, wait: 20, get })).charts).toHaveLength(101);
  });
  it("uma versão nova do plugin ganha a uma cópia antiga", async () => {
    const m = memory(list(25, 101), NOW);
    const own = list(28, 110);
    expect(await latestList(own, { store: m.store, now: NOW, get: never })).toBe(own);
  });
});
