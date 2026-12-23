import { SAVED_SESSIONS_MAX } from "../config.ts";
import { cleanNames, isSession } from "./session.ts";
import type { PhaseNames, SessionItem } from "./session.ts";

/** Sessão guardada com um nome. `items` null = apagada; guarda-se para os outros aparelhos também a apagarem. */
export interface SavedSession { id: string; name: string; at: number; items: SessionItem[] | null; names?: PhaseNames }
export type KeptSession = SavedSession & { items: SessionItem[] };

export function cleanSaved(raw: unknown): SavedSession[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((s): s is SavedSession => typeof s?.id === "string" && typeof s.name === "string" && Number.isFinite(s.at) && (s.items === null || isSession(s.items)))
    .map((s) => (s.names ? { ...s, names: cleanNames(s.names) } : s));
}

/** Junta duas coleções: em cada sessão fica a mudança mais recente. Devolve `a` se `b` não trouxer nada de novo. */
export function mergeSaved(a: SavedSession[], b: SavedSession[]): SavedSession[] {
  const byId = new Map(a.map((s) => [s.id, s]));
  let changed = false;
  for (const s of b) {
    if (s.at <= (byId.get(s.id)?.at ?? -1)) continue;
    byId.set(s.id, s);
    changed = true;
  }
  return changed ? [...byId.values()] : a;
}

/** As que existem, da mais recente para a mais antiga. */
export const keptSessions = (all: SavedSession[]): KeptSession[] =>
  all.filter((s): s is KeptSession => s.items !== null).sort((a, b) => b.at - a.at);

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const findByName = (all: SavedSession[], name: string) => keptSessions(all).find((s) => sameName(s.name, name));

/** Guarda a lista. Com um nome que já existe, substitui essa. Devolve null se já não houver lugar. */
export function saveSession(all: SavedSession[], name: string, items: SessionItem[], now: number, names: PhaseNames = {}): SavedSession[] | null {
  const old = findByName(all, name);
  if (!old && keptSessions(all).length >= SAVED_SESSIONS_MAX) return null;
  // O que já foi feito é do dia de hoje e não da lista.
  const clean = items.map((i) => ({ ...i, done: false }));
  // Sem crypto.randomUUID, que não existe quando o telemóvel abre a app por http.
  const id = old?.id ?? `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return mergeSaved(all, [{ id, name: name.trim(), at: Math.max(now, (old?.at ?? 0) + 1), items: clean, ...(Object.keys(names).length && { names }) }]);
}

/** Muda o conteúdo de uma sessão guardada: null apaga-a, e a lista antiga repõe-na. */
export const putSession = (all: SavedSession[], id: string, items: SessionItem[] | null, now: number): SavedSession[] =>
  all.map((s) => (s.id === id ? { ...s, items, at: Math.max(now, s.at + 1) } : s));
