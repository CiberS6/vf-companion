import { GAME_ID, IMPORT_AFTER_PLAY_MS, IMPORT_GAP_MS, IMPORT_POLL_MS, IMPORT_RETRIES, IMPORT_RETRY_MS, IMPORT_START_MS, IMPORT_TIMEOUT_MS, KAMAITACHI_API } from "../config.ts";
import { later } from "./timer.ts";

/** As ligações CG que o Kamaitachi conhece. */
export const CG_SERVICES = ["dev", "gan", "nag"] as const;
export type CgService = (typeof CG_SERVICES)[number];
export const CG_NAMES: Record<CgService, string> = { dev: "CG Dev", gan: "CG GAN", nag: "CG NAG" };

/** Importar sozinho, com o plugin ligado: depois de cada música, uma só vez quando o jogo fecha, ou nunca. */
export const IMPORT_WHENS = ["song", "close", "never"] as const;
export type ImportWhen = (typeof IMPORT_WHENS)[number];

/** Guardado só neste aparelho, um por jogador. A chave nunca vai para o plugin, para a cópia dos dados nem para outro site. */
export interface ImportSetup {
  key: string;
  userId: number;
  service: CgService;
  when: ImportWhen;
  /** Já houve uma importação feita à mão que correu bem: só depois disso se importa sozinho. */
  works: boolean;
}

/** null se não se perceber. As versões até à 0.12.3 tinham duas opções: depois de cada música e ao abrir o jogo. */
export function cleanImportSetup(raw: unknown): ImportSetup | null {
  const s = raw as (ImportSetup & { auto?: unknown; onStart?: unknown }) | null;
  if (!s || typeof s !== "object" || typeof s.key !== "string" || !s.key || !Number.isInteger(s.userId) || !CG_SERVICES.includes(s.service) || typeof s.works !== "boolean") return null;
  const when = IMPORT_WHENS.includes(s.when) ? s.when : typeof s.auto !== "boolean" ? null : s.auto ? "song" : s.onStart === false ? "never" : "close";
  return when && { key: s.key, userId: s.userId, service: s.service, when, works: s.works };
}

export type ImportFailure = "bad-key" | "no-permission" | "other-player" | "rate-limited" | "offline" | "busy" | "slow" | "server" | "failed";
export class ImportError extends Error {
  readonly kind: ImportFailure;
  /** O que o Kamaitachi respondeu, em inglês. */
  readonly detail: string;

  constructor(kind: ImportFailure, detail = "") {
    super(kind);
    this.name = "ImportError";
    this.kind = kind;
    this.detail = detail;
  }
}
/** Falhas que passam sozinhas. Com as outras, a importação automática para até o jogador a ver. */
export const isPassing = (kind: ImportFailure) => ["rate-limited", "offline", "busy", "slow", "server"].includes(kind);

const failureOf = (status: number): ImportFailure =>
  status === 401 ? "bad-key" : status === 403 ? "no-permission" : status === 409 ? "busy" : status === 429 ? "rate-limited" : status >= 500 ? "server" : "failed";

async function ask<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T | null; detail: string }> {
  let res: Response;
  try { res = await fetch(`${KAMAITACHI_API}${path}`, init); } catch { throw new ImportError("offline"); }
  const json = (await res.json().catch(() => null)) as { success: boolean; description?: string; body?: T } | null;
  return { status: res.ok && !json?.success ? 500 : res.status, body: json?.success ? json.body ?? null : null, detail: json?.description ?? `HTTP ${res.status}` };
}
const PLAY_CLOCK_MS = 600_000;
const auth = (key: string) => ({ Authorization: `Bearer ${key}` });

/** Confirma que a chave é deste jogador e deixa enviar scores. Não muda nada no Kamaitachi. */
export async function checkKey(key: string, userId: number): Promise<void> {
  // Um caráter estranho nem chegava a sair do browser, e parecia falta de rede.
  if (!/^[\x21-\x7e]+$/.test(key)) throw new ImportError("bad-key");
  const { status, body, detail } = await ask<{ whoami: number | null; permissions: string[] }>("/status", { headers: auth(key) });
  if (!body) throw new ImportError(failureOf(status), detail);
  if (body.whoami === null) throw new ImportError("bad-key");
  if (body.whoami !== userId) throw new ImportError("other-player");
  if (!body.permissions.includes("submit_score")) throw new ImportError("no-permission");
}

interface ImportStatus { importStatus: "ongoing" | "completed"; import?: { scoreIDs?: string[] } }
const sleep = (ms: number) => new Promise<void>((done) => { later(done, ms); });

/** Pede ao Kamaitachi que vá buscar os scores ao CG e espera pelo fim. Devolve quantos scores novos entraram. */
export async function importScores({ key, service }: Pick<ImportSetup, "key" | "service">, byHand: boolean, wait = sleep): Promise<number> {
  const started = await ask<{ importID: string }>("/import/from-api", {
    method: "POST",
    headers: { ...auth(key), "Content-Type": "application/json", "X-User-Intent": String(byHand) },
    body: JSON.stringify({ importType: `api/cg-${service}-${GAME_ID}` }),
  });
  if (!started.body?.importID) throw new ImportError(failureOf(started.status), started.detail);
  const path = `/imports/${encodeURIComponent(started.body.importID)}/poll-status`;
  for (let waited = IMPORT_POLL_MS; waited <= IMPORT_TIMEOUT_MS; waited += IMPORT_POLL_MS) {
    await wait(IMPORT_POLL_MS);
    const { status, body, detail } = await ask<ImportStatus>(path);
    if (body?.importStatus === "completed") return body.import?.scoreIDs?.length ?? 0;
    if (body || (status === 404 && waited <= IMPORT_START_MS)) continue;
    // Aqui um 401 ou 403 já não é da chave: é o CG a recusar.
    throw new ImportError(status === 401 || status === 403 ? "failed" : failureOf(status), detail);
  }
  throw new ImportError("slow");
}

