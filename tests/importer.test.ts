import { afterEach, describe, expect, it, vi } from "vitest";
import { GAME_ID, IMPORT_AFTER_PLAY_MS, IMPORT_GAP_MS, IMPORT_RETRIES, IMPORT_RETRY_MS } from "../src/config.ts";
import { afterImport, checkKey, cleanImportSetup, emptyQueue, importScores, isImportQueue, nextImportAt, notePlayed, playTime } from "../src/lib/importer.ts";
import type { ImportQueue, ImportWhen } from "../src/lib/importer.ts";
import { readImportSetup, writeImportSetup } from "../src/lib/storage.ts";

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
    await fails("server", [502]);
    await fails("server", queued, [500]);
    await fails("failed", queued, [400, undefined, "No card"]);
    await fails("failed", queued, [404]);
    await fails("slow", queued, ongoing);
    vi.stubGlobal("fetch", async () => { throw new TypeError(); });
    await expect(importScores(setup, true, now)).rejects.toMatchObject({ kind: "offline" });
  });
});

const NOW = 1_800_000_000_000;
const base = { ...emptyQueue(7), seen: 1, started: 5 };
const next = (q: ImportQueue, when: ImportWhen = "song", closed = false) => nextImportAt(q, when, closed);
/** Uma importação que começa a essa hora. */
const begun = (q: ImportQueue, at: number) => ({ ...q, last: at });
const heard = (played: number, started = 5) => ({ played, started });

describe("importar sozinho", () => {
  it("depois de cada música: espera pelo fim dela e pelo descanso entre importações", () => {
    expect(next(base)).toBeNull();
    expect(next({ ...base, plays: [NOW, NOW + 100_000] })).toBe(NOW + IMPORT_AFTER_PLAY_MS);
    expect(next({ ...base, plays: [NOW], last: NOW - 10_000 })).toBe(NOW - 10_000 + IMPORT_GAP_MS);
    expect(next({ ...base, plays: [NOW] }, "never")).toBeNull();
  });
  it("ao fechar o jogo: uma só importação, contada a partir da última música", () => {
    const q = { ...base, plays: [NOW, NOW + 400_000] };
    expect(next(q, "close")).toBeNull();
    expect(next(q, "close", true)).toBe(NOW + 400_000 + IMPORT_AFTER_PLAY_MS);
    expect(next(base, "close", true)).toBeNull();
    const done = afterImport(begun(q, NOW + 400_000 + IMPORT_AFTER_PLAY_MS), 2, false, NOW + 500_000);
    expect(next(done, "close", true)).toBeNull();
  });
  it("ao fechar o jogo sem a página aberta: importa na vez seguinte", () => {
    // Já se conheciam as plays e o jogo abriu outra vez.
    const again = notePlayed({ ...base, seen: NOW, plays: [NOW] }, 7, heard(NOW, NOW + 900_000), true, NOW + 901_000);
    expect(again.plays).toEqual([0]);
    expect(next(again, "close")).toBe(IMPORT_GAP_MS);
    // A página nem estava aberta quando se jogou.
    const missed = notePlayed(base, 7, heard(NOW, NOW + 900_000), true, NOW + 901_000);
    expect(next(missed, "close")).toBe(IMPORT_GAP_MS);
    // Uma música desta vez continua à espera que o jogo feche.
    const both = notePlayed(afterImport(begun(missed, NOW + 902_000), 1, false, NOW + 905_000), 7, heard(NOW + 1_000_000, NOW + 900_000), true, NOW + 1_000_000);
    expect(both.plays).toEqual([NOW + 1_000_000]);
    expect(next(both, "close")).toBeNull();
  });
  it("cada play conta uma vez, mesmo com vários separadores ou com a página aberta depois dela", () => {
    const q = notePlayed(base, 7, heard(NOW), true, NOW + 60_000);
    expect(q.plays).toEqual([NOW]);
    expect(notePlayed(q, 7, heard(NOW), true, NOW + 61_000)).toBe(q);
    // Na primeira vez não se sabe se as que já lá estavam foram importadas, e uma importação posterior já a apanhou.
    expect(notePlayed(null, 7, heard(NOW), true, NOW).plays).toEqual([]);
    expect(notePlayed({ ...base, last: NOW + IMPORT_AFTER_PLAY_MS }, 7, heard(NOW), true, NOW + 200_000).plays).toEqual([]);
    expect(notePlayed(base, 7, heard(NOW), false, NOW)).toMatchObject({ plays: [], seen: NOW });
  });
  it("repete se o score ainda não estava no CG ou se a falha for passageira, e depois desiste", () => {
    for (const outcome of [0, "passing"] as const) {
      let q: ImportQueue = { ...base, plays: [NOW] };
      for (let i = 0; i < IMPORT_RETRIES; i++) {
        const at = next(q)!;
        q = afterImport(begun(q, at), outcome, false, at + 5000);
        expect(next(q)).toBe(at + 5000 + IMPORT_RETRY_MS);
      }
      const at = next(q)!;
      expect(next(afterImport(begun(q, at), outcome, false, at))).toBeNull();
    }
  });
  it("só repete quando faz sentido, e guarda o resultado", () => {
    const q = begun({ ...base, plays: [NOW] }, NOW + 100_000);
    expect(afterImport(q, 3, false, NOW + 105_000)).toMatchObject({ plays: [], tries: 0, got: NOW + 105_000, ok: NOW + 105_000, count: 3, failed: false });
    expect(afterImport(q, "fatal", false, NOW)).toMatchObject({ plays: [], ok: 0, failed: true });
    expect(afterImport(q, 0, true, NOW)).toMatchObject({ plays: [], ok: NOW, got: 0 });
    expect(next(afterImport(begun(base, NOW), "passing", true, NOW))).toBeNull();
  });
  it("uma música que ainda não acabou fica para a seguinte", () => {
    const q = begun({ ...base, plays: [NOW, NOW + 80_000] }, NOW + IMPORT_AFTER_PLAY_MS);
    expect(afterImport(q, 1, false, NOW).plays).toEqual([NOW + 80_000]);
    expect(next(afterImport(q, 0, false, NOW))).toBe(NOW + IMPORT_AFTER_PLAY_MS + IMPORT_GAP_MS);
  });
  it("uma música nova junta-se à repetição que estava marcada", () => {
    const q = afterImport(begun({ ...base, seen: NOW, plays: [NOW] }, NOW + 90_000), 0, false, NOW + 95_000);
    const joined = notePlayed(q, 7, heard(NOW + 200_000), true, NOW + 200_000);
    expect(joined).toMatchObject({ plays: [NOW, NOW + 200_000], tries: 0 });
    expect(next(joined)).toBe(NOW + 200_000 + IMPORT_AFTER_PLAY_MS);
  });
  it("conta desde a hora da play, a não ser que os relógios não batam certo", () => {
    expect(playTime(950_000, 1_000_000)).toBe(950_000);
    expect(playTime(1_200_000, 1_000_000)).toBe(1_000_000);
    expect(playTime(5, 1_000_000_000)).toBe(1_000_000_000);
  });
  it("não lê uma fila estragada", () => {
    expect(isImportQueue(base)).toBe(true);
    for (const raw of [null, {}, { ...base, plays: ["1"] }, { ...base, last: null }, { ...base, failed: 1 }]) expect(isImportQueue(raw)).toBe(false);
  });
});

