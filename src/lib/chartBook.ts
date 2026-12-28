import { formatScore, formatVf, LAMP_SHORT } from "./format.ts";
import { evaluateGoal, nextGoal } from "./goal.ts";
import type { GoalResult } from "./goal.ts";
import type { Goals, SharedGoals, Target } from "./goals.ts";
import { metBy, notePlay } from "./lastPlay.ts";
import type { ChartIndex } from "./model.ts";
import type { Player } from "./player.ts";
import { difficultyOf } from "./recommend.ts";
import type { ChartEntry, Difficulty } from "./types.ts";

/** Número da dificuldade nos ficheiros do jogo. As seis especiais ocupam todas o lugar 4. */
export const slotOf = (difficulty: Difficulty): number =>
  ({ NOV: 1, ADV: 2, EXH: 3, MXM: 5, ULT: 6 } as Partial<Record<Difficulty, number>>)[difficulty] ?? 4;

/** Um mapa nunca jogado tão abaixo do nível do jogador aparece sem objetivo, para não encher a janela. */
const LEVELS_BELOW = 3;

export interface BookChart {
  chart: ChartEntry;
  slot: number;
  record: string;
  goal: string;
  /** "5.8", ou "5.8+" quando só se sabe o mínimo. */
  difficulty: string;
  meter: number;
  gain: string;
  /** O objetivo é o que o jogador escolheu. */
  mine: boolean;
}

const usualLevel = (player: Player): number => {
  const levels = player.summary.b50.map((r) => r.chart.levelNum).sort((a, b) => a - b);
  return levels[Math.floor(levels.length / 2)] ?? 0;
};

/** O que mostrar de cada mapa quando o jogador para nele: recorde e o objetivo escolhido ou, sem ele, o sugerido. */
export function describeChart(chart: ChartEntry, player: Player, index: ChartIndex, chosen?: Target | null): BookChart {
  const pb = player.summary.rated.find((r) => r.pb.chartID === chart.chartID)?.pb.scoreData;
  const base = { chart, slot: slotOf(chart.difficulty), record: pb ? `${formatScore(pb.score)} ${LAMP_SHORT[pb.lamp]}` : "" };
  const none = { ...base, goal: "", difficulty: "", meter: 0, gain: "", mine: false };
  const evaluate = (g: Target) => evaluateGoal(chart, g.score, g.lamp, player.summary, index, player.model, player.samples);
  const own = chosen ? evaluate(chosen) : null;
  if (own && !own.alreadyDone) return { ...base, ...describeGoal(own), mine: true };
  if (!pb && chart.levelNum < usualLevel(player) - LEVELS_BELOW) return none;
  const target = nextGoal(pb, player.recommendations.find((r) => r.chart.chartID === chart.chartID)?.target);
  const goal = evaluate(target);
  return goal.alreadyDone ? none : { ...base, ...describeGoal(goal), mine: false };
}

function describeGoal(goal: GoalResult) {
  return {
    goal: `${formatScore(goal.score)} ${LAMP_SHORT[goal.lamp]}`,
    difficulty: goal.probability !== null ? difficultyOf(goal.probability).toFixed(1) : goal.minDifficulty !== null ? `${goal.minDifficulty.toFixed(1)}+` : "",
    meter: goal.meter ?? 0,
    gain: goal.gain > 0 ? `+${formatVf(goal.gain)}` : "",
  };
}

const cell = (text: string) => text.replace(/[\t\r\n]+/g, " ");
/** A linha da última play, ou null se não houver ou se o mapa já saiu do jogo. */
export function encodeLast({ last }: Player, index: ChartIndex, goals: Goals): string | null {
  const chart = last && index.charts.find((c) => c.chartID === last.chartID);
  if (!chart) return null;
  const { note, points } = notePlay(last);
  return ["L", String(last.at), chart.title, `${chart.difficulty} ${chart.levelNum}`, `${formatScore(last.score)} ${LAMP_SHORT[last.lamp]}`,
    last.gain > 0 ? `+${formatVf(last.gain)}` : "", note, formatScore(points), metBy(last, goals[last.chartID]) ? "1" : "0"].map(cell).join("\t");
}

/** `floor`: VF do 50.º lugar, para o jogo calcular o ganho de um objetivo escolhido lá. */
export function encodeBook(name: string, rows: BookChart[], floor?: number, last?: string | null): string {
  const songs = new Map<number, BookChart[]>();
  for (const row of rows) songs.set(row.chart.gameID, [...(songs.get(row.chart.gameID) ?? []), row]);
  const lines = [...songs].flatMap(([id, list]) => [
    ["T", String(id), list[0]!.chart.title],
    ...list.sort((a, b) => a.slot - b.slot).map((r) =>
      ["C", String(id), String(r.slot), String(r.meter), `${r.chart.difficulty} ${r.chart.levelNum}`, r.record, r.goal, r.difficulty, r.gain]),
  ]);
  return [cell(name), ...(floor === undefined ? [] : [`F\t${formatVf(floor)}`]), ...(last ? [last] : []), ...lines.map((l) => l.map(cell).join("\t"))].join("\n");
}

/** Objetivos escolhidos: a primeira linha é para as apps, e as seguintes são as que o jogo mostra. */
export function encodeGoals(shared: SharedGoals, player: Player, index: ChartIndex): string {
  const rows = index.charts.flatMap((chart) => {
    const target = shared.goals[chart.chartID]?.target;
    const row = target ? describeChart(chart, player, index, target) : null;
    return row?.mine ? [row] : [];
  });
  return encodeBook(JSON.stringify(shared), rows);
}

/** Nome do resumo: muda com os scores, com as sessões lidas, com a lista de mapas e com a última play. O 4 é o formato. */
export const bookName = (player: Player, index: ChartIndex): string =>
  [player.data.user.id, player.data.fetchedAt, player.model?.recent?.size ?? 0, index.charts.length, 4, player.last?.scoreID ?? ""].join("|");

/**
 * A última play do resumo que está no jogo, se outro aparelho já a leu e este ainda não. null se não há nada novo.
 * `seen`: as que este aparelho já teve ou já foi buscar, para dois aparelhos não ficarem a responder um ao outro.
 */
export function newerPlay(book: string, player: Player, seen: ReadonlySet<string>): string | null {
  const [user, readAt, , , , scoreID] = book.split("|");
  if (!scoreID || Number(user) !== player.data.user.id || Number(readAt) <= player.data.fetchedAt) return null;
  return scoreID === player.last?.scoreID || seen.has(scoreID) ? null : scoreID;
}
