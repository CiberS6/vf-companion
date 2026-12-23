import { CHART_IMAGES_LOCAL, CHART_IMAGES_URL, JACKETS_URL, CHART_INDEX_SITE } from "../config.ts";
import type { ChartEntry, Difficulty, GameVersion, Lamp, Radar } from "./types.ts";

const INDEX_DIFFICULTY: Record<Difficulty, string> = {
  NOV: "1", ADV: "2", EXH: "3", INF: "4i", GRV: "4g", HVN: "4h", VVD: "4v", XCD: "4x", NBL: "4n", MXM: "5", ULT: "6",
};

/** Página do site das charts com o desenho do chart. */
export const chartViewUrl = (chart: ChartEntry) =>
  `${CHART_INDEX_SITE}/s/${String(chart.gameID).padStart(4, "0")}/${INDEX_DIFFICULTY[chart.difficulty]}/`;

const IMAGE_SUFFIX: Partial<Record<Difficulty, string>> = { NOV: "1n", ADV: "2a", EXH: "3e", MXM: "5m", ULT: "6u" };

/** Pasta com as camadas da imagem de uma chart, ou null se não soubermos o nome. */
export function chartImagesUrl({ gameID, jacket, difficulty }: Pick<ChartEntry, "gameID" | "jacket" | "difficulty">, local: boolean): string | null {
  if (!CHART_IMAGES_URL || !jacket) return null;
  const name = `${String(gameID).padStart(4, "0")}_${jacket.split("/")[0]}`;
  return `${local ? CHART_IMAGES_LOCAL : CHART_IMAGES_URL}/${name}/${name}_${IMAGE_SUFFIX[difficulty] ?? "4i"}_xl_layers`;
}

/** 83 -> "1:23" */
export const formatTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export const LAMP_SHORT: Record<Lamp, string> = {
  FAILED: "FAILED", CLEAR: "CLEAR", "EXCESSIVE CLEAR": "EXCESSIVE", "MAXXIVE CLEAR": "MAXXIVE",
  "ULTIMATE CHAIN": "UC", "PERFECT ULTIMATE CHAIN": "PUC",
};

export const VERSION_NAMES: Record<GameVersion, string> = {
  booth: "BOOTH", inf: "INFINITE INFECTION", gw: "GRAVITY WARS", heaven: "HEAVENLY HAVEN", vivid: "VIVID WAVE", exceed: "EXCEED GEAR", v7: "∇",
};

export const SKILL_LABELS: Record<keyof Radar, string> = {
  notes: "Notes", peak: "Peak", tsumami: "Tsumami", tricky: "Tricky", handtrip: "Hand-trip", onehand: "One-hand",
};

export const formatVf = (vf: number) => vf.toFixed(3);

/** 9921281 -> "9 921 281", com espaços que não partem a linha. */
export const formatScore = (score: number) => String(score).replace(/\B(?=(\d{3})+$)/g, "\u00a0");

/**
 * Lê um score como os jogadores o dizem: "980" e "9.8" são 9 800 000, "9912" é 9 912 000.
 * Devolve null se não der para perceber.
 */
export function parseScore(text: string): number | null {
  const compact = text.trim().toLowerCase().replace(/[\s\u00a0]/g, "").replace(/m$/, "");
  const decimal = compact.match(/^(\d{1,2})[.,](\d{1,6})$/);
  if (decimal) {
    const value = Math.round(Number(`${decimal[1]}.${decimal[2]}`) * 1_000_000);
    return value <= 10_000_000 ? value : null;
  }
  const digits = /^\d{1,3}([.,]\d{3})+$/.test(compact) ? compact.replace(/[.,]/g, "") : compact;
  if (!/^\d{1,8}$/.test(digits)) return null;
  if (/^10+$/.test(digits)) return 10_000_000;
  // Menos de 7 algarismos é uma abreviatura; completa com zeros.
  const value = Number(digits.padEnd(7, "0"));
  return value <= 10_000_000 ? value : null;
}

/** Capa de um mapa: pequena (108 px, ~4 KB) para as listas, grande para o detalhe. */
export function jacketUrl({ gameID, jacket }: Pick<ChartEntry, "gameID" | "jacket">, large = false): string | null {
  if (!JACKETS_URL || !jacket) return null;
  const id = String(gameID).padStart(4, "0");
  const [name, number] = jacket.split("/");
  return `${JACKETS_URL}/${id}_${name}/jk_${id}_${number}_${large ? "b" : "s"}.webp`;
}
