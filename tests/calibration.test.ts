import { NEW_LAMP } from "../src/config.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cachedRecap, cachedTries, loadTries } from "../src/lib/api.ts";
import { fitCombos, fitFresh, fitNewLamps, fitReplays, sessionTries } from "../src/lib/calibration.ts";
import { buildChartIndex, lnError, predict, predictCombo, scoreProbability } from "../src/lib/model.ts";
import type { ComboLamp, PlayerModel, Sample } from "../src/lib/model.ts";
import type { ApiUser, ChartEntry, Lamp, PlaySession } from "../src/lib/types.ts";

const chart = (chartID: string, d: number): ChartEntry =>
  ({ chartID, gameID: 1, title: chartID, artist: "", aliases: [], difficulty: "MXM", levelNum: 18, sTier: d, radar: null, maxEx: null, maxChain: null, jacket: null });
const index = buildChartIndex([...Array.from({ length: 60 }, (_, i) => chart(`N${i}`, 18)), chart("FAR", 25)]);
const model: PlayerModel = { a: lnError(9_900_000) - 18, b: 1, sigma: 0.5, count: 100, experience: 19, easiest: 10, skills: null, skillsInPredictions: false };
const scoreAt = (sigmas: number) => Math.round(10_000_000 - Math.exp(lnError(9_900_000) + sigmas * 0.5));
const session = (id: string, plays: [string, number, boolean][]) => ({
  session: { sessionID: id, timeStarted: 1, timeEnded: 2 },
  scores: plays.map(([chartID, score], i) => ({ scoreID: `${id}${i}`, chartID, songID: "", timeAchieved: 1, scoreData: { score, lamp: "CLEAR", grade: "" } })),
  scoreInfo: plays.map(([, , known], i) => ({ scoreID: `${id}${i}`, isNewScore: true, ...(known && { previousPB: { scoreData: { score: 9_000_000, lamp: "CLEAR" } } }) })),
  charts: [], songs: [],
}) as unknown as PlaySession;

