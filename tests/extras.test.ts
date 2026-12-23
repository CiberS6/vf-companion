import { afterEach, describe, expect, it, vi } from "vitest";
import { isStale } from "../scripts/auto-charts.ts";
import { FORGOTTEN_DAYS } from "../src/config.ts";
import { MESSAGES, LANGS, pickLang } from "../src/i18n/index.tsx";
import { loadPlayer } from "../src/lib/api.ts";
import { listAttempts } from "../src/lib/attempts.ts";
import { findForgotten } from "../src/lib/forgotten.ts";
import { buildChartIndex } from "../src/lib/model.ts";
import { analyzePlayer } from "../src/lib/player.ts";
import type { Play } from "../src/lib/plays.ts";
import { levelLabel, levelProgress, missingCharts } from "../src/lib/progress.ts";
import { recapSession } from "../src/lib/recap.ts";
import type { ApiScore, ChartEntry, Lamp, PbsBody } from "../src/lib/types.ts";

const DAY = 86_400_000;
const NOW = 400 * DAY;
const charts: ChartEntry[] = Array.from({ length: 240 }, (_, i) => {
  const levelNum = Math.round((16 + Math.floor(i / 8) / 10) * 10) / 10;
  return { chartID: `C${i}`, gameID: i, title: `Song ${i}`, artist: "", aliases: [], difficulty: "MXM", levelNum, sTier: levelNum, radar: null, maxEx: null, maxChain: null, jacket: null };
});
const index = buildChartIndex(charts);
const player = (change: Record<string, { score: number; lamp?: Lamp; at: number | null }> = {}) => {
  const used = charts.filter((_, i) => i % 2 === 0);
  const body: PbsBody = {
    pbs: used.map((c) => {
      const own = change[c.chartID];
      const score = own?.score ?? Math.round(9_970_000 - (c.levelNum - 16) * 60_000 - (c.gameID % 7) * 5_000);
      return { chartID: c.chartID, songID: c.chartID, timeAchieved: own ? own.at : NOW - DAY, scoreData: { score, lamp: own?.lamp ?? "EXCESSIVE CLEAR", grade: "" }, calculatedData: {} };
    }),
    charts: used.map((c) => ({ chartID: c.chartID, legacyChartID: "", level: String(c.levelNum), levelNum: c.levelNum, difficulty: "MXM", versions: [], data: { inGameID: c.gameID } })),
    songs: used.map((c) => ({ id: c.chartID, title: c.title, artist: "" })),
  };
  return analyzePlayer({ user: { id: 1, username: "P", customPfpLocation: null }, body, fetchedAt: NOW }, index);
};

describe("esquecidos", () => {
  const old = { score: 9_400_000, at: NOW - (FORGOTTEN_DAYS + 5) * DAY };
  it("só mostra recordes antigos, abaixo do normal, que dão ganho e não estão escondidos", () => {
    const p = player({ C238: old, C236: { ...old, at: NOW - 3 * DAY }, C234: { ...old, at: null } });
    const found = findForgotten(p, index, new Set());
    expect(found.map((f) => f.chart.chartID).sort()).toEqual(["C234", "C238"]);
    expect(found.find((f) => f.chart.chartID === "C238")).toMatchObject({ days: FORGOTTEN_DAYS + 5 });
    expect(found.every((f) => f.goal.gain > 0 && f.goal.score > 9_400_000)).toBe(true);
    expect(findForgotten(p, index, new Set(["C238"])).some((f) => f.chart.chartID === "C238")).toBe(false);
  });
});

describe("tentativas", () => {
  it("ordena por data e marca os recordes de score", () => {
    const play = (scoreID: string, timeAchieved: number | null, score: number): ApiScore => ({ scoreID, chartID: "C", songID: "S", timeAchieved, scoreData: { score, lamp: "CLEAR" } });
    const list = listAttempts([play("c", 3, 9_500_000), play("b", 2, 9_600_000), play("a", 1, 9_000_000), play("z", null, 8_000_000)], 18);
    expect(list.map((a) => [a.scoreID, a.record])).toEqual([["z", true], ["a", true], ["b", true], ["c", false]]);
  });
});

describe("judgements", () => {
  it("acompanham cada tentativa", () => {
    const scoreData: ApiScore["scoreData"] = { score: 9_932_637, lamp: "MAXXIVE CLEAR", judgements: { critical: 2278, near: 15, miss: 8 }, optional: { maxCombo: 655, exScore: 6819 } };
    const [only] = listAttempts([{ scoreID: "a", chartID: "C", songID: "S", timeAchieved: 1, scoreData }], 18);
    expect(only!.detail).toMatchObject({ judgements: { critical: 2278, near: 15, miss: 8 }, optional: { maxCombo: 655, exScore: 6819 } });
  });
});

