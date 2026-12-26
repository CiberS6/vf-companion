import type { I18n } from "../i18n/index.tsx";
import { formatScore, formatVf, LAMP_SHORT } from "./format.ts";
import type { Player } from "./player.ts";
import type { PlayedSession } from "./plays.ts";
import { recapSession } from "./recap.ts";
import { themeColour } from "./theme.ts";
import type { Difficulty, Lamp } from "./types.ts";
import { gradeOf, volforceClass } from "./volforce.ts";

const WIDTH = 1400, MARGIN = 40, HEADER = 170, ROW = 46, FOOTER = 60, COLUMNS = 2, GAP = 32;
const FONT = '"Saira Variable", "Yu Gothic UI", "Hiragino Sans", "Noto Sans JP", "Malgun Gothic", "Noto Sans KR", system-ui, sans-serif';
/** As do tema em uso, lidas ao fazer a imagem. */
const COLOURS = {
  get bg() { return themeColour("bg"); }, get surface() { return themeColour("surface"); }, get text() { return themeColour("text"); },
  get muted() { return themeColour("muted"); }, get ink() { return themeColour("ink"); }, get accent() { return themeColour("accent"); }, silver: "#c9d3cc",
};
const LAMP_COLOURS: Record<Lamp, string> = {
  FAILED: "#a3afa5", CLEAR: "#7dea9b", "EXCESSIVE CLEAR": "#d79bff", "MAXXIVE CLEAR": "#e6ece7", "ULTIMATE CHAIN": "#ff8ac2", "PERFECT ULTIMATE CHAIN": "#ffd84a",
};
const DIFFICULTY_COLOURS: Record<Difficulty, string> = {
  NOV: "#a99bff", ADV: "#ffd84a", EXH: "#ff8076", MXM: "#dbe3dd", INF: "#ff8fd0", GRV: "#ffab5c", HVN: "#7fd0ff", VVD: "#ff7be0", XCD: "#8fb0ff", NBL: "#b4f53d", ULT: "#ffe9a0",
};

type Write = (value: string, x: number, y: number, size: number, colour: string, weight?: number, align?: CanvasTextAlign, max?: number) => void;

/** Imagem com o cabeçalho e o rodapé comuns, sem capas nem logótipos. */
async function drawPage(width: number, height: number, footer: string, paint: (c: CanvasRenderingContext2D, text: Write) => void): Promise<Blob> {
  await Promise.all([500, 700, 800].map((w) => document.fonts.load(`${w} 20px "Saira Variable"`)));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("Este browser não consegue desenhar imagens");
  const text: Write = (value, x, y, size, colour, weight = 500, align = "left", max = Infinity) => {
    c.font = `${weight} ${size}px ${FONT}`;
    c.fillStyle = colour;
    c.textAlign = align;
    let shown = value;
    if (c.measureText(shown).width > max) {
      const chars = [...value];
      while (chars.length && c.measureText(`${chars.join("")}…`).width > max) chars.pop();
      shown = `${chars.join("")}…`;
    }
    c.fillText(shown, x, y);
  };

  c.fillStyle = COLOURS.bg;
  c.fillRect(0, 0, width, height);
  const line = c.createLinearGradient(0, 0, width, 0);
  line.addColorStop(0, COLOURS.accent);
  line.addColorStop(1, COLOURS.silver);
  c.fillStyle = line;
  c.fillRect(0, 0, width, 8);
  paint(c, text);
  text(footer, MARGIN, height - 22, 17, COLOURS.muted, 500, "left", width - 2 * MARGIN);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("A imagem não foi criada"))), "image/png"));
}

function box(c: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, colour: string, radius = 6) {
  c.fillStyle = colour;
  c.beginPath();
  c.roundRect(x, y, width, height, radius);
  c.fill();
}

