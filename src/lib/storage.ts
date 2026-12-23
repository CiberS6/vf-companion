import { HISTORY_DAYS, SESSION_SIZE_MAX } from "../config.ts";
import { AUTO_PHASES, CHART_KINDS, cleanNames, DEFAULT_OPTIONS, isSession } from "./session.ts";
import type { AutoPhase, ChartKind, PhaseNames, SessionItem, SessionOptions } from "./session.ts";
import { cleanGoals, mergeGoals } from "./goals.ts";
import type { Goals } from "./goals.ts";
import { cleanSaved, mergeSaved } from "./savedSessions.ts";
import type { SavedSession } from "./savedSessions.ts";
import { cleanChoice } from "./random.ts";
import type { RandomChoice } from "./random.ts";
import { cleanNotes, isPart, marksOf } from "./notes.ts";
import type { Notes, PartNote } from "./notes.ts";
import type { Part } from "./chartParts.ts";
import type { SessionTry } from "./calibration.ts";
import type { ApiSnapshot } from "./types.ts";

/** O que fica guardado neste browser. Em modo privado a página funciona na mesma, só não se lembra. */
const PREFIX = "vf:";

function read(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(PREFIX + key) ?? "null"); } catch { return null; }
}
function write(key: string, value: unknown): void {
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* sem espaço ou modo privado */ }
}
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x) => typeof x === "string") : []);

