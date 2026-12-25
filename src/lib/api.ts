import { lastPlayOf } from "./lastPlay.ts";
import type { LastPlay } from "./lastPlay.ts";
import { summarizeVolforce } from "./volforce.ts";
import { FRESH_SESSIONS, GAME_ID, KAMAITACHI_API, KAMAITACHI_CDN, KAMAITACHI_SITE, PLAYER_CACHE_MS, PLAYER_CACHE_SIZE, SESSIONS_PER_LOAD } from "../config.ts";
import { sessionTries } from "./calibration.ts";
import type { SessionTry } from "./calibration.ts";
import { replaySessions } from "./plays.ts";
import { readTries, writeTries } from "./storage.ts";
import type { SavedRecap } from "./storage.ts";
import type { ApiResponse, ApiScore, ApiSessionEvent, ApiSnapshot, ApiUser, PbsBody, PlaySession } from "./types.ts";

export type ApiErrorKind =
  | "user-not-found" | "no-game" | "no-scores" | "rate-limited" | "offline" | "server";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, description: string) {
    super(description);
    this.name = "ApiError";
    this.status = status;
  }
}

/** Erro já traduzido para uma situação que a interface sabe explicar. */
export class PlayerError extends Error {
  readonly kind: ApiErrorKind;

  constructor(kind: ApiErrorKind) {
    super(kind);
    this.name = "PlayerError";
    this.kind = kind;
  }
}