export function drawB50({ data, summary }: Player, { t, dates }: I18n): Promise<Blob> {
  const rows = Math.ceil(summary.b50.length / COLUMNS);
  return drawPage(WIDTH, HEADER + rows * ROW + FOOTER, t.b50.footer, (c, text) => {
  const { name, tier } = volforceClass(summary.total);
  text(data.user.username, MARGIN, 82, 46, COLOURS.text, 800, "left", 800);
  text(`${dates.long(data.fetchedAt)} · ${t.b50.best50}`, MARGIN, 124, 22, COLOURS.muted);
  text(formatVf(summary.total), WIDTH - MARGIN, 88, 58, COLOURS.text, 800, "right");
  text(`${t.compare.volforce} · ${name} ${tier}`, WIDTH - MARGIN, 124, 22, COLOURS.muted, 500, "right");

  const width = (WIDTH - 2 * MARGIN - GAP) / COLUMNS;
  summary.b50.forEach(({ pb, chart, song, vf }, i) => {
    const x = MARGIN + Math.floor(i / rows) * (width + GAP);
    const y = HEADER + (i % rows) * ROW;
    const base = y + 28;
    box(c, x, y, width, ROW - 6, COLOURS.surface);
    text(String(i + 1), x + 38, base, 18, COLOURS.muted, 500, "right");
    box(c, x + 50, y + 8, 88, 24, DIFFICULTY_COLOURS[chart.difficulty], 4);
    text(`${chart.difficulty} ${chart.levelNum}`, x + 94, y + 26, 16, COLOURS.ink, 700, "center");
    text(song.title, x + 150, base, 19, COLOURS.text, 700, "left", width - 150 - 312);
    text(`${formatScore(pb.scoreData.score)} ${gradeOf(pb.scoreData.score)}`, x + width - 160, base, 17, COLOURS.text, 500, "right");
    text(LAMP_SHORT[pb.scoreData.lamp], x + width - 76, base, 13, LAMP_COLOURS[pb.scoreData.lamp], 700, "right", 80);
    text(formatVf(vf), x + width - 12, base, 20, COLOURS.text, 800, "right");
  });
  });
}

/** Resumo de uma sessão: números grandes e as melhores plays. */
export function drawRecap({ data }: Player, session: PlayedSession, { t, dates }: I18n): Promise<Blob> {
  const { plays, records, newCharts, gain, best } = recapSession(session);
  const width = 1000, top = 330, row = 78;
  return drawPage(width, top + best.length * row + FOOTER + 10, t.b50.footer, (c, text) => {
    text(data.user.username, MARGIN, 82, 46, COLOURS.text, 800, "left", 560);
    text(`${t.recap.heading} · ${dates.long(session.startedAt)}`, MARGIN, 124, 22, COLOURS.muted, 500, "left", 640);
    text(`+${formatVf(gain)}`, width - MARGIN, 88, 58, COLOURS.accent, 800, "right");
    text(t.recap.gained, width - MARGIN, 124, 20, COLOURS.muted, 500, "right", 260);
    const cell = (width - 2 * MARGIN - 32) / 3;
    [[plays, t.recap.plays], [records, t.recap.records], [newCharts, t.recap.fresh]].forEach(([value, label], i) => {
      const x = MARGIN + i * (cell + 16);
      box(c, x, 156, cell, 96, COLOURS.surface, 8);
      text(String(value), x + 20, 204, 38, COLOURS.text, 800);
      text(String(label), x + 20, 236, 18, COLOURS.muted, 500, "left", cell - 40);
    });
    text(t.recap.best, MARGIN, 302, 24, COLOURS.text, 700);
    best.forEach((p, i) => {
      const y = top + i * row;
      box(c, MARGIN, y, width - 2 * MARGIN, row - 8, COLOURS.surface, 8);
      box(c, MARGIN + 14, y + 12, 88, 24, DIFFICULTY_COLOURS[p.difficulty], 4);
      text(`${p.difficulty} ${p.level}`, MARGIN + 58, y + 30, 16, COLOURS.ink, 700, "center");
      text(p.title, MARGIN + 116, y + 32, 21, COLOURS.text, 700, "left", width - 2 * MARGIN - 116 - 150);
      text(`${formatScore(p.score)} ${gradeOf(p.score)}`, MARGIN + 116, y + 57, 17, COLOURS.text);
      text(LAMP_SHORT[p.lamp], MARGIN + 272, y + 57, 15, LAMP_COLOURS[p.lamp], 700);
      if (!p.before) text(t.recap.isNew, MARGIN + 380, y + 57, 15, COLOURS.muted);
      text(p.gain > 0 ? `+${formatVf(p.gain)}` : formatVf(p.vf), width - MARGIN - 18, y + 34, 24, p.gain > 0 ? COLOURS.accent : COLOURS.text, 800, "right");
      if (p.gain > 0) text(`VF ${formatVf(p.vf)}`, width - MARGIN - 18, y + 57, 15, COLOURS.muted, 500, "right");
    });
  });
}
