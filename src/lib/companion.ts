import { cleanGoals } from "./goals.ts";
import { cleanMet } from "./met.ts";
import type { GameEdit, SharedGoals } from "./goals.ts";
import { cleanNotes, decodePlays } from "./notes.ts";
import type { Notes, Play } from "./notes.ts";
import { LAMP_SHORT } from "./format.ts";
import type { Lamp } from "./types.ts";
import { COMPANION_SESSION_MAX } from "../config.ts";
import { cleanSaved, mergeSaved } from "./savedSessions.ts";
import type { SavedSession } from "./savedSessions.ts";
import { cleanBlocks, cleanNames, isSession } from "./session.ts";
import type { Block, PhaseNames, SessionItem } from "./session.ts";

/**
 * Ligação ao plugin do jogo (pasta plugin/). O plugin guarda um texto: na primeira linha o estado da app,
 * em JSON, e nas seguintes o que a janela do jogo mostra, já na língua do jogador.
 */
export interface Shared {
  userId: number;
  /** Última mudança feita pelo jogador; 0 numa lista criada sozinha. */
  at: number;
  /** De quando são os scores com que a lista foi mostrada. */
  readAt: number;
  items: SessionItem[];
  /** Formato das linhas da janela. Falta nas listas antigas, que não tinham o número da música. */
  format?: number;
  /** Sessões guardadas com nome. Falta nas versões antigas da app. */
  saved?: SavedSession[];
  names?: PhaseNames;
  /** As partes com que se fez a lista, para os outros aparelhos fazerem outra igual. */
  blocks?: Block[];
  /** Última play vista pelo jogo que já contou para a lista. */
  playsAt?: number;
}
export const VIEW_FORMAT = 3;
export type ViewRow =
  | { kind: "summary" | "phase"; text: string }
  | { kind: "chart"; done: boolean; meter: number; text: string; goal: string; difficulty: string; gain: string; gameID: number };

const cell = (text: string) => text.replace(/[\t\r\n]+/g, " ");

export function encodeShared(shared: Shared, view: ViewRow[]): string {
  const lines = view.map((r) => (r.kind === "chart"
    ? ["I", r.done ? "1" : "0", String(r.meter), r.text, r.goal, r.difficulty, r.gain, String(r.gameID)]
    : [r.kind === "summary" ? "S" : "P", r.text]).map(cell).join("\t"));
  // O jogo marca sozinho os mapas jogados depois disto.
  if (shared.playsAt !== undefined) lines.push(`A\t${shared.playsAt}`);
  const body = [JSON.stringify(shared), ...lines].join("\n");
  // Se não couber no plugin, a sessão de hoje segue sozinha e as guardadas ficam só neste aparelho.
  return shared.saved && new TextEncoder().encode(body).length > COMPANION_SESSION_MAX ? encodeShared({ ...shared, saved: undefined }, view) : body;
}

/** Devolve null se não houver sessão ou se não se perceber. */
export function decodeShared(body: string): Shared | null {
  try {
    const raw = JSON.parse(body.split("\n", 1)[0]!) as Shared | null;
    return raw && [raw.userId, raw.at, raw.readAt].every(Number.isFinite) && isSession(raw.items) ? { ...raw, ...(raw.saved && { saved: cleanSaved(raw.saved) }), ...(raw.names && { names: cleanNames(raw.names) }), ...(raw.blocks && { blocks: cleanBlocks(raw.blocks) ?? undefined }), ...("playsAt" in raw && { playsAt: Number(raw.playsAt) || 0 }) } : null;
  } catch { return null; }
}

/**
 * O que fazer com a lista do plugin. Ganha a última mudança do jogador. Se nenhum lado mudou depois do outro,
 * fica a que já lá está: um aparelho novo, que criou a lista sozinho, não pode apagar a da sessão.
 */
export function decide(mine: Shared, remote: Shared): "apply" | "push" | "same" {
  if (remote.at > mine.at) return "apply";
  if (mine.at > remote.at) return "push";
  if (JSON.stringify(mine.items) !== JSON.stringify(remote.items)) return "apply";
  const theirs = remote.saved ?? [];
  if (mergeSaved(theirs, mine.saved ?? []) !== theirs) return "push";
  // A mesma lista: só se envia outra vez para mostrar scores mais recentes, ou linhas num formato mais novo.
  if ((mine.format ?? 1) > (remote.format ?? 1)) return "push";
  if (mine.playsAt !== undefined && remote.playsAt === undefined) return "push";
  return mine.readAt > remote.readAt ? "push" : "same";
}

/** O plugin só existe neste PC ou na rede de casa: no site publicado nem se procura. */
export const mayHaveCompanion = (host: string) => import.meta.env.MODE !== "online" && (host === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host));

export type PairResult = "ok" | "wrong" | "wait" | "offline";
type Token = { get(): string; set(token: string): void };
const BASE = "/companion";

/**
 * O servidor desta página deixou de responder: é a app do plugin com o jogo fechado. Em desenvolvimento há sempre
 * resposta, mesmo sem plugin.
 */
