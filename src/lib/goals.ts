import type { Met } from "./met.ts";
import type { SessionItem } from "./session.ts";
import type { ChartEntry, Lamp } from "./types.ts";

export interface Target { score: number; lamp: Lamp }
/** Objetivo escolhido pelo jogador num mapa. `target` null = voltou ao sugerido; guarda-se para os outros aparelhos saberem. */
export interface Choice {
  target: Target | null;
  at: number;
  /** O recorde que havia quando se escolheu; null = nunca jogado. Falta até a app o ver. */
  from?: Target | null;
}
/** Por chartID. */
export type Goals = Readonly<Record<string, Choice>>;
export interface SharedGoals { userId: number; readAt: number; goals: Goals; /** Objetivos já cumpridos; faltam numa versão antiga. */ met?: Met[] }

/** Escolha feita na janela do jogo, que só conhece a música e "MXM 20". */
export interface GameEdit { gameID: number; label: string; target: Target | null; at: number }

export function cleanGoals(raw: unknown): Goals {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Record<string, Choice | null>).filter(([, c]) =>
    !!c && Number.isFinite(c.at) && (c.target === null || (Number.isFinite(c.target?.score) && typeof c.target?.lamp === "string"))
    && (c.from == null || (Number.isFinite(c.from.score) && typeof c.from.lamp === "string")))) as Goals;
}

/** Fica, em cada mapa, com a escolha mais recente. Devolve `a` se `b` não trouxer nada de novo. */
export function mergeGoals(a: Goals, b: Goals): Goals {
  const newer = Object.entries(b).filter(([id, c]) => c.at > (a[id]?.at ?? -1));
  return newer.length ? { ...a, ...Object.fromEntries(newer) } : a;
}

/**
 * Junta aos objetivos do jogo as escolhas feitas na janela dele. São sempre posteriores ao que lá estava, mesmo
 * que o relógio do outro aparelho esteja adiantado.
 */
export function withEdits(remote: SharedGoals, edits: GameEdit[], charts: readonly ChartEntry[]): SharedGoals {
  const goals = { ...remote.goals };
  for (const { gameID, label, target, at } of edits) {
    const chart = charts.find((c) => c.gameID === gameID && `${c.difficulty} ${c.levelNum}` === label);
    if (chart) goals[chart.chartID] = { target, at: Math.max(at, (goals[chart.chartID]?.at ?? 0) + 1) };
  }
  return { ...remote, goals };
}

/** Junta os objetivos deste aparelho aos do jogo, e diz se é preciso enviá-los. */
export function reconcile(mine: SharedGoals, remote: SharedGoals | null): { goals: Goals; push: boolean } {
  if (!remote) return { goals: mine.goals, push: Object.keys(mine.goals).length > 0 };
  if (remote.userId !== mine.userId) return { goals: mine.goals, push: true };
  const goals = mergeGoals(mine.goals, remote.goals);
  // Scores mais recentes também contam: mudam o ganho, a dificuldade e o que já está feito.
  return { goals, push: mergeGoals(remote.goals, mine.goals) !== remote.goals || mine.readAt > remote.readAt };
}

const same = (a: Target | null, b: Target | null) => a?.score === b?.score && a?.lamp === b?.lamp;

/**
 * Põe na sessão os objetivos escolhidos. Um já cumprido não substitui o da lista, e voltar ao sugerido
 * repõe o que lá estava. Devolve a mesma lista se nada mudar.
 */
export function applyGoals(items: SessionItem[], goals: Goals, met: (chartID: string, target: Target) => boolean): SessionItem[] {
  let changed = false;
  const next = items.map((item) => {
    const choice = goals[item.chartID];
    if (!choice) return item;
    if (choice.target === null) {
      if (item.suggested === undefined) return item;
      changed = true;
      const { suggested, ...rest } = item;
      return { ...rest, target: suggested };
    }
    if (same(choice.target, item.target) || met(item.chartID, choice.target)) return item;
    changed = true;
    return { ...item, target: choice.target, suggested: item.suggested === undefined ? item.target : item.suggested };
  });
  return changed ? next : items;
}