describe("correção pessoal dos mapas novos", () => {
  it("guarda o melhor score da sessão e o recorde que havia antes", () => {
    expect(sessionTries(session("S", [["N0", 9_500_000, false], ["N0", 9_700_000, false], ["N1", 9_800_000, true]]))).toEqual([{ chartID: "N0", score: 9_700_000, lamp: "CLEAR", plays: [{ score: 9_500_000, lamp: "CLEAR" }, { score: 9_700_000, lamp: "CLEAR" }] }, { chartID: "N1", score: 9_800_000, lamp: "CLEAR", before: 9_000_000, beforeLamp: "CLEAR", plays: [{ score: 9_800_000, lamp: "CLEAR" }] }]);
  });
  it("sem casos não corrige, e com poucos corrige pouco", () => {
    expect(fitFresh([], model, index)).toBeNull();
    expect(fitFresh([{ chartID: "FAR", score: 9_000_000, lamp: "CLEAR" }], model, index)).toBeNull();
    const tries = (n: number) => Array.from({ length: n }, (_, i) => ({ chartID: `N${i}`, score: scoreAt(1), lamp: "CLEAR" as const }));
    const known = { ...model, count: 150 };
    expect(fitFresh(tries(2), known, index)!.shift).toBeCloseTo(2 / 12, 2);
    expect(fitFresh(tries(60), known, index)!.shift).toBeCloseTo(60 / 70, 2);
  });
  it("quem tem poucos recordes ainda está a subir, e conta-se com isso", () => {
    const tries = [{ chartID: "N0", score: scoreAt(0), lamp: "CLEAR" as const }];
    const shift = (count: number) => fitFresh(tries, { ...model, count }, index)!.shift;
    expect(shift(40)).toBeLessThan(shift(100));
    expect(shift(100)).toBeLessThan(shift(150));
    expect(shift(900)).toBe(shift(150));
  });
  it("as desistências contam à parte: baixam a hipótese, mas não o score esperado", () => {
    const real = Array.from({ length: 20 }, (_, i) => ({ chartID: `N${i}`, score: scoreAt(0), lamp: "CLEAR" as const }));
    const quits = Array.from({ length: 10 }, (_, i) => ({ chartID: `N${20 + i}`, score: 2_000_000, lamp: "FAILED" as const }));
    const without = fitFresh(real, model, index)!;
    const tuned = fitFresh([...real, ...quits], model, index)!;
    expect(tuned).toMatchObject({ shift: without.shift, spread: without.spread, count: 30 });
    expect(tuned.finish).toBeLessThan(without.finish);
    const features = { level: 18, d: 18, z: null };
    expect(predict({ ...model, fresh: tuned }, features, null)).toMatchObject({ finish: tuned.finish });
    expect(predict({ ...model, fresh: tuned }, features, 9_800_000).finish).toBe(1);
  });
  it("nos já jogados aprende só com as repetições, e não mexe nos novos", () => {
    const again = (score: number) => Array.from({ length: 60 }, (_, i) => ({ chartID: `N${i}`, score, lamp: "CLEAR" as const, before: 9_800_000 }));
    expect(fitReplays([{ chartID: "N0", score: 9_900_000, lamp: "CLEAR" }, { chartID: "N1", score: 9_900_000, lamp: "CLEAR", before: 5_000_000 }], model, index)).toBeNull();
    const features = { level: 18, d: 18, z: null };
    const better = fitReplays(again(9_950_000), model, index)!;
    expect(better.shift).toBeLessThan(0);
    expect(fitReplays(again(8_500_000), model, index)!.shift).toBeGreaterThan(0);
    expect(predict({ ...model, replays: better }, features, 9_800_000).mu).toBeLessThan(predict(model, features, 9_800_000).mu);
    expect(predict({ ...model, replays: better }, features, null)).toEqual(predict(model, features, null));
  });
  it("nos já jogados, uma desistência não conta como um mau score", () => {
    const again = (score: number) => Array.from({ length: 20 }, (_, i) => ({ chartID: `N${i}`, score, lamp: "CLEAR" as const, before: 9_800_000 }));
    expect(fitReplays([...again(9_850_000), ...again(3_000_000)], model, index)).toEqual(fitReplays(again(9_850_000), model, index));
    expect(fitReplays(again(3_000_000), model, index)).toBeNull();
  });
  it("quem faz mais UC e PUC do que o previsto passa a ter mais hipótese, em separado nos novos e nos já jogados", () => {
    const again = (lamp: Lamp, n = 40, beforeLamp: Lamp = "CLEAR") => Array.from({ length: n }, (_, i) => ({ chartID: `N${i}`, score: 9_990_000, lamp, before: 9_980_000, beforeLamp }));
    const features = { level: 18, d: 18, z: null };
    const chance = (m: PlayerModel, pb: number | null, lamp: ComboLamp) => predictCombo(m, features, pb, lamp, null, 1500);
    const UC = "ULTIMATE CHAIN", PUC = "PERFECT ULTIMATE CHAIN";
    expect(fitCombos([], model, index)).toBeNull();
    const good = { ...model, combos: fitCombos(again(PUC), model, index) };
    const bad = { ...model, combos: fitCombos(again("CLEAR"), model, index) };
    for (const lamp of [UC, PUC] as const) {
      expect(chance(good, 9_980_000, lamp)).toBeGreaterThan(chance(model, 9_980_000, lamp));
      expect(chance(bad, 9_980_000, lamp)).toBeLessThan(chance(model, 9_980_000, lamp));
      expect(chance(good, null, lamp)).toBe(chance(model, null, lamp));
    }
    // Pedir os 10 milhões não muda o PUC, e o UC nunca passa da hipótese do score pedido.
    expect(predictCombo(good, features, 9_997_000, PUC, 10_000_000, 1500)).toBe(chance(good, 9_997_000, PUC));
    expect(chance(good, 9_997_000, PUC)).toBeGreaterThan(0.05);
    const { mu, sigma } = predict(good, features, 9_980_000);
    expect(predictCombo(good, features, 9_980_000, UC, 9_995_000, 1500)).toBeLessThanOrEqual(scoreProbability(9_995_000, mu, sigma));
    // Com um só caso mexe pouco, e um UC que já existia não conta como feito.
    expect(fitCombos(again(PUC, 1), model, index)![PUC].replay).toBeLessThan(Math.log(1.5) + 1e-9);
    expect(fitCombos(again(UC, 40, UC), model, index)![UC].replay).toBe(0);
  });
  it("aprende se o MAXXIVE sai à primeira em mapas novos", () => {
    const samples = Array.from({ length: 40 }, (_, i) => ({ d: 18, z: null, y: 0, pb: { chartID: `S${i}`, scoreData: { score: 9_900_000, lamp: i % 2 ? "MAXXIVE CLEAR" : "CLEAR" } } })) as unknown as Sample[];
    const first = (lamp: Lamp, n: number, before?: number) => Array.from({ length: n }, (_, i) => ({ chartID: `N${i}`, score: 9_850_000, lamp, ...(before && { before }) }));
    const shift = (lamp: Lamp, n: number, before?: number) => fitNewLamps(first(lamp, n, before), model, index, samples)["MAXXIVE CLEAR"].shift;
    expect(shift("CLEAR", 30)).toBeLessThan(shift("CLEAR", 3));
    expect(shift("CLEAR", 3)).toBeLessThan(NEW_LAMP["MAXXIVE CLEAR"].shift);
    expect(shift("MAXXIVE CLEAR", 30)).toBeGreaterThan(NEW_LAMP["MAXXIVE CLEAR"].shift);
    // Sem mapas novos fica o ponto de partida, igual para todos.
    expect(shift("CLEAR", 30, 9_800_000)).toBe(NEW_LAMP["MAXXIVE CLEAR"].shift);
    // Os recordes dos próprios mapas não contam para a hipótese com que se comparam.
    const withOwn = [...samples, ...samples.slice(0, 30).map((s, i) => ({ ...s, pb: { chartID: `N${i}`, scoreData: { score: 9_900_000, lamp: "CLEAR" } } }))] as unknown as Sample[];
    expect(fitNewLamps(first("CLEAR", 30), model, index, withOwn)).toEqual(fitNewLamps(first("CLEAR", 30), model, index, samples));
  });
  it("mexe nos mapas nunca jogados e deixa os outros como estavam", () => {
    const fresh = { shift: 0.8, spread: 1.3, finish: 0.9, count: 40 };
    const tuned = { ...model, fresh };
    const features = { level: 18, d: 18, z: null };
    const chance = (m: PlayerModel, pb: number | null) => { const { mu, sigma } = predict(m, features, pb); return scoreProbability(9_900_000, mu, sigma); };
    expect(chance(model, null)).toBeCloseTo(0.5);
    expect(chance(tuned, null)).toBeLessThan(0.3);
    expect(chance(tuned, 9_800_000)).toBe(chance(model, 9_800_000));
  });
});