export async function companionGone(): Promise<boolean> {
  try { await fetch(`${BASE}/info`, { cache: "no-store" }); return false; } catch { return true; }
}

export async function findCompanion(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/info`);
    return res.ok && ((await res.json()) as { name?: string }).name === "vfcompanion";
  } catch { return false; }
}

export async function pairCompanion(code: string, token: Token): Promise<PairResult> {
  try {
    const res = await fetch(`${BASE}/pair`, { method: "POST", body: code.replace(/\D/g, "") });
    if (res.ok) { token.set(await res.text()); return "ok"; }
    return res.status === 403 ? "wrong" : res.status === 429 ? "wait" : "offline";
  } catch { return "offline"; }
}

export type Pull = { state: "same" | "denied" | "offline" } | { state: "changed"; rev: number; shared: Shared | null };
export async function pullSession(rev: number, token: Token): Promise<Pull> {
  try {
    const res = await fetch(`${BASE}/session?rev=${rev}`, { headers: { "X-Companion-Token": token.get() } });
    if (res.status === 204) return { state: "same" };
    if (res.status === 401) return { state: "denied" };
    if (!res.ok) return { state: "offline" };
    const text = await res.text();
    const cut = text.indexOf("\n");
    return { state: "changed", rev: Number(text.slice(0, cut)), shared: decodeShared(text.slice(cut + 1)) };
  } catch { return { state: "offline" }; }
}

/** Devolve o número novo, ou null se outro aparelho mudou a lista primeiro ou se o plugin não respondeu. */
export async function pushSession(rev: number, body: string, token: Token): Promise<number | null> {
  try {
    const res = await fetch(`${BASE}/session?rev=${rev}`, { method: "PUT", headers: { "X-Companion-Token": token.get() }, body });
    return res.ok ? Number(await res.text()) : null;
  } catch { return null; }
}

/** Versão nova do plugin, tal como ele a conta (update.cpp). */
export interface GameUpdate { state: "idle" | "checking" | "current" | "available" | "working" | "done" | "failed"; latest: string }
/** null se o plugin não responder, se o código ainda não foi escrito ou se for uma versão sem atualizações. */
export async function pullUpdate(token: Token): Promise<GameUpdate | null> {
  try {
    const res = await fetch(`${BASE}/update`, { headers: { "X-Companion-Token": token.get() } });
    return res.ok ? ((await res.json()) as GameUpdate) : null;
  } catch { return null; }
}
/** Pede ao plugin para instalar a versão nova. */
export async function installUpdate(token: Token): Promise<boolean> {
  try {
    return (await fetch(`${BASE}/update`, { method: "PUT", headers: { "X-Companion-Token": token.get() }, body: "install" })).ok;
  } catch { return false; }
}

/** Como vai a escolha de um mapa no jogo, pela ordem dos números do plugin (pick.h). */
export const PICK_STATES = ["idle", "moving", "done", "missing", "stuck", "stopped", "notReady"] as const;
export type PickState = (typeof PICK_STATES)[number];
export interface Now {
  /** Número da música no jogo; 0 se ainda não se sabe. */
  gameID: number;
  /** Dificuldade, como em `slotOf`; 0 se não se sabe. */
  slot: number;
  /** Nome do resumo dos mapas que o plugin tem. */
  book: string;
  pick: { state: PickState; gameID: number };
  /** Número da versão dos objetivos escolhidos; 0 num plugin antigo. */
  goals: number;
  /** O mesmo para os favoritos, escondidos e partes marcadas. */
  notes: number;
  /** Hora da última play que o jogo viu; 0 se nenhuma, null num plugin antigo. */
  played: number | null;
  /** Hora a que o jogo abriu; null num plugin antigo. */
  started: number | null;
}
/** Música em que o jogo está. "same" se nada mudou desde `rev`. */
export async function pullNow(rev: string, token: Token): Promise<{ rev: string; now: Now } | "same" | "offline"> {
  try {
    const res = await fetch(`${BASE}/now?rev=${rev}`, { headers: { "X-Companion-Token": token.get() } });
    if (res.status === 204) return "same";
    if (!res.ok) return "offline";
    const [next = "", id, slot, book = "", state, target, goals, notes, played, started] = (await res.text()).split("\n");
    return { rev: next, now: { gameID: Number(id) || 0, slot: Number(slot) || 0, book, pick: { state: PICK_STATES[Number(state)] ?? "idle", gameID: Number(target) || 0 }, goals: Number(goals) || 0, notes: Number(notes) || 0, played: played === undefined ? null : Number(played) || 0, started: Number(started) || null } };
  } catch { return "offline"; }
}
export async function pushBook(body: string, token: Token): Promise<boolean> {
  try {
    return (await fetch(`${BASE}/charts`, { method: "PUT", headers: { "X-Companion-Token": token.get() }, body })).ok;
  } catch { return false; }
}
/** O que se passa com a importação, para a janela do jogo. Deixa de aparecer ao fim de `seconds`; um texto vazio apaga-o. */
export async function pushStatus(text: string, seconds: number, token: Token): Promise<void> {
  try { await fetch(`${BASE}/status`, { method: "PUT", headers: { "X-Companion-Token": token.get() }, body: `${Math.round(seconds)}\n${cell(text)}` }); } catch { /* o jogo fechou */ }
}
/** Um objetivo cumprido, para o jogo avisar na escolha de músicas. Com o mesmo `id`, só avisa uma vez. */
export async function pushNotice(id: string, [title, label, result, gain]: [string, string, string, string], token: Token): Promise<void> {
  try { await fetch(`${BASE}/notice`, { method: "PUT", headers: { "X-Companion-Token": token.get() }, body: [id, title, label, result, gain].map(cell).join("\n") }); } catch { /* o jogo fechou */ }
}
/** Objetivos escolhidos que o jogo tem. null se não respondeu. */
export async function pullGoals(token: Token): Promise<{ rev: number; shared: SharedGoals | null; edits: GameEdit[] } | null> {
  try {
    const res = await fetch(`${BASE}/goals`, { headers: { "X-Companion-Token": token.get() } });
    if (!res.ok) return null;
    const [rev, first, ...rest] = (await res.text()).split("\n");
    return { rev: Number(rev), shared: decodeGoals(first ?? ""), edits: decodeEdits(rest) };
  } catch { return null; }
}
/** Escolhas feitas na janela do jogo, uma por linha. */
export function decodeEdits(lines: string[]): GameEdit[] {
  return lines.flatMap((line) => {
    const [kind, id, label, score, short, at] = line.split("\t");
    const lamp = (Object.keys(LAMP_SHORT) as Lamp[]).find((l) => LAMP_SHORT[l] === short);
    if (kind !== "E" || !label || !lamp || !Number.isFinite(Number(score)) || !Number(at)) return [];
    return [{ gameID: Number(id), label, target: Number(score) > 0 ? { score: Number(score), lamp } : null, at: Number(at) }];
  });
}
export function decodeGoals(line: string): SharedGoals | null {
  try {
    const raw = JSON.parse(line) as SharedGoals | null;
    return raw && Number.isFinite(raw.userId) && Number.isFinite(raw.readAt) ? { userId: raw.userId, readAt: raw.readAt, goals: cleanGoals(raw.goals), ...(raw.met && { met: cleanMet(raw.met) }) } : null;
  } catch { return null; }
}
/** Devolve o número novo, ou null se outro aparelho chegou primeiro ou se não respondeu. */
export async function pushGoals(rev: number, body: string, token: Token, edits = false): Promise<number | null> {
  try {
    const res = await fetch(`${BASE}/goals?rev=${rev}${edits ? "&edits" : ""}`, { method: "PUT", headers: { "X-Companion-Token": token.get() }, body });
    return res.ok ? Number(await res.text()) : null;
  } catch { return null; }
}

/** Anotações que o jogo tem. null se não respondeu. */
export async function pullNotes(token: Token): Promise<{ rev: number; notes: Notes } | null> {
  try {
    const res = await fetch(`${BASE}/notes`, { headers: { "X-Companion-Token": token.get() } });
    if (!res.ok) return null;
    const [rev, first = ""] = (await res.text()).split("\n", 2);
    let raw: unknown = null;
    try { raw = JSON.parse(first); } catch { /* ainda não há nenhuma */ }
    return { rev: Number(rev), notes: cleanNotes(raw) };
  } catch { return null; }
}
export async function pushNotes(rev: number, body: string, token: Token): Promise<number | null> {
  try {
    const res = await fetch(`${BASE}/notes?rev=${rev}`, { method: "PUT", headers: { "X-Companion-Token": token.get() }, body });
    return res.ok ? Number(await res.text()) : null;
  } catch { return null; }
}
export async function pullPlays(token: Token): Promise<Play[] | null> {
  try {
    const res = await fetch(`${BASE}/plays`, { headers: { "X-Companion-Token": token.get() } });
    return res.ok ? decodePlays(await res.text()) : null;
  } catch { return null; }
}

/** Avisa o resto da página de que este aparelho acabou de ser aceite. */
export const PAIRED_EVENT = "companion-paired";

/** Pede ao jogo que vá para uma música; 0 para parar. */
export async function pickSong(gameID: number, token: Token): Promise<boolean> {
  try {
    return (await fetch(`${BASE}/pick`, { method: "PUT", headers: { "X-Companion-Token": token.get() }, body: String(gameID) })).ok;
  } catch { return false; }
}

/** Último estado do jogo, para os botões de qualquer lista. null sem ligação. */
let latest: Now | null = null;
const listeners = new Set<() => void>();
export const gameNow = {
  get: () => latest,
  set(now: Now | null) { latest = now; for (const tell of listeners) tell(); },
  subscribe(tell: () => void) { listeners.add(tell); return () => { listeners.delete(tell); }; },
};
