import { GAME_ID, IMPORT_AFTER_PLAY_MS, IMPORT_GAP_MS, IMPORT_POLL_MS, IMPORT_START_MS, IMPORT_TIMEOUT_MS, KAMAITACHI_API } from "../config.ts";
import { later } from "./timer.ts";

/** As ligações CG que o Kamaitachi conhece. */
export const CG_SERVICES = ["dev", "gan", "nag"] as const;
export type CgService = (typeof CG_SERVICES)[number];
export const CG_NAMES: Record<CgService, string> = { dev: "CG Dev", gan: "CG GAN", nag: "CG NAG" };

/** Guardado só neste aparelho. A chave nunca vai para o plugin, para a cópia dos dados nem para outro site. */
export interface ImportSetup {
  key: string;
  userId: number;
  service: CgService;
  /** Importar sozinho depois de cada música, com o plugin ligado. */
  auto: boolean;
  /** Importar uma vez quando a app se liga ao jogo acabado de abrir. */
  onStart: boolean;
  /** Já houve uma importação feita à mão que correu bem: só depois disso se importa sozinho. */
  works: boolean;
}

export const isImportSetup = (raw: unknown): raw is ImportSetup => {
  const s = raw as ImportSetup | null;
  return !!s && typeof s === "object" && typeof s.key === "string" && s.key !== "" && Number.isInteger(s.userId) && CG_SERVICES.includes(s.service)
    && typeof s.auto === "boolean" && typeof s.onStart === "boolean" && typeof s.works === "boolean";
};

export type ImportFailure = "bad-key" | "no-permission" | "other-player" | "rate-limited" | "offline" | "busy" | "slow" | "failed";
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
export const isPassing = (kind: ImportFailure) => ["rate-limited", "offline", "busy", "slow"].includes(kind);

const failureOf = (status: number): ImportFailure =>
  status === 401 ? "bad-key" : status === 403 ? "no-permission" : status === 409 ? "busy" : status === 429 ? "rate-limited" : "failed";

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
    throw new ImportError(status === 409 ? "busy" : status === 429 ? "rate-limited" : "failed", detail);
  }
  throw new ImportError("slow");
}

/** Quando fazer a próxima importação automática, ou null se não houver plays à espera. `plays`: quando se soube de cada uma. */
export const nextImportAt = (plays: number[], lastImport: number): number | null =>
  (plays.length ? Math.max(Math.min(...plays) + IMPORT_AFTER_PLAY_MS, lastImport + IMPORT_GAP_MS) : null);
/** Quando foi a play. A hora vem do PC do jogo: se não bater com a deste aparelho, conta a partir de agora. */
export const playTime = (played: number, now: number): number => (played <= now && now - played < PLAY_CLOCK_MS ? played : now);
/** As plays que uma importação feita agora ainda não apanha. */
export const stillWaiting = (plays: number[], now: number): number[] => plays.filter((at) => at + IMPORT_AFTER_PLAY_MS > now);
