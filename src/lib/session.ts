import { SESSION_POOL, SESSION_SIZES, WARMUP_RANGE, WARMUP_SPREAD } from "../config.ts";
import { expectedLnError } from "./model.ts";
import type { ChartIndex } from "./model.ts";
import type { Player } from "./player.ts";
import type { Meter, Recommendation } from "./recommend.ts";
import type { Lamp } from "./types.ts";

/** "custom" são os mapas que o jogador juntou à mão. */
export const PHASES = ["warmup", "custom", "safe", "farm", "risk"] as const;
export const AUTO_PHASES = ["warmup", "safe", "farm", "risk"] as const;
export type Phase = (typeof PHASES)[number];
export type AutoPhase = (typeof AUTO_PHASES)[number];
type GoalPhase = Exclude<AutoPhase, "warmup">;

export interface SessionOptions {
  /** Quantos mapas em cada parte. */
  sizes: Record<AutoPhase, number>;
  /** Que mapas em cada parte. */
  kinds: Record<AutoPhase, ChartKind>;
}
/** Nunca jogados, já jogados, ou cerca de metade de cada. */
export const CHART_KINDS = ["mixed", "new", "played"] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
export const DEFAULT_OPTIONS: SessionOptions = {
  sizes: SESSION_SIZES,
  kinds: { warmup: "played", safe: "mixed", farm: "mixed", risk: "mixed" },
};

/** Guardado no browser: só IDs e objetivos, para a lista não mudar a meio da sessão. */
export interface SessionItem {
  chartID: string;
  phase: Phase;
  /** null no aquecimento e nos mapas juntados à mão sem objetivo. */
  target: { score: number; lamp: Lamp } | null;
  done: boolean;
  /** O objetivo que estava na lista antes de o jogador escolher o dele. */
  suggested?: { score: number; lamp: Lamp } | null;
}

/** Nomes que o jogador deu às partes. As que faltam usam o nome de origem. */
export type PhaseNames = Partial<Record<Phase, string>>;
export const PHASE_NAME_MAX = 24;
export function cleanNames(raw: unknown): PhaseNames {
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(PHASES.flatMap((p) => {
    const name = (raw as Record<string, unknown>)[p];
    return typeof name === "string" && name.trim() ? [[p, name.trim().slice(0, PHASE_NAME_MAX)]] : [];
  }));
}

type Random = () => number;
/** O jogador já com os mapas escondidos fora das recomendações. */
type Source = Pick<Player, "summary" | "samples" | "model" | "recommendations">;

const METERS: Record<GoalPhase, Meter[]> = { safe: [1, 2], farm: [3, 4], risk: [5] };

/**
 * Mapas possíveis em cada parte. Quem não tem objetivos fáceis começa pelos mais prováveis que tiver:
 * voltar a um mapa já jogado raramente passa dos 50% numa sessão.
 */
function poolOf(phase: GoalPhase, { recommendations }: Source, used: ReadonlySet<string>, kind: ChartKind, wanted: number): Recommendation[] {
  const free = recommendations.filter((r) => !used.has(r.chart.chartID) && (kind === "mixed" || (kind === "new") === (r.current === null)));
  const pool = free.filter((r) => METERS[phase].includes(r.meter));
  if (phase !== "safe" || pool.length >= wanted) return pool;
  return [...free].sort((a, b) => b.probability - a.probability).slice(0, wanted * SESSION_POOL);
}

function draw<T>(list: T[], count: number, random: Random): T[] {
  const pool = list.slice(0, count * SESSION_POOL);
  const out: T[] = [];
  while (out.length < count && pool.length) out.push(...pool.splice(Math.floor(random() * pool.length), 1));
  return out;
}

const toItem = (phase: Phase, r: Recommendation): SessionItem => ({
  chartID: r.chart.chartID, phase, done: false, target: { score: r.target.score, lamp: r.target.lamp },
});

/** Distância abaixo da experiência do mapa número `at` de um aquecimento com `count` mapas. */
const warmupStep = (at: number, count: number) =>
  WARMUP_RANGE.from + (WARMUP_RANGE.to - WARMUP_RANGE.from) * (count > 1 ? at / (count - 1) : 0.5);

