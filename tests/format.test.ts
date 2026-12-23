import { describe, expect, it } from "vitest";
import { formatScore, parseScore } from "../src/lib/format.ts";
import { nextClassAt } from "../src/lib/volforce.ts";

describe("parseScore", () => {
  it.each([
    ["980", 9_800_000], ["99", 9_900_000], ["9912", 9_912_000], ["9.8", 9_800_000], ["9,85M", 9_850_000],
    ["9 912 345", 9_912_345], ["9.912.345", 9_912_345], ["9912345", 9_912_345], ["1000", 10_000_000],
    ["10000000", 10_000_000], ["10", 10_000_000],
  ])("%s -> %i", (text, score) => expect(parseScore(text)).toBe(score));
  it.each(["", "abc", "12345678", "10.5", "-5", "9..8"])("recusa %j", (text) => expect(parseScore(text)).toBeNull());
  it("lê o que escreve", () => expect(parseScore(formatScore(9_921_281))).toBe(9_921_281));
});

describe("nextClassAt", () => {
  it("dá os limites do grau atual", () => {
    expect(nextClassAt(20.674)).toEqual({ current: 20, next: 21 });
    expect(nextClassAt(18.004)).toEqual({ current: 18, next: 18.25 });
    expect(nextClassAt(15.8)).toEqual({ current: 15.75, next: 16 });
    expect(nextClassAt(23.5)).toBeNull();
  });
});
