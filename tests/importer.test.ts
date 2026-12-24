import { afterEach, describe, expect, it, vi } from "vitest";
import { GAME_ID, IMPORT_AFTER_PLAY_MS, IMPORT_GAP_MS } from "../src/config.ts";
import { checkKey, importScores, isImportSetup, nextImportAt, playTime, stillWaiting } from "../src/lib/importer.ts";

type Answer = [status: number, body?: unknown, description?: string];
/** Kamaitachi a fingir: dá as respostas por ordem e repete a última. */
function kamaitachi(...answers: Answer[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const [status, body, description = "x"] = answers[Math.min(calls.length, answers.length - 1)]!;
    calls.push({ url, init });
    return new Response(JSON.stringify({ success: status < 400, description, body }), { status });
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());
const setup = { key: "abc", service: "gan" as const };
const now = async () => {};
const queued: Answer = [202, { importID: "id1", url: "https://outro.sitio/x" }];
const ongoing: Answer = [200, { importStatus: "ongoing" }];

describe("chave do Kamaitachi", () => {
  const whoami = (id: number | null, permissions: string[]): Answer => [200, { whoami: id, permissions }];
  it("aceita só a do próprio jogador e com permissão", async () => {
    const calls = kamaitachi(whoami(7, ["submit_score"]));
    await expect(checkKey("abc", 7)).resolves.toBeUndefined();
    expect(calls[0]!.url).toBe("https://kamai.tachi.ac/api/v1/status");
    await expect(checkKey("abc", 8)).rejects.toMatchObject({ kind: "other-player" });
    kamaitachi(whoami(7, []));
    await expect(checkKey("abc", 7)).rejects.toMatchObject({ kind: "no-permission" });
    kamaitachi([401]);
    await expect(checkKey("abc", 7)).rejects.toMatchObject({ kind: "bad-key" });
  });
  it("uma chave com carateres estranhos nem sai do browser", async () => {
    const calls = kamaitachi([200]);
    await expect(checkKey("chavé nova", 7)).rejects.toMatchObject({ kind: "bad-key" });
    expect(calls).toHaveLength(0);
  });
});

describe("importação", () => {
  it("pede, espera e conta os scores novos, sempre no Kamaitachi", async () => {
    const calls = kamaitachi(queued, [404], ongoing, [200, { importStatus: "completed", import: { scoreIDs: ["a", "b"] } }]);
    await expect(importScores(setup, true, now)).resolves.toBe(2);
    expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ importType: `api/cg-gan-${GAME_ID}` });
    expect(calls.every((c) => c.url.startsWith("https://kamai.tachi.ac/api/v1/"))).toBe(true);
    // A chave só vai no pedido que precisa dela.
    expect(calls.slice(1).every((c) => !c.init)).toBe(true);
  });
  it("explica cada falha", async () => {
    const fails = async (kind: string, ...answers: Answer[]) => { kamaitachi(...answers); await expect(importScores(setup, true, now)).rejects.toMatchObject({ kind }); };
    await fails("bad-key", [401]);
    await fails("no-permission", [403]);
    await fails("rate-limited", [429]);
    await fails("busy", queued, [409]);
    await fails("failed", queued, [400, undefined, "No card"]);
    await fails("failed", queued, [404]);
    await fails("slow", queued, ongoing);
    vi.stubGlobal("fetch", async () => { throw new TypeError(); });
    await expect(importScores(setup, true, now)).rejects.toMatchObject({ kind: "offline" });
  });
});

describe("importar sozinho", () => {
  it("espera pelo fim da música e pelo descanso entre importações", () => {
    expect(nextImportAt([], 0)).toBeNull();
    expect(nextImportAt([1_000_000, 1_100_000], 0)).toBe(1_000_000 + IMPORT_AFTER_PLAY_MS);
    expect(nextImportAt([1_000_000], 990_000)).toBe(990_000 + IMPORT_GAP_MS);
  });
  it("uma música que ainda não acabou fica para a seguinte", () => {
    expect(stillWaiting([1_000_000, 1_080_000], 1_000_000 + IMPORT_AFTER_PLAY_MS)).toEqual([1_080_000]);
  });
  it("conta desde a hora da play, a não ser que os relógios não batam certo", () => {
    expect(playTime(950_000, 1_000_000)).toBe(950_000);
    expect(playTime(1_200_000, 1_000_000)).toBe(1_000_000);
    expect(playTime(5, 1_000_000_000)).toBe(1_000_000_000);
  });
  it("não lê uma configuração estragada", () => {
    expect(isImportSetup({ key: "a", userId: 1, service: "gan", auto: true, onStart: true, works: false })).toBe(true);
    for (const raw of [null, {}, { key: "", userId: 1, service: "gan", auto: true, onStart: true, works: true }, { key: "a", userId: 1, service: "x", auto: true, onStart: true, works: true }]) expect(isImportSetup(raw)).toBe(false);
  });
});
