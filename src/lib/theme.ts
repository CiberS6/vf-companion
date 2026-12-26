/** Temas de cor. As cores estão no topo de `styles.css`, em `[data-theme]`; os nomes são iguais em todas as línguas. */
export const THEMES = ["gradient", "overdrive", "neon-tide", "seventh-heaven", "zero-g", "outbreak", "first-stage"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_NAMES: Record<Theme, string> = {
  gradient: "Gradient", overdrive: "Overdrive", "neon-tide": "Neon Tide", "seventh-heaven": "Seventh Heaven", "zero-g": "Zero-G", outbreak: "Outbreak", "first-stage": "First Stage",
};

const KEY = "vf:theme";

export const pickTheme = (saved: string | null): Theme => THEMES.find((theme) => theme === saved) ?? "gradient";
export function readTheme(): Theme {
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEY); } catch { /* modo privado */ }
  return pickTheme(saved);
}
export function writeTheme(theme: Theme): void {
  try { localStorage.setItem(KEY, theme); } catch { /* modo privado */ }
}

/** Valor de uma cor do tema em uso. */
export const themeColour = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();

/** Muda a página toda, e a barra do browser num telemóvel. */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColour("bar"));
}
