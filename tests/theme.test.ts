import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { pickTheme, THEME_NAMES, THEMES } from "../src/lib/theme.ts";

const css = readFileSync("src/styles.css", "utf8");
const block = (theme: string) => css.match(new RegExp(`\\[data-theme="${theme}"\\] \\{([^}]*)\\}`))?.[1] ?? "";
const names = (theme: string) => [...block(theme).matchAll(/(--[\w-]+):/g)].map((m) => m[1]).sort();

it("um tema desconhecido volta ao de origem", () => {
  expect(pickTheme(null)).toBe("gradient");
  expect(pickTheme("outro")).toBe("gradient");
  expect(pickTheme("overdrive")).toBe("overdrive");
});

it("todos os temas definem as mesmas cores", () => {
  expect(names("gradient").length).toBeGreaterThan(10);
  for (const theme of THEMES) {
    expect(names(theme), theme).toEqual(names("gradient"));
    expect(THEME_NAMES[theme]).not.toBe("");
  }
});

/** Contraste entre duas cores, como na norma WCAG. */
function contrast(a: string, b: string): number {
  const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i]!, 0);
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
}

it("o texto lê-se bem em todos os temas", () => {
  for (const theme of THEMES) {
    const of = (name: string) => block(theme).match(new RegExp(`--${name}: (#[0-9a-f]{6})`))![1]!;
    for (const [text, under] of [["text", "raised"], ["muted", "raised"], ["accent", "surface"], ["accent-soft", "raised"], ["ink", "accent"], ["rival", "surface"]] as const)
      expect(contrast(of(text), of(under)), `${theme}: ${text} / ${under}`).toBeGreaterThanOrEqual(4.5);
  }
});
