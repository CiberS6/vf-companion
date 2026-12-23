import { describe, expect, it } from "vitest";
import { decide, decodeShared, encodeShared, mayHaveCompanion } from "../src/lib/companion.ts";
import { encodeBook, slotOf } from "../src/lib/chartBook.ts";
import type { BookChart } from "../src/lib/chartBook.ts";
import type { ChartEntry } from "../src/lib/types.ts";
import type { Shared } from "../src/lib/companion.ts";

const shared: Shared = { userId: 1, at: 5, readAt: 9, items: [{ chartID: "a", phase: "farm", target: { score: 9_800_000, lamp: "CLEAR" }, done: false }] };

describe("ligação ao plugin do jogo", () => {
  it("o estado sobrevive à ida e volta, e cada linha da janela fica numa só linha", () => {
    const body = encodeShared(shared, [
      { kind: "summary", text: "VF 20" }, { kind: "phase", text: "Farm" },
      { kind: "chart", done: true, meter: 3, text: "A\tB\nC", goal: "9 800 000 CLEAR", difficulty: "5.0", gain: "+0.010", gameID: 1660 },
    ]);
    expect(decodeShared(body)).toEqual(shared);
    const lines = body.split("\n");
    expect(lines.slice(1)).toEqual(["S\tVF 20", "P\tFarm", "I\t1\t3\tA B C\t9 800 000 CLEAR\t5.0\t+0.010\t1660"]);
  });
  it("não aceita um estado estragado", () => {
    for (const body of ["", "x", "null", "{}", JSON.stringify({ ...shared, items: [{ chartID: 1 }] }), JSON.stringify({ ...shared, at: "x" })]) expect(decodeShared(body)).toBeNull();
  });
  it("reenvia a lista se o jogo tiver as linhas num formato antigo", () => {
    expect(decide({ ...shared, format: 2 }, shared)).toBe("push");
    expect(decide({ ...shared, format: 2 }, { ...shared, format: 2 })).toBe("same");
    expect(decide(shared, { ...shared, format: 2 })).toBe("same");
  });
  it("ganha a última mudança do jogador", () => {
    expect(decide({ ...shared, at: 6, readAt: 0, items: [] }, shared)).toBe("push");
    expect(decide({ ...shared, at: 4, readAt: 99, items: [] }, shared)).toBe("apply");
    expect(decide(shared, shared)).toBe("same");
    expect(decide({ ...shared, readAt: 10 }, shared)).toBe("push");
  });
  it("um aparelho novo, com uma lista criada sozinha, recebe a que já existe", () => {
    const old = { ...shared, at: 0 };
    expect(decide({ ...old, readAt: 99, items: [] }, old)).toBe("apply");
  });
  it("só procura o plugin neste PC ou por endereço IP", () => {
    expect(["localhost", "192.168.1.20"].map(mayHaveCompanion)).toEqual([true, true]);
    expect(["exemplo.github.io", "1.2.3.4.example.com", ""].map(mayHaveCompanion)).toEqual([false, false, false]);
  });
});

describe("resumo dos mapas para o jogo", () => {
  const chart = (over: object) => ({ chartID: "x", gameID: 1660, title: "MAY\tHEM", difficulty: "MXM", levelNum: 20, ...over }) as ChartEntry;
  it("junta as dificuldades de cada música, por ordem", () => {
    const row = (c: ChartEntry): BookChart => ({ chart: c, slot: slotOf(c.difficulty), record: "", goal: "9 800 000 CLEAR", difficulty: "5.0", meter: 3, gain: "", mine: false });
    expect(encodeBook("1|2", [row(chart({})), row(chart({ gameID: 7, title: "B" })), row(chart({ difficulty: "EXH", levelNum: 17.5 }))]).split("\n")).toEqual([
      "1|2", "T\t1660\tMAY HEM", "C\t1660\t3\t3\tEXH 17.5\t\t9 800 000 CLEAR\t5.0\t", "C\t1660\t5\t3\tMXM 20\t\t9 800 000 CLEAR\t5.0\t",
      "T\t7\tB", "C\t7\t5\t3\tMXM 20\t\t9 800 000 CLEAR\t5.0\t",
    ]);
  });
  it("as seis dificuldades especiais ocupam o mesmo lugar", () => {
    expect((["NOV", "ADV", "EXH", "INF", "NBL", "MXM", "ULT"] as const).map(slotOf)).toEqual([1, 2, 3, 4, 4, 5, 6]);
  });
});