describe("chaves guardadas", () => {
  const key = (userId: number, over = {}) => ({ key: `k${userId}`, userId, service: "gan" as const, when: "song" as const, works: true, ...over });
  function browser(start: Record<string, unknown> = {}) {
    const kept = new Map(Object.entries(start).map(([k, v]) => [k, JSON.stringify(v)]));
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    return kept;
  }
  it("entende as opções antigas e recusa o que está estragado", () => {
    const { when: _, ...old } = key(7);
    for (const [auto, onStart, when] of [[true, true, "song"], [true, false, "song"], [false, true, "close"], [false, false, "never"]] as const) expect(cleanImportSetup({ ...old, auto, onStart })).toEqual(key(7, { when }));
    expect(cleanImportSetup(key(7))).toEqual(key(7));
    for (const raw of [null, {}, key(7, { key: "" }), key(7, { service: "x" }), key(7, { when: "x" }), old]) expect(cleanImportSetup(raw)).toBeNull();
  });
  it("uma por jogador: esquecer uma não mexe na outra", () => {
    browser();
    writeImportSetup(7, key(7));
    writeImportSetup(8, key(8));
    expect(readImportSetup(7)).toEqual(key(7));
    writeImportSetup(7, null);
    expect(readImportSetup(7)).toBeNull();
    expect(readImportSetup(8)).toEqual(key(8));
  });
  it("passa a chave antiga para o sítio novo e não deixa cópia", () => {
    const { when: _, ...old } = key(7);
    const kept = browser({ "vf:import": { ...old, auto: true, onStart: true }, "vf:import-start": 5 });
    expect(readImportSetup(8)).toBeNull();
    expect(readImportSetup(7)).toEqual(key(7));
    expect([...kept.keys()]).toEqual(["vf:imports"]);
    writeImportSetup(7, null);
    expect(readImportSetup(7)).toBeNull();
  });
});