describe("ler as últimas sessões", () => {
  afterEach(() => vi.unstubAllGlobals());
  const user = { id: 7, username: "x", customPfpLocation: null } as ApiUser;
  const data = (fetchedAt: number) => ({ user, body: { pbs: [], charts: [], songs: [] }, fetchedAt });
  const setup = () => {
    const items = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => items.set(k, v) });
    const events = Array.from({ length: 12 }, (_, i) => ({ sessionID: `S${i}`, timeStarted: 100 - i, timeEnded: 200 - i }));
    let failing = false;
    const mock = vi.fn(async (url: string) => {
      const id = url.split("/").at(-1)!;
      if (failing && id !== "calendar") return new Response(JSON.stringify({ success: false, description: "" }), { status: 429 });
      const body = id === "calendar" ? events : session(id, [[`N${id.slice(1)}`, 9_500_000, false]]);
      return new Response(JSON.stringify({ success: true, description: "", body }));
    });
    vi.stubGlobal("fetch", mock);
    return { events, mock, fail: (on: boolean) => { failing = on; } };
  };
  it("lê só 8, guarda-as, e depois pede só as novas ou as que cresceram", async () => {
    const { events, mock } = setup();
    expect(await loadTries(data(1000))).toHaveLength(8);
    expect(mock).toHaveBeenCalledTimes(9);
    await loadTries(data(1000));
    expect(mock).toHaveBeenCalledTimes(9);
    events[0]!.timeEnded = 999;
    events.unshift({ sessionID: "S50", timeStarted: 500, timeEnded: 600 });
    const tries = await loadTries(data(2000));
    expect(mock).toHaveBeenCalledTimes(12);
    expect(tries.map((x) => x.chartID)).toEqual(["N50", "N0", "N1", "N2", "N3", "N4", "N5", "N6"]);
    // O resumo é sempre o da sessão mais recente.
    expect(cachedRecap(7)).toMatchObject({ ended: 600, session: { id: "S50" } });
  });
  it("com um 429 para logo e fica com o que já sabia", async () => {
    const { events, mock, fail } = setup();
    const before = await loadTries(data(1000));
    mock.mockClear();
    for (const e of events) e.timeEnded++;
    fail(true);
    expect(await loadTries(data(2000))).toEqual(before);
    expect(mock).toHaveBeenCalledTimes(5);
    expect(cachedTries(7)).toEqual(before);
  });
  it("sem rede não faz pedidos", async () => {
    const { mock } = setup();
    expect(await loadTries({ ...data(1000), offline: true })).toEqual([]);
    expect(mock).not.toHaveBeenCalled();
  });
});