/** Quando foi a play. A hora vem do PC do jogo: se não bater com a deste aparelho, conta a partir de agora. */
export const playTime = (played: number, now: number): number => (played <= now && now - played < PLAY_CLOCK_MS ? played : now);

/**
 * O que falta importar. Fica guardado no browser: é o mesmo em todos os separadores, e sobrevive a fechar ou a
 * recarregar a página.
 */
export interface ImportQueue {
  userId: number;
  /** Quando começou a última importação. */
  last: number;
  /** Última play do jogo já vista e abertura do jogo em que se viu, na hora do PC do jogo. */
  seen: number;
  started: number;
  /** Plays à espera de serem importadas. 0 = de antes de o jogo abrir desta vez. */
  plays: number[];
  /** Repetições já feitas, e a hora antes da qual não se faz a próxima. */
  tries: number;
  after: number;
  /** Quando entraram scores pela última vez, para os outros separadores os mostrarem. */
  got: number;
  /** Última importação que correu bem e quantos scores trouxe. */
  ok: number;
  count: number;
  /** A última falhou de uma forma que não passa sozinha. */
  failed: boolean;
}
export const emptyQueue = (userId: number): ImportQueue => ({ userId, last: 0, seen: 0, started: 0, plays: [], tries: 0, after: 0, got: 0, ok: 0, count: 0, failed: false });
export const isImportQueue = (raw: unknown): raw is ImportQueue => {
  const q = raw as ImportQueue | null;
  return !!q && typeof q === "object" && [q.userId, q.last, q.seen, q.started, q.tries, q.after, q.got, q.ok, q.count].every(Number.isFinite)
    && Array.isArray(q.plays) && q.plays.every(Number.isFinite) && typeof q.failed === "boolean";
};

/** Quando fazer a próxima importação automática, ou null se não houver nada para já. `closed`: o jogo está fechado. */
export function nextImportAt(q: ImportQueue, when: ImportWhen, closed: boolean): number | null {
  // Ao fechar o jogo basta uma importação, contada a partir da última música.
  const plays = when === "never" ? [] : when === "song" ? [Math.min(...q.plays)] : closed ? [Math.max(...q.plays)] : q.plays.filter((at) => at === 0);
  if (!q.plays.length || !plays.length) return null;
  return Math.max(plays[0]! + IMPORT_AFTER_PLAY_MS, q.last + IMPORT_GAP_MS, q.after);
}

/**
 * O que o jogo diz agora: a última play e quando abriu. `keep`: guardar as plays para importar. `known` é null na
 * primeira vez: não se sabe se as plays que já lá estavam foram importadas.
 */
export function notePlayed(known: ImportQueue | null, userId: number, { played, started }: { played: number; started: number }, keep: boolean, now: number): ImportQueue {
  if (!known) return { ...emptyQueue(userId), seen: played, started };
  // O jogo fechou e abriu outra vez: o que estava à espera já se pode importar.
  let q = started && started !== known.started ? { ...known, started, plays: known.plays.map(() => 0) } : known;
  if (played <= q.seen) return q;
  q = { ...q, seen: played };
  // Já houve uma importação depois de ela chegar à rede.
  if (!keep || played + IMPORT_AFTER_PLAY_MS <= q.last) return q;
  const at = started && played < started ? 0 : playTime(played, now);
  // A importação desta play apanha também o que se ia repetir.
  return { ...q, plays: [...q.plays, at], ...(q.tries > 0 && { tries: 0, after: at + IMPORT_AFTER_PLAY_MS }) };
}

/** Como acabou uma importação: com quantos scores novos, ou como falhou. */
export type ImportOutcome = number | "passing" | "fatal";
/** A fila depois de uma importação começada em `q.last`. */
export function afterImport(q: ImportQueue, outcome: ImportOutcome, byHand: boolean, now: number): ImportQueue {
  // As plays que ainda não tinham acabado quando se pediu ficam para a seguinte.
  const rest = q.plays.filter((at) => at + IMPORT_AFTER_PLAY_MS > q.last);
  const known = { ...q, failed: outcome === "fatal", ...(typeof outcome === "number" && { ok: now, count: outcome, got: outcome ? now : q.got }) };
  const again = q.tries < IMPORT_RETRIES && rest.length < q.plays.length && (outcome === "passing" || (outcome === 0 && !byHand));
  if (!again) return { ...known, plays: rest, tries: 0, after: 0 };
  return { ...known, tries: q.tries + 1, after: rest.length ? Math.max(...rest) + IMPORT_AFTER_PLAY_MS : now + IMPORT_RETRY_MS };
}
