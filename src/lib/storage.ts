import type { LastPlay } from "./lastPlay.ts";
import type { PlayedSession } from "./plays.ts";
import { HISTORY_DAYS, VISIT_PLAYERS } from "../config.ts";
import { cleanBlocks, cleanNames, DEFAULT_BLOCKS, isSession } from "./session.ts";
import type { Block, PhaseNames, SessionItem } from "./session.ts";
import { cleanGoals, mergeGoals } from "./goals.ts";
import type { Goals } from "./goals.ts";
import { cleanMet, mergeMet } from "./met.ts";
import type { Met } from "./met.ts";
import { addVisit } from "./visits.ts";
import type { Snapshot, Visits } from "./visits.ts";
import { cleanSaved, mergeSaved } from "./savedSessions.ts";
import type { SavedSession } from "./savedSessions.ts";
import { cleanChoice } from "./random.ts";
import type { RandomChoice } from "./random.ts";
import { cleanImportSetup, isImportQueue } from "./importer.ts";
import type { ImportQueue, ImportSetup } from "./importer.ts";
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
function remove(key: string): void {
  try { localStorage.removeItem(PREFIX + key); } catch { /* modo privado */ }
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
export const isPoint = (p: unknown): p is HistoryPoint =>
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
  const next = addToHistory(readHistory(userId), point);
  writeHistory(userId, next);
  return next;
}
export const readHistory = (userId: number): HistoryPoint[] => { const raw = read(`history:${userId}`); return Array.isArray(raw) ? raw.filter(isPoint) : []; };
export const writeHistory = (userId: number, points: HistoryPoint[]) => write(`history:${userId}`, points);

/** Jogadores com alguma coisa guardada neste aparelho. */
export function storedUsers(): number[] {
  try {
    const ids = Object.keys(localStorage).flatMap((key) => /^vf:(?:goals|goals-met|saved-sessions|session|history):(\d+)$/.exec(key)?.[1] ?? []);
    return [...new Set(ids)].map(Number);
  } catch { return []; }
}

export function readSession(userId: number): SessionItem[] | null {
  const raw = read(`session:${userId}`);
  return isSession(raw) ? raw : null;
}
/** Quando o jogador mudou a lista pela última vez, para saber qual aparelho tem a mais recente. 0 = nunca. */
export const readSessionAt = (userId: number): number => { const at = read(`session-at:${userId}`); return Number.isFinite(at) ? at as number : 0; };
export const writeSessionAt = (userId: number, at: number) => write(`session-at:${userId}`, at);
/**
 * Chaves do Kamaitachi para importar scores, uma por jogador. São secretas: não entram na cópia dos dados nem seguem
 * para o plugin. Até à 0.12.3 havia uma só, que passa para aqui na primeira leitura.
 */
export function readImportSetup(userId: number): ImportSetup | null {
  const old = cleanImportSetup(read("import"));
  if (old) {
    if (!record("imports")[old.userId]) writeImportSetup(old.userId, old);
    if (record("imports")[old.userId]) for (const key of ["import", "import-start", "import-queue"]) remove(key);
  }
  const setup = cleanImportSetup(record("imports")[userId]);
  return setup?.userId === userId ? setup : null;
}
export function writeImportSetup(userId: number, setup: ImportSetup | null): void {
  const { [userId]: _, ...others } = record("imports");
  write("imports", setup ? { ...others, [userId]: setup } : others);
}
/** O que falta importar deste jogador. Partilhado por todos os separadores. */
export const readImportQueue = (userId: number): ImportQueue | null => { const raw = read(`import-queue:${userId}`); return isImportQueue(raw) && raw.userId === userId ? raw : null; };
export const writeImportQueue = (queue: ImportQueue) => write(`import-queue:${queue.userId}`, queue);
/** Apaga as chaves e as filas de importação deste browser. */
export function forgetImports(): void {
  try { for (const key of Object.keys(localStorage)) if (key.startsWith(`${PREFIX}import`)) localStorage.removeItem(key); } catch { /* modo privado */ }
}
/** Avisa quando outro separador muda uma chave, as opções ou a fila. Devolve a função que deixa de avisar. */
export function onImportChange(run: () => void): () => void {
  const heard = (e: StorageEvent) => { if (e.key === null || e.key.startsWith(`${PREFIX}import`)) run(); };
  addEventListener("storage", heard);
  return () => removeEventListener("storage", heard);
}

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