/** Favoritos e mapas escondidos. São do aparelho, não de um jogador. */
export interface Marks {
  favourites: ReadonlySet<string>;
  hidden: ReadonlySet<string>;
}
export function readMarks(): Marks {
  const raw = read("marks") as { favourites?: unknown; hidden?: unknown } | null;
  return { favourites: new Set(strings(raw?.favourites)), hidden: new Set(strings(raw?.hidden)) };
}
const keepMarks = (m: Marks) => write("marks", { favourites: [...m.favourites], hidden: [...m.hidden] });
const listOf = (m: Marks, id: string): keyof Marks | null => (m.favourites.has(id) ? "favourites" : m.hidden.has(id) ? "hidden" : null);
const record = (key: string) => {
  const raw = read(key);
  return (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
};
/** Muda sempre que há anotações novas neste aparelho, para se saber quando as enviar ao jogo. */
let notesVersion = 0;
export const readNotesVersion = () => notesVersion;
/** Guarda também quando mudou cada mapa, para os outros aparelhos saberem o que é mais recente. */
export function writeMarks(m: Marks): void {
  const old = readMarks();
  const changed = [...new Set([old, m].flatMap((x) => [...x.favourites, ...x.hidden]))].filter((id) => listOf(old, id) !== listOf(m, id));
  if (!changed.length) return;
  const times = record("marks-at");
  write("marks-at", { ...times, ...Object.fromEntries(changed.map((id) => [id, Math.max(Date.now(), (Number(times[id]) || 0) + 1)])) });
  keepMarks(m);
  notesVersion++;
}

/** Favoritos, escondidos e partes marcadas, com a hora de cada um. Os de antes de haver horas contam como muito antigos. */
export function readNotes(): Notes {
  const marks = readMarks(), times = record("marks-at"), parts = allParts(), info = record("chart-parts-info");
  return cleanNotes({
    marks: Object.fromEntries([...new Set([...marks.favourites, ...marks.hidden, ...Object.keys(times)])].map((id) => [id, { list: listOf(marks, id), at: Number(times[id]) || 1 }])),
    parts: Object.fromEntries([...new Set([...Object.keys(parts), ...Object.keys(info)])].map((id) => [id, { at: 1, ...(info[id] as object | undefined), parts: readParts(id) }])),
  });
}
export function writeNotes(notes: Notes): void {
  keepMarks(marksOf(notes));
  write("marks-at", Object.fromEntries(Object.entries(notes.marks).map(([id, m]) => [id, m.at])));
  write("chart-parts", Object.fromEntries(Object.entries(notes.parts).flatMap(([id, p]) => (p.parts.length ? [[id, p.parts]] : []))));
  write("chart-parts-info", Object.fromEntries(Object.entries(notes.parts).map(([id, { parts: _, ...info }]) => [id, info])));
}

/** Marca ou desmarca. Um mapa não pode ser favorito e estar escondido ao mesmo tempo. */
export function toggleMark(marks: Marks, list: keyof Marks, chartID: string): Marks {
  const other = list === "favourites" ? "hidden" : "favourites";
  const next = new Set(marks[list]);
  const rest = new Set(marks[other]);
  if (!next.delete(chartID)) { next.add(chartID); rest.delete(chartID); }
  return { [list]: next, [other]: rest } as unknown as Marks;
}

export interface HistoryPoint {
  at: number;
  total: number;
}
const isPoint = (p: unknown): p is HistoryPoint =>
  !!p && Number.isFinite((p as HistoryPoint).at) && Number.isFinite((p as HistoryPoint).total);
const day = (at: number) => new Date(at).toDateString();

/** Um ponto por dia: o último valor visto nesse dia. */
export function addToHistory(history: HistoryPoint[], point: HistoryPoint): HistoryPoint[] {
  return [...history.filter((p) => day(p.at) !== day(point.at)), point].sort((a, b) => a.at - b.at).slice(-HISTORY_DAYS);
}
/**
 * Histórico do Kamaitachi, com o valor atual no fim. Cada valor é tirado à meia-noite UTC e mostra
 * como acabou o dia anterior, por isso recua 2 horas para calhar no dia certo.
 */
export function fromSnapshots(snapshots: ApiSnapshot[], now: HistoryPoint): HistoryPoint[] {
  const past = snapshots.flatMap(({ timestamp, ratings }) =>
    ratings.VF7 != null && timestamp < now.at ? [{ at: timestamp - 2 * 3_600_000, total: ratings.VF7 }] : []);
  return addToHistory(past.sort((a, b) => a.at - b.at).filter((p, i, all) => !all[i + 1] || day(p.at) !== day(all[i + 1]!.at)), now);
}
export function recordVolforce(userId: number, point: HistoryPoint): HistoryPoint[] {
  const raw = read(`history:${userId}`);
  const next = addToHistory(Array.isArray(raw) ? raw.filter(isPoint) : [], point);
  write(`history:${userId}`, next);
  return next;
}

export function readSession(userId: number): SessionItem[] | null {
  const raw = read(`session:${userId}`);
  return isSession(raw) ? raw : null;
}
/** Quando o jogador mudou a lista pela última vez, para saber qual aparelho tem a mais recente. 0 = nunca. */
export const readSessionAt = (userId: number): number => { const at = read(`session-at:${userId}`); return Number.isFinite(at) ? at as number : 0; };
export const writeSessionAt = (userId: number, at: number) => write(`session-at:${userId}`, at);
/** Chave que o plugin do jogo dá a este aparelho em troca do código. */
export const companionToken = {
  get: () => { const token = read("companion"); return typeof token === "string" ? token : ""; },
  set: (token: string) => write("companion", token),
};
export const writeSession = (userId: number, items: SessionItem[]) => write(`session:${userId}`, items);

/** Nomes das partes da sessão e a última play do jogo que já contou para ela. */
export const readSessionNames = (userId: number): PhaseNames => cleanNames(read(`session-names:${userId}`));
export const writeSessionNames = (userId: number, names: PhaseNames) => write(`session-names:${userId}`, names);
export const readPlaysAt = (userId: number): number | undefined => { const at = read(`session-plays-at:${userId}`); return Number.isFinite(at) ? at as number : undefined; };
export const writePlaysAt = (userId: number, at: number) => write(`session-plays-at:${userId}`, at);

/** Sessões guardadas com nome, por jogador. Junta ao que já lá está, por causa dos outros separadores do browser. */
export const readSaved = (userId: number): SavedSession[] => cleanSaved(read(`saved-sessions:${userId}`));
export const writeSaved = (userId: number, saved: SavedSession[]) => write(`saved-sessions:${userId}`, mergeSaved(readSaved(userId), saved));

/** Objetivo escolhido em cada mapa, por jogador. */
export const readGoals = (userId: number): Goals => cleanGoals(read(`goals:${userId}`));
/** Junta ao que já lá está, porque outro separador do browser pode ter guardado entretanto. */
export const writeGoals = (userId: number, goals: Goals) => write(`goals:${userId}`, mergeGoals(readGoals(userId), goals));

/** Quantos mapas em cada parte e que mapas: é do aparelho. Um valor estragado volta ao de origem. */
export function readSessionOptions(): SessionOptions {
  const raw = read("session-options") as { sizes?: Record<string, unknown>; kinds?: Record<string, unknown> } | null;
  const size = (phase: AutoPhase) => {
    const n = raw?.sizes?.[phase];
    return Number.isInteger(n) && (n as number) >= 0 && (n as number) <= SESSION_SIZE_MAX ? n as number : DEFAULT_OPTIONS.sizes[phase];
  };
  return {
    sizes: Object.fromEntries(AUTO_PHASES.map((p) => [p, size(p)])) as Record<AutoPhase, number>,
    kinds: Object.fromEntries(AUTO_PHASES.map((p) => {
      const kind = raw?.kinds?.[p] as ChartKind;
      return [p, CHART_KINDS.includes(kind) ? kind : DEFAULT_OPTIONS.kinds[p]];
    })) as Record<AutoPhase, ChartKind>,
  };
}
export const writeSessionOptions = (options: SessionOptions) => write("session-options", options);

export const readRandom = (): RandomChoice => cleanChoice(read("random"));
export const writeRandom = (choice: RandomChoice) => write("random", choice);

export const readRival = () => { const name = read("rival"); return typeof name === "string" ? name : ""; };
export const writeRival = (name: string) => write("rival", name);

export interface Friend {
  id: number;
  name: string;
  total: number;
  /** Quando foi lido. */
  at: number;
}
const isFriend = (f: unknown): f is Friend =>
  !!f && ["id", "total", "at"].every((k) => Number.isFinite((f as Record<string, unknown>)[k])) && typeof (f as Friend).name === "string";
export const readGroup = (): Friend[] => { const raw = read("group"); return Array.isArray(raw) ? raw.filter(isFriend) : []; };
export const writeGroup = (group: Friend[]) => write("group", group);

/** Mapas jogados nas últimas sessões de um jogador, para não voltar a pedir as sessões. */
export interface SavedTries {
  /** De quando são os scores com que isto foi lido. */
  at: number;
  sessions: { id: string; ended: number; tries: SessionTry[] }[];
}
export function readTries(userId: number): SavedTries | null {
  const raw = read(`tries:2:${userId}`) as SavedTries | null;
  const ok = Number.isFinite(raw?.at) && Array.isArray(raw?.sessions) && raw.sessions.every((s) =>
    Array.isArray(s?.tries) && s.tries.every((x) => typeof x?.chartID === "string" && Number.isFinite(x.score) && typeof x.lamp === "string" && Array.isArray(x.plays) && (x.before === undefined || (Number.isFinite(x.before) && typeof x.beforeLamp === "string"))));
  return ok ? raw : null;
}
export const writeTries = (userId: number, tries: SavedTries) => write(`tries:2:${userId}`, tries);

/** Partes marcadas pelo jogador em cada chart. São do aparelho, como os favoritos. */
const allParts = () => record("chart-parts");
export function readParts(chartID: string): Part[] {
  const raw = allParts()[chartID];
  return Array.isArray(raw) ? raw.filter(isPart) : [];
}
/** `info`: a altura da imagem e os tempos, para o jogo mostrar as partes. */
export function writeParts(chartID: string, parts: Part[], info: Pick<PartNote, "height" | "times"> = {}): void {
  const all = record("chart-parts-info");
  const before = Number((all[chartID] as { at?: unknown } | undefined)?.at) || 0;
  write("chart-parts-info", { ...all, [chartID]: { ...info, at: Math.max(Date.now(), before + 1) } });
  notesVersion++;
  const { [chartID]: _, ...rest } = allParts();
  write("chart-parts", parts.length ? { ...rest, [chartID]: parts } : rest);
}
export const readPartsShown = (): boolean => read("chart-parts-shown") !== false;
export const writePartsShown = (on: boolean) => write("chart-parts-shown", on);
