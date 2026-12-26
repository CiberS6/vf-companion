import { GROUP_MAX } from "../config.ts";
import { cleanGoals } from "./goals.ts";
import { cleanMet } from "./met.ts";
import { cleanNotes, mergeNotes } from "./notes.ts";
import { cleanSaved, keptSessions } from "./savedSessions.ts";
import { cleanBlocks, cleanNames, isSession } from "./session.ts";
import {
  addToHistory, isFriend, isPoint, readBuiltBlocks, readGoals, readGroup, readHistory, readMet, readNotes, readSaved, readSession, readSessionAt, readSessionNames,
  storedUsers, writeBuiltBlocks, writeGoals, writeGroup, writeHistory, writeMet, writeNotes, writeSaved, writeSession, writeSessionAt, writeSessionNames,
} from "./storage.ts";
import type { Friend, HistoryPoint } from "./storage.ts";
import type { Goals } from "./goals.ts";
import type { Met } from "./met.ts";
import type { Notes } from "./notes.ts";
import type { SavedSession } from "./savedSessions.ts";
import type { Block, PhaseNames, SessionItem } from "./session.ts";

/** Nome desta versão da app no ficheiro. Lê-se o de qualquer uma delas. */
export const BACKUP_APP: string = import.meta.env.VITE_APP_NAME.toLowerCase().replaceAll(" ", "-");
const ANY_APP = /^vf-[a-z]+$/;

/** O que o jogador fez na app. Os scores não entram, porque voltam a ler-se, nem a chave do plugin, que é só deste aparelho. */
interface UserBackup {
  goals: Goals; met: Met[]; saved: SavedSession[]; history: HistoryPoint[];
  session: { items: SessionItem[]; at: number; names: PhaseNames; blocks?: Block[] } | null;
}
export interface Backup { app: string; format: 1; at: number; notes: Notes; group: Friend[]; users: Record<string, UserBackup> }

export function makeBackup(at: number): Backup {
  const users = Object.fromEntries(storedUsers().map((id): [string, UserBackup] => {
    const items = readSession(id);
    const blocks = readBuiltBlocks(id);
    return [String(id), { goals: readGoals(id), met: readMet(id), saved: readSaved(id), history: readHistory(id),
      session: items && { items, at: readSessionAt(id), names: readSessionNames(id), ...(blocks && { blocks }) } }];
  }));
  return { app: BACKUP_APP, format: 1, at, notes: readNotes(), group: readGroup(), users };
}

const list = (raw: unknown): unknown[] => (Array.isArray(raw) ? raw : []);
/** null se não for um ficheiro desta app. O que vier estragado lá dentro fica de fora. */
export function parseBackup(text: string): Backup | null {
  let raw: Backup | null;
  try { raw = JSON.parse(text) as Backup | null; } catch { return null; }
  if (typeof raw?.app !== "string" || !ANY_APP.test(raw.app) || raw.format !== 1 || !Number.isFinite(raw.at) || !raw.users || typeof raw.users !== "object") return null;
  const users = Object.fromEntries(Object.entries(raw.users).filter(([id, u]) => Number(id) > 0 && !!u && typeof u === "object").map(([id, u]): [string, UserBackup] => {
    const s = u.session;
    const blocks = cleanBlocks(s?.blocks);
    return [id, { goals: cleanGoals(u.goals), met: cleanMet(u.met), saved: cleanSaved(u.saved), history: list(u.history).filter(isPoint),
      session: s && isSession(s.items) && Number.isFinite(s.at) ? { items: s.items, at: s.at, names: cleanNames(s.names), ...(blocks && { blocks }) } : null }];
  }));
  return { app: raw.app, format: 1, at: raw.at, notes: cleanNotes(raw.notes), group: list(raw.group).filter(isFriend), users };
}

export interface BackupCount { favourites: number; hidden: number; parts: number; goals: number; met: number; sessions: number }
export function countBackup({ notes, users }: Backup): BackupCount {
  const marks = Object.values(notes.marks);
  const sum = (of: (u: UserBackup) => number) => Object.values(users).reduce((n, u) => n + of(u), 0);
  return {
    favourites: marks.filter((m) => m.list === "favourites").length, hidden: marks.filter((m) => m.list === "hidden").length,
    parts: Object.values(notes.parts).filter((p) => p.parts.length).length,
    goals: sum((u) => Object.values(u.goals).filter((c) => c.target).length), met: sum((u) => u.met.length), sessions: sum((u) => keptSessions(u.saved).length),
  };
}

/** Junta o ficheiro ao que já cá está: em cada coisa ganha a mudança mais recente, e nada do aparelho se perde. */
export function restoreBackup(b: Backup): void {
  writeNotes(mergeNotes(readNotes(), b.notes));
  const group = readGroup();
  writeGroup([...group, ...b.group.filter((f) => !group.some((g) => g.id === f.id))].slice(0, GROUP_MAX));
  for (const [key, u] of Object.entries(b.users)) {
    const id = Number(key);
    writeGoals(id, u.goals);
    writeMet(id, u.met);
    writeSaved(id, u.saved);
    // Nos dias que os dois têm, fica o valor deste aparelho.
    writeHistory(id, [...u.history, ...readHistory(id)].reduce<HistoryPoint[]>(addToHistory, []));
    if (u.session && (!readSession(id) || u.session.at > readSessionAt(id))) {
      writeSession(id, u.session.items);
      writeSessionAt(id, u.session.at);
      writeSessionNames(id, u.session.names);
      if (u.session.blocks) writeBuiltBlocks(id, u.session.blocks);
    }
  }
}
