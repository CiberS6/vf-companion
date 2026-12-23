import { useEffect, useState } from "react";
import { loadChartScores } from "../lib/api.ts";
import { isRealPb, LAMPS } from "../lib/recommend.ts";
import type { Player } from "../lib/player.ts";
import type { ApiScore } from "../lib/types.ts";

/** Já pedidos nesta visita. A chave leva a hora da leitura, para "Atualizar" os voltar a pedir. */
const seen = new Map<string, ApiScore[]>();
const pending = new Map<string, Promise<ApiScore[]>>();
/** Os que falharam só se pedem outra vez se o jogador carregar no botão. */
const failed = new Set<string>();
const keyOf = (userId: number, readAt: number, chartID: string) => `${userId}|${readAt}|${chartID}`;

export const seenScores = (userId: number, readAt: number, chartID: string) => seen.get(keyOf(userId, readAt, chartID)) ?? null;

/** Todas as tentativas num mapa. Nunca faz o mesmo pedido duas vezes. */
export function requestScores(userId: number, readAt: number, chartID: string): Promise<ApiScore[]> {
  const key = keyOf(userId, readAt, chartID);
  const known = seen.get(key);
  if (known) return Promise.resolve(known);
  const running = pending.get(key);
  if (running) return running;
  const request = loadChartScores(userId, chartID).then(
    (list) => { seen.set(key, list); failed.delete(key); return list; },
    (error: unknown) => { failed.add(key); throw error; },
  ).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

/** Lê as tentativas ao abrir um mapa, mas só se ainda falta um clear que elas ajudam a prever. */
export function useAttempts(player: Player | null, chartID: string): { scores: ApiScore[] | null; state: "off" | "busy" | "ready" | "failed" } {
  const pb = player?.summary.rated.find((r) => r.pb.chartID === chartID)?.pb.scoreData;
  const wanted = !!player?.model && !player.data.offline && !!pb && isRealPb(pb.score) && LAMPS.indexOf(pb.lamp) < LAMPS.indexOf("MAXXIVE CLEAR");
  const userId = player?.data.user.id ?? 0;
  const readAt = player?.data.fetchedAt ?? 0;
  const [, refresh] = useState(0);
  useEffect(() => {
    const key = keyOf(userId, readAt, chartID);
    if (!wanted || seen.has(key) || failed.has(key)) return;
    let open = true;
    const done = () => { if (open) refresh((n) => n + 1); };
    requestScores(userId, readAt, chartID).then(done, done);
    return () => { open = false; };
  }, [wanted, userId, readAt, chartID]);
  if (!wanted) return { scores: null, state: "off" };
  const scores = seenScores(userId, readAt, chartID);
  return { scores, state: scores ? "ready" : failed.has(keyOf(userId, readAt, chartID)) ? "failed" : "busy" };
}