async function get<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${KAMAITACHI_API}${path}`);
  } catch {
    // Sem rede, DNS ou CORS: o browser não diz qual.
    throw new ApiError(0, "Sem ligação");
  }
  const json = (await res.json().catch(() => null)) as ApiResponse<T> | null;
  if (!res.ok || !json?.success) {
    throw new ApiError(res.status, json?.description ?? `HTTP ${res.status}`);
  }
  return json.body;
}

export const fetchUser = (name: string) => get<ApiUser>(`/users/${encodeURIComponent(name)}`);

export const fetchPbs = (name: string) =>
  get<PbsBody>(`/users/${encodeURIComponent(name)}/games/${GAME_ID}/pbs/all`);

/**
 * Endereço direto da foto na CDN, ou null se o jogador não tiver foto própria.
 * Não usar `/users/:id/pfp` num <img>: esse redirecionamento leva
 * `Cross-Origin-Resource-Policy: same-origin` e o browser bloqueia-o noutros sites.
 */
export function profilePictureUrl(user: ApiUser): string | null {
  return user.customPfpLocation
    ? `${KAMAITACHI_CDN}/users/${user.id}/pfp-${user.customPfpLocation}`
    : null;
}

export const profileUrl = (user: ApiUser) =>
  `${KAMAITACHI_SITE}/u/${encodeURIComponent(user.username)}`;

export interface PlayerData {
  user: ApiUser;
  body: PbsBody;
  fetchedAt: number;
  /** Sem rede: são os últimos scores guardados, já fora do prazo da cache. */
  offline?: true;
}

const CACHE_PREFIX = "vf:player:";
/** Muda quando os campos guardados mudam, para não ler dados antigos. */
const CACHE_VERSION = "2:";
const cacheKey = (name: string) => CACHE_PREFIX + CACHE_VERSION + name.trim().toLowerCase();

/** Guarda só os campos usados: a resposta completa não cabe bem no armazenamento do browser. */
function slim({ pbs, charts, songs }: PbsBody): PbsBody {
  return {
    pbs: pbs.map(({ chartID, songID, timeAchieved, scoreData: { score, lamp, grade, judgements: j, optional: o }, calculatedData: { VF7 } }) =>
      ({ chartID, songID, timeAchieved, scoreData: { score, lamp, grade, judgements: j && { critical: j.critical, near: j.near, miss: j.miss }, optional: { exScore: o?.exScore, maxCombo: o?.maxCombo } }, calculatedData: { VF7 } })),
    charts: charts.map(({ chartID, legacyChartID, level, levelNum, difficulty, versions, data: { inGameID, sTier } }) =>
      ({ chartID, legacyChartID, level, levelNum, difficulty, versions, data: { inGameID, sTier } })),
    songs: songs.map(({ id, title, artist }) => ({ id, title, artist })),
  };
}

export function readCachedPlayer(name: string, now = Date.now(), maxAge = PLAYER_CACHE_MS): PlayerData | null {
  try {
    const raw = localStorage.getItem(cacheKey(name));
    const data = raw ? (JSON.parse(raw) as PlayerData) : null;
    return data && now - data.fetchedAt < maxAge ? data : null;
  } catch {
    return null;
  }
}

function writeCachedPlayer(name: string, data: PlayerData): void {
  try {
    // Só ficam os mais recentes, para não encher o armazenamento.
    const age = (key: string) => {
      try { return (JSON.parse(localStorage.getItem(key)!) as PlayerData).fetchedAt || 0; } catch { return 0; }
    };
    const others = Object.keys(localStorage)
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== cacheKey(name))
      .sort((a, b) => age(b) - age(a));
    for (const key of others.slice(PLAYER_CACHE_SIZE - 1)) localStorage.removeItem(key);
    localStorage.setItem(cacheKey(name), JSON.stringify(data));
  } catch {
    // Modo privado ou sem espaço: a página funciona na mesma, só sem cache.
  }
}

function toPlayerError(error: unknown, notFound: ApiErrorKind): PlayerError {
  const status = error instanceof ApiError ? error.status : -1;
  if (status === 0) return new PlayerError("offline");
  if (status === 429) return new PlayerError("rate-limited");
  return new PlayerError(status === 404 ? notFound : "server");
}

/** Dois pedidos, sem repetições automáticas. Usa a cache, a não ser que `force` seja true. */
export async function loadPlayer(name: string, force = false): Promise<PlayerData> {
  const cached = force ? null : readCachedPlayer(name);
  if (cached) return cached;
  const [user, body] = await Promise.allSettled([fetchUser(name), fetchPbs(name)]);
  // Sem rede na arcada, os últimos scores guardados são melhores do que nada.
  if ([user, body].some((r) => r.status === "rejected" && r.reason instanceof ApiError && r.reason.status === 0)) {
    const old = readCachedPlayer(name, Date.now(), Infinity);
    if (old) return { ...old, offline: true };
  }
  if (user.status === "rejected") throw toPlayerError(user.reason, "user-not-found");
  if (body.status === "rejected") throw toPlayerError(body.reason, "no-game");
  if (!body.value.pbs.length) throw new PlayerError("no-scores");
  const { id, username, customPfpLocation } = user.value;
  const data = { user: { id, username, customPfpLocation }, body: slim(body.value), fetchedAt: Date.now() };
  writeCachedPlayer(name, data);
  return data;
}

const readable = async <T>(request: Promise<T>): Promise<T> => {
  try { return await request; } catch (e) { throw toPlayerError(e, "no-game"); }
};

/** Um valor de VF por dia, desde que o Kamaitachi o guarda. Um só pedido. */
export const loadHistory = (userId: number) =>
  readable(get<ApiSnapshot[]>(`/users/${userId}/games/${GAME_ID}/history?duration=all`));

/** Lista de sessões, da mais recente para a mais antiga, sem as plays. */
export const loadSessionList = async (userId: number) =>
  (await readable(get<ApiSessionEvent[]>(`/users/${userId}/games/${GAME_ID}/sessions/calendar`)))
    .sort((a, b) => b.timeStarted - a.timeStarted);

/** Um pedido por sessão: chamar só com poucas de cada vez (SESSIONS_PER_LOAD). */
export const loadSessions = (ids: string[]) =>
  readable(Promise.all(ids.map((id) => get<PlaySession>(`/sessions/${encodeURIComponent(id)}`))));

/** O que já se sabe deste jogador, sem pedidos. */
export const cachedTries = (userId: number): SessionTry[] => readTries(userId)?.sessions.flatMap((s) => s.tries) ?? [];

/** A última play conhecida deste jogador, lida com as sessões. */
export const cachedLastPlay = (userId: number): LastPlay | null => readTries(userId)?.last ?? null;

/** A sessão mais recente deste jogador, lida com as outras. */
export function cachedRecap(userId: number): SavedRecap | null {
  const recap = readTries(userId)?.recap;
  return Number.isFinite(recap?.ended) && Array.isArray(recap?.session?.plays) ? recap! : null;
}

/**
 * O melhor score em cada mapa das últimas sessões, para acertar as previsões ao jogador.
 * Um pedido para a lista e um por cada sessão ainda não lida. Se um falhar, para e fica o que já havia.
 */
export async function loadTries({ user, body, fetchedAt, offline }: PlayerData): Promise<SessionTry[]> {
  const saved = readTries(user.id);
  // Os scores são os mesmos da última vez: não há sessões novas para ler.
  if (offline || (saved && saved.at >= fetchedAt)) return cachedTries(user.id);
  try {
    const recent = (await loadSessionList(user.id)).slice(0, FRESH_SESSIONS);
    // Uma sessão ainda aberta pode crescer: só serve a cópia que acabou à mesma hora.
    const kept = new Map(saved?.sessions.map((s) => [`${s.id}|${s.ended}`, s]));
    const sessions = recent.map((s) => kept.get(`${s.sessionID}|${s.timeEnded}`) ?? null);
    let last = saved?.last ?? null;
    let recap = saved?.recap ?? null;
    // Quem vem de uma versão anterior ainda não tem o resumo da sessão mais recente.
    if (!recap) sessions[0] = null;
    const missing = recent.filter((_, i) => !sessions[i]);
    for (let i = 0; i < missing.length; i += SESSIONS_PER_LOAD) {
      const group = missing.slice(i, i + SESSIONS_PER_LOAD);
      const loaded = await loadSessions(group.map((s) => s.sessionID));
      loaded.forEach((session, k) => {
        const { sessionID, timeEnded } = group[k]!;
        if (group[k] === recent[0]) {
          const { rated } = summarizeVolforce(body);
          last = lastPlayOf(session, rated);
          const [played] = replaySessions([session], rated);
          recap = played ? { ended: timeEnded, session: played } : null;
        }
        sessions[recent.indexOf(group[k]!)] = { id: sessionID, ended: timeEnded, tries: sessionTries(session) };
      });
    }
    const done = sessions.filter((s) => s !== null);
    writeTries(user.id, { at: fetchedAt, sessions: done, last, recap });
    return done.flatMap((s) => s.tries);
  } catch {
    return cachedTries(user.id);
  }
}

export const errorKind = (e: unknown): ApiErrorKind => (e instanceof PlayerError ? e.kind : "server");

/** Todas as tentativas do jogador num mapa. Um só pedido, feito quando ele o pede. */
export const loadChartScores = (userId: number, chartID: string) =>
  readable(get<ApiScore[]>(`/users/${userId}/games/${GAME_ID}/scores/${encodeURIComponent(chartID)}`));

/** Volforce de um amigo, sem os scores todos. */
export async function loadVolforce(userId: number): Promise<number> {
  const { gameStats } = await readable(get<{ gameStats: { ratings: { VF7?: number | null } } }>(`/users/${userId}/games/${GAME_ID}`));
  return Math.round((gameStats.ratings.VF7 ?? 0) * 1000) / 1000;
}

export async function loadFriend(name: string): Promise<{ id: number; name: string; total: number }> {
  let user: ApiUser;
  try { user = await fetchUser(name); } catch (e) { throw toPlayerError(e, "user-not-found"); }
  return { id: user.id, name: user.username, total: await loadVolforce(user.id) };
}
