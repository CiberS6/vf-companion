import { MILESTONE_MAX, MILESTONE_STEP } from "../config.ts";
import type { Recommendation } from "./recommend.ts";
import { B50_SIZE, nextClassAt, volforceClass } from "./volforce.ts";
import type { VolforceSummary } from "./volforce.ts";

export interface Milestone {
  /** O grau, ou null numa meta intermédia, que não é um grau do jogo. */
  label: string | null;
  total: number;
}

const milli = (vf: number) => Math.round(vf * 1000);

/** A próxima meta intermédia, se vier antes do próximo grau, o próximo grau e, se for outro, o início da próxima classe. */
export function nextMilestones(total: number): Milestone[] {
  const out: Milestone[] = [];
  const now = volforceClass(total);
  const step = (Math.floor(milli(total) / milli(MILESTONE_STEP)) + 1) * MILESTONE_STEP;
  if (step <= MILESTONE_MAX && step < (nextClassAt(total)?.next ?? Infinity)) out.push({ label: null, total: step });
  for (let at = nextClassAt(total); at; at = nextClassAt(at.next)) {
    const { name, tier } = volforceClass(at.next);
    if (!out.some((m) => m.label) || name !== now.name) out.push({ label: `${name} ${tier}`, total: at.next });
    if (name !== now.name) break;
  }
  return out;
}

export interface PlanStep {
  rec: Recommendation;
  /** Quanto o total sobe neste passo, já contando com os anteriores. */
  gain: number;
  totalAfter: number;
}

export interface Plan {
  steps: PlanStep[];
  reached: boolean;
  total: number;
}

/** Total do B50 e VF do último lugar, em milésimos. */
function state(vfs: Map<string, number>) {
  const top = [...vfs].sort((a, b) => b[1] - a[1]).slice(0, B50_SIZE);
  return {
    total: top.reduce((s, [, vf]) => s + vf, 0),
    floor: top.length < B50_SIZE ? 0 : top[B50_SIZE - 1]![1],
    ids: new Set(top.map(([id]) => id)),
  };
}

/**
 * Lista curta de objetivos que, juntos, chegam ao total pedido. Escolhe sempre o de maior
 * ganho × hipótese e recalcula o B50 a cada passo, porque cada mapa novo sobe o último lugar.
 */
export function planMilestone(summary: VolforceSummary, pool: Recommendation[], target: number): Plan {
  const start = new Map(summary.rated.map((r) => [r.pb.chartID, milli(r.vf)]));
  const goal = milli(target);
  const vfs = new Map(start);
  const left = new Set(pool);
  let chosen: Recommendation[] = [];
  let now = state(vfs);
  while (now.total < goal) {
    let best: Recommendation | null = null;
    let bestValue = 0;
    for (const rec of left) {
      const id = rec.chart.chartID;
      const gain = milli(rec.target.vf) - (now.ids.has(id) ? vfs.get(id)! : now.floor);
      if (gain <= 0) { left.delete(rec); continue; }
      if (gain * rec.probability > bestValue) { best = rec; bestValue = gain * rec.probability; }
    }
    if (!best) break;
    left.delete(best);
    chosen.push(best);
    vfs.set(best.chart.chartID, milli(best.target.vf));
    now = state(vfs);
  }
  const reached = now.total >= goal;

  if (reached) {
    // Tira os passos que afinal não fazem falta, a começar pelos mais difíceis.
    for (const rec of [...chosen].sort((a, b) => a.probability - b.probability)) {
      const id = rec.chart.chartID;
      const vf = vfs.get(id)!;
      const before = start.get(id);
      if (before === undefined) vfs.delete(id);
      else vfs.set(id, before);
      if (state(vfs).total >= goal) chosen = chosen.filter((c) => c !== rec);
      else vfs.set(id, vf);
    }
  }

  // Do mais fácil para o mais difícil, que é a ordem em que apetece jogá-los.
  const replay = new Map(start);
  let total = state(replay).total;
  const steps = chosen.sort((a, b) => b.probability - a.probability).map((rec): PlanStep => {
    replay.set(rec.chart.chartID, milli(rec.target.vf));
    const after = state(replay).total;
    const step = { rec, gain: (after - total) / 1000, totalAfter: after / 1000 };
    total = after;
    return step;
  });
  return { steps, reached, total: total / 1000 };
}