/** Um mapa mais fácil do que o nível do jogador: já passado e que lhe corra bem, ou nunca jogado. */
function warmup(step: number, { summary, samples, model }: Source, index: ChartIndex, used: ReadonlySet<string>, kind: Exclude<ChartKind, "mixed">, random: Random): SessionItem | null {
  if (!model) return null;
  const goal = model.experience - step;
  const near = (d: number) => Math.abs(d - goal);
  let ids: string[];
  if (kind === "new") {
    const played = new Set(summary.rated.map((r) => r.pb.chartID));
    const fresh = index.charts
      .filter((c) => !played.has(c.chartID) && !used.has(c.chartID))
      .map((c) => ({ id: c.chartID, off: near(index.features.get(c.chartID)!.d) }));
    // Há muitos com a mesma dificuldade: sorteia entre todos os mais próximos, para variar.
    const best = Math.min(...fresh.map((c) => c.off));
    ids = best <= step ? fresh.filter((c) => c.off <= best + WARMUP_SPREAD).map((c) => c.id) : [];
  } else {
    const known = samples
      .filter((s) => index.features.has(s.pb.chartID) && !used.has(s.pb.chartID) && s.pb.scoreData.lamp !== "FAILED")
      .map((s) => ({ id: s.pb.chartID, off: near(s.d), good: s.y <= expectedLnError(model, s) }))
      // Só mapas mais fáceis do que o nível do jogador servem de aquecimento.
      .filter((s) => s.off <= step)
      .sort((a, b) => a.off - b.off);
    ids = (known.some((s) => s.good) ? known.filter((s) => s.good) : known).slice(0, SESSION_POOL).map((s) => s.id);
  }
  const id = ids[Math.floor(random() * ids.length)];
  return id === undefined ? null : { chartID: id, phase: "warmup", target: null, done: false };
}

/** Lista do aquecimento até aos objetivos arriscados. Os mapas de `keep` ficam, e não se repetem. */
export function buildSession(
  player: Source, index: ChartIndex, hidden: ReadonlySet<string>, options = DEFAULT_OPTIONS, keep: SessionItem[] = [], random: Random = Math.random,
): SessionItem[] {
  const used = new Set([...hidden, ...keep.map((i) => i.chartID)]);
  const items: SessionItem[] = [...keep];
  for (let at = 0; at < options.sizes.warmup; at++) {
    const step = warmupStep(at, options.sizes.warmup);
    const kind = options.kinds.warmup;
    const first = kind === "mixed" ? (at % 2 ? "new" : "played") : kind;
    const item = warmup(step, player, index, used, first, random)
      ?? (kind === "mixed" ? warmup(step, player, index, used, first === "new" ? "played" : "new", random) : null);
    if (item) { items.push(item); used.add(item.chartID); }
  }
  for (const phase of ["safe", "farm", "risk"] as const) {
    const wanted = options.sizes[phase];
    const kind = options.kinds[phase];
    const picked: Recommendation[] = [];
    const take = (from: ChartKind, count: number) => {
      for (const r of draw(poolOf(phase, player, used, from, count), count, random)) { picked.push(r); used.add(r.chart.chartID); }
    };
    if (kind === "mixed") { take("new", Math.floor(wanted / 2)); take("played", Math.floor(wanted / 2)); }
    // O que falta: tudo, se não for misto, ou o que não deu para dividir ao meio.
    take(kind, wanted - picked.length);
    items.push(...picked.sort((a, b) => b.probability - a.probability).map((r) => toItem(phase, r)));
  }
  return items;
}

/** Troca um mapa por outro da mesma parte. Devolve a mesma lista se não houver mais nenhum. */
export function swapItem(
  items: SessionItem[], chartID: string, player: Source, index: ChartIndex, hidden: ReadonlySet<string>, options = DEFAULT_OPTIONS, random: Random = Math.random,
): SessionItem[] {
  const at = items.findIndex((i) => i.chartID === chartID);
  const old = items[at];
  if (!old || old.phase === "custom") return items;
  const used = new Set([...hidden, ...items.map((i) => i.chartID)]);
  // Num misto, troca um novo por outro novo e um jogado por outro jogado; só muda se não houver.
  const chosen = options.kinds[old.phase];
  const same = player.summary.rated.some((r) => r.pb.chartID === chartID) ? "played" : "new";
  const kinds = chosen === "mixed" ? [same, same === "new" ? "played" : "new"] as const : [chosen];
  let next: SessionItem | null = null;
  for (const kind of kinds) {
    if (next) break;
    if (old.phase === "warmup") {
      const list = items.filter((i) => i.phase === "warmup");
      next = warmup(warmupStep(list.indexOf(old), list.length), player, index, used, kind, random);
    } else {
      const pick = draw(poolOf(old.phase, player, used, kind, 1), 1, random)[0];
      next = pick ? toItem(old.phase, pick) : null;
    }
  }
  return next ? items.map((i, k) => (k === at ? next : i)) : items;
}

/** Junta um mapa escolhido pelo jogador, com o objetivo recomendado se houver um. */
export function addItem(items: SessionItem[], chartID: string, { recommendations }: Source): SessionItem[] {
  if (items.some((i) => i.chartID === chartID)) return items;
  const rec = recommendations.find((r) => r.chart.chartID === chartID);
  return [...items, rec ? toItem("custom", rec) : { chartID, phase: "custom", target: null, done: false }];
}

export const isSession = (raw: unknown): raw is SessionItem[] => Array.isArray(raw) && raw.every((i: SessionItem) =>
  typeof i?.chartID === "string" && PHASES.includes(i.phase) && (i.target == null || (Number.isFinite(i.target.score) && typeof i.target.lamp === "string")));