describe("resumo da sessão", () => {
  it("conta recordes e mapas novos e não repete mapas nas melhores", () => {
    const play = (chartID: string, over: Partial<Play>): Play => ({ scoreID: `${chartID}${over.vf}`, chartID, title: "", difficulty: "MXM", level: 18, at: 0, score: 9e6, lamp: "CLEAR", vf: 0.3, before: { score: 1, lamp: "CLEAR" }, record: false, gain: 0, detail: {}, ...over });
    const plays = [play("A", { gain: 0.01, record: true }), play("A", { gain: 0.02, record: true, vf: 0.4 }), play("B", { vf: 0.5 }), play("C", { before: null, vf: 0.1 })];
    const recap = recapSession({ id: "", startedAt: 0, gain: 0.03, plays });
    expect(recap).toMatchObject({ plays: 4, records: 2, newCharts: 1, gain: 0.03 });
    expect(recap.best.map((p) => p.chartID)).toEqual(["A", "B", "C"]);
    expect(recap.best[0]!.gain).toBe(0.02);
  });
});

describe("progresso por nível", () => {
  it("conta cada resultado e lista o que falta, do mais perto para o mais longe", () => {
    const p = player({ C0: { score: 10_000_000, lamp: "PERFECT ULTIMATE CHAIN", at: 1 } });
    const level16 = levelProgress(p.summary, index).find((l) => l.level === 16)!;
    expect(level16).toMatchObject({ total: 80, played: 40 });
    expect(level16.done).toMatchObject({ PUC: 1, UC: 1, MAXXIVE: 1, CLEAR: 40 });
    const missing = missingCharts(p.summary, index, { level: 16, whole: true }, "S");
    expect(missing).toHaveLength(80 - level16.done.S);
    const scores = missing.map((m) => m.current?.pb.scoreData.score ?? -1);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(level16.parts).toHaveLength(10);
    expect(level16.parts[0]!.level).toBe(16.9);
    for (const key of ["total", "played"] as const) expect(level16.parts.reduce((s, x) => s + x[key], 0)).toBe(level16[key]);
    const part = level16.parts.find((x) => x.level === 16.5)!;
    const left = missingCharts(p.summary, index, part, "S");
    expect(left).toHaveLength(part.total - part.done.S);
    expect(left.every((m) => m.chart.levelNum === 16.5)).toBe(true);
    expect([levelLabel(level16), levelLabel({ level: 18, whole: false }), levelLabel({ level: 18, whole: true }), levelLabel({ level: 17.5, whole: false })]).toEqual(["16", "18.0", "18", "17.5"]);
  });
});

describe("línguas", () => {
  it("escolhe a guardada, depois a do browser, e por fim inglês", () => {
    expect([pickLang("ja"), pickLang("pt"), pickLang("xx"), pickLang(null)]).toEqual(["ja", "pt", "en", "en"]);
  });
  it("todas têm os mesmos textos, nenhum vazio, e usam os mesmos valores", () => {
    const flat = (value: unknown, path: string): [string, string][] => {
      if (typeof value === "string") return [[path, value]];
      if (typeof value === "function") return [[path, String((value as (...a: unknown[]) => unknown)(...Array.from({ length: value.length }, (_, i) => 71 + i)))]];
      return Object.entries(value as object).flatMap(([k, v]) => flat(v, `${path}.${k}`));
    };
    const base = flat(MESSAGES.pt, "");
    for (const lang of LANGS) {
      const texts = flat(MESSAGES[lang], "");
      expect(texts.map(([k]) => k)).toEqual(base.map(([k]) => k));
      for (const [i, [key, text]] of texts.entries()) {
        expect(text.trim(), `${lang}${key}`).not.toBe("");
        const marks = (s: string) => (s.match(/\*\*|\+\+|\[\[|\]\]/g) ?? []).sort().join("");
        expect(marks(text), `${lang}${key}`).toBe(marks(base[i]![1]));
      }
    }
  });
});

describe("atualização automática", () => {
  it("só gera a lista outra vez passado um dia, ou se não existir", () => {
    const at = "2026-01-01T00:00:00.000Z";
    expect(isStale(at, Date.parse(at) + DAY - 1)).toBe(false);
    expect(isStale(at, Date.parse(at) + DAY)).toBe(true);
    expect(isStale(null, 0)).toBe(true);
    expect(isStale("lixo", 0)).toBe(true);
  });
});

describe("sem rede", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("mostra os últimos scores guardados, mesmo fora do prazo", async () => {
    const saved = { user: { id: 1, username: "Someone", customPfpLocation: null }, body: { pbs: [], charts: [], songs: [] }, fetchedAt: 1 };
    const items = new Map([["vf:player:2:someone", JSON.stringify(saved)]]);
    vi.stubGlobal("localStorage", { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => items.set(k, v), removeItem: (k: string) => items.delete(k), key: (i: number) => [...items.keys()][i] ?? null, get length() { return items.size; } });
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
    expect(await loadPlayer("Someone")).toMatchObject({ offline: true, fetchedAt: 1 });
    await expect(loadPlayer("Other")).rejects.toMatchObject({ kind: "offline" });
  });
});