/** Objetivos já cumpridos, por jogador. Junta ao que já lá está, como os objetivos. */
export const readMet = (userId: number): Met[] => cleanMet(read(`goals-met:${userId}`));
export const writeMet = (userId: number, met: Met[]) => write(`goals-met:${userId}`, mergeMet(readMet(userId), met));

const isSnapshot = (s: unknown): s is Snapshot =>
  !!s && Number.isFinite((s as Snapshot).at) && Number.isFinite((s as Snapshot).total) && !!(s as Snapshot).pbs && typeof (s as Snapshot).pbs === "object";
/** Guarda os scores de agora e devolve os da visita anterior, ou null se for a primeira. */
export function recordVisit(userId: number, now: Snapshot): Snapshot | null {
  const raw = read("visits");
  const all = (Array.isArray(raw) ? raw : []).filter((v): v is Visits & { userId: number } =>
    Number.isFinite(v?.userId) && isSnapshot(v.last) && (v.base === null || isSnapshot(v.base)));
  const next = addVisit(all.find((v) => v.userId === userId) ?? null, now);
  write("visits", [{ userId, base: next.base, last: next.last }, ...all.filter((v) => v.userId !== userId)].slice(0, VISIT_PLAYERS));
  return next.base;
}

/** As partes que o jogador está a preparar: são do aparelho. */
export const readSessionBlocks = (): Block[] => cleanBlocks(read("session-options")) ?? [...DEFAULT_BLOCKS];
export const writeSessionBlocks = (blocks: readonly Block[]) => write("session-options", blocks);
/** As partes com que se fez a lista de agora. */
export const readBuiltBlocks = (userId: number): Block[] | undefined => cleanBlocks(read(`session-blocks:${userId}`)) ?? undefined;
export const writeBuiltBlocks = (userId: number, blocks: readonly Block[]) => write(`session-blocks:${userId}`, blocks);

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
export const isFriend = (f: unknown): f is Friend =>
  !!f && ["id", "total", "at"].every((k) => Number.isFinite((f as Record<string, unknown>)[k])) && typeof (f as Friend).name === "string";
export const readGroup = (): Friend[] => { const raw = read("group"); return Array.isArray(raw) ? raw.filter(isFriend) : []; };
export const writeGroup = (group: Friend[]) => write("group", group);

/** Mapas jogados nas últimas sessões de um jogador, para não voltar a pedir as sessões. */
export interface SavedTries {
  /** De quando são os scores com que isto foi lido. */
  at: number;
  sessions: { id: string; ended: number; tries: SessionTry[] }[];
  last?: LastPlay | null;
  recap?: SavedRecap | null;
}
/** A sessão mais recente, já com o VF que cada play deu, e quando acabou. */
export interface SavedRecap { ended: number; session: PlayedSession }
export function readTries(userId: number): SavedTries | null {
  const raw = read(`tries:2:${userId}`) as SavedTries | null;
  const ok = Number.isFinite(raw?.at) && Array.isArray(raw?.sessions) && raw.sessions.every((s) =>
    Array.isArray(s?.tries) && s.tries.every((x) => typeof x?.chartID === "string" && Number.isFinite(x.score) && typeof x.lamp === "string" && Array.isArray(x.plays) && (x.before === undefined || (Number.isFinite(x.before) && typeof x.beforeLamp === "string"))));
  return ok ? raw : null;
}
export const writeTries = (userId: number, tries: SavedTries) => write(`tries:2:${userId}`, tries);

/** O resumo de sessão que o jogador já fechou. */
export const readRecapSeen = (userId: number): string => String(read(`recap-seen:${userId}`) ?? "");
export const writeRecapSeen = (userId: number, seen: string) => write(`recap-seen:${userId}`, seen);
/** Mapas novos que o jogador já deu como vistos. */
export const readChartsSeen = (): string[] => strings(read("charts-seen"));
export const writeChartsSeen = (ids: string[]) => write("charts-seen", ids);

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
export const readStrengthShown = (): boolean => read("skill-strength") === true;
export const writeStrengthShown = (on: boolean) => write("skill-strength", on);

export const readPartsShown = (): boolean => read("chart-parts-shown") !== false;
export const writePartsShown = (on: boolean) => write("chart-parts-shown", on);
