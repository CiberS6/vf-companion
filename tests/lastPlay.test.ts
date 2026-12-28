import { describe, expect, it } from "vitest";
import { bookName, encodeBook, encodeLast, newerPlay } from "../src/lib/chartBook.ts";
import { lastPlayOf, metBy, notePlay } from "../src/lib/lastPlay.ts";
import type { LastPlay } from "../src/lib/lastPlay.ts";
import { buildChartIndex } from "../src/lib/model.ts";
import type { Player } from "../src/lib/player.ts";
import type { ChartEntry, PlaySession } from "../src/lib/types.ts";
import type { Lamp } from "../src/lib/types.ts";
import { chartVolforce } from "../src/lib/volforce.ts";
import type { RatedPb } from "../src/lib/volforce.ts";

const rateChart = (chartID: string, level: number, score: number, lamp: Lamp) => [{ pb: { chartID, scoreData: { score, lamp } }, chart: { chartID, levelNum: level }, vf: chartVolforce(level, score, lamp) }] as unknown as RatedPb[];

const play = (over: Partial<LastPlay> = {}): LastPlay => ({ scoreID: "s", chartID: "a", at: 100, score: 9_700_000, lamp: "CLEAR", before: { score: 9_600_000, lamp: "CLEAR" }, gain: 0, ...over });

describe("última play", () => {
  it("é a mais recente da sessão, mesmo pior do que o recorde", () => {
    const score = (scoreID: string, timeAchieved: number, score: number) => ({ scoreID, chartID: "a", songID: "a", timeAchieved, scoreData: { score, lamp: "CLEAR", grade: "" } });
    const session = {
      session: { sessionID: "x", timeStarted: 1, timeEnded: 9 }, charts: [{ chartID: "a", levelNum: 18, difficulty: "MXM" }], songs: [{ id: "a", title: "A" }],
      scores: [score("2", 5, 9_500_000), score("1", 3, 9_800_000)],
      scoreInfo: [{ scoreID: "1", previousPB: { scoreData: { score: 9_600_000, lamp: "CLEAR" } } }, { scoreID: "2", previousPB: { scoreData: { score: 9_600_000, lamp: "CLEAR" } } }],
    } as unknown as PlaySession;
    const last = lastPlayOf(session, rateChart("a", 18, 9_800_000, "CLEAR"))!;
    expect(last).toMatchObject({ scoreID: "2", score: 9_500_000, before: { score: 9_800_000 }, gain: 0 });
    expect(notePlay(last)).toEqual({ note: "below", points: 300_000 });
  });
  it("diz o que mudou face ao recorde", () => {
    expect(notePlay(play())).toEqual({ note: "score", points: 100_000 });
    expect(notePlay(play({ before: null })).note).toBe("first");
    expect(notePlay(play({ score: 9_600_000, lamp: "MAXXIVE CLEAR" })).note).toBe("clear");
    expect(notePlay(play({ score: 9_500_000, lamp: "MAXXIVE CLEAR" })).note).toBe("clear");
    expect(notePlay(play({ score: 9_600_000 })).note).toBe("same");
  });
  it("o objetivo tem de estar escolhido antes de jogar", () => {
    const goal = (at: number, score = 9_700_000) => ({ target: { score, lamp: "CLEAR" as const }, at });
    expect([metBy(play(), goal(50)), metBy(play(), goal(200)), metBy(play(), goal(50, 9_800_000)), metBy(play(), undefined), metBy(play(), { target: null, at: 1 })]).toEqual([true, false, false, false, false]);
  });
  it("vai para o plugin numa linha, antes dos mapas", () => {
    const index = buildChartIndex([{ chartID: "a", gameID: 1, title: "A\tB", difficulty: "MXM", levelNum: 18, sTier: 18, radar: null } as unknown as ChartEntry]);
    const line = encodeLast({ last: play({ gain: 0.012 }) } as Player, index, {})!;
    expect(line.replace(/\u00a0/g, " ").split("\t")).toEqual(["L", "100", "A B", "MXM 18", "9 700 000 CLEAR", "+0.012", "score", "100 000", "0"]);
    expect(encodeBook("1|2", [], 0.3, line).split("\n").map((l) => l[0])).toEqual(["1", "F", "L"]);
    expect(encodeLast({ last: play({ chartID: "saiu" }) } as Player, index, {})).toBeNull();
  });
});

describe("scores que outro aparelho já leu", () => {
  const index = buildChartIndex([]);
  const device = (fetchedAt: number, scoreID: string | null, id = 7) => ({ data: { user: { id }, fetchedAt }, model: null, last: scoreID && play({ scoreID }) }) as unknown as Player;
  const pc = (fetchedAt: number, scoreID: string | null, id?: number) => bookName(device(fetchedAt, scoreID, id), index);
  const none = new Set<string>();
  it("o telemóvel vai buscar a play que o PC importou", () => {
    expect(newerPlay(pc(200, "nova"), device(100, "velha"), none)).toBe("nova");
    expect(newerPlay(pc(200, "nova"), device(100, null), none)).toBe("nova");
  });
  it("não pede nada sem novidades, de outro jogador ou com scores mais antigos", () => {
    expect(newerPlay(pc(200, "velha"), device(100, "velha"), none)).toBeNull();
    expect(newerPlay(pc(200, null), device(100, "velha"), none)).toBeNull();
    expect(newerPlay(pc(200, "nova", 8), device(100, "velha"), none)).toBeNull();
    expect(newerPlay(pc(50, "nova"), device(100, "velha"), none)).toBeNull();
    expect(newerPlay("", device(100, "velha"), none)).toBeNull();
  });
  it("cada play só se vai buscar uma vez, e o PC não responde ao resumo atrasado do telemóvel", () => {
    expect(newerPlay(pc(200, "nova"), device(100, "velha"), new Set(["nova"]))).toBeNull();
    expect(newerPlay(pc(300, "velha"), device(200, "nova"), new Set(["velha", "nova"]))).toBeNull();
  });
});
