import { FINE_TARGETS, MIN_FIT_SCORE, MIN_PROBABILITY_NEW, PLAIN_RANGE, PLAIN_REACH, SESSION_BLOCKS_MAX, SESSION_POOL, SESSION_SAMPLE, SESSION_SIZE_MAX, SESSION_SIZES, WARMUP_NEAR, WARMUP_SPREAD } from "../config.ts";
import { expectedLnError, featuresOf, lnError, median } from "./model.ts";
import type { ChartFeatures, ChartIndex } from "./model.ts";
import type { Player } from "./player.ts";
import { LAMPS, meterOf, recommend, recommendUc } from "./recommend.ts";
import type { Meter, Recommendation, UcRecommendation } from "./recommend.ts";
import type { ChartEntry, Lamp } from "./types.ts";
import type { RatedPb } from "./volforce.ts";

/** As partes que têm nome próprio na app. "custom" são os mapas que o jogador juntou à mão; as que ele cria têm outros IDs. */
export const PHASES = ["warmup", "custom", "safe", "farm", "risk"] as const;
export type NamedPhase = (typeof PHASES)[number];
export type Phase = string;
export const isNamed = (phase: Phase): phase is NamedPhase => (PHASES as readonly string[]).includes(phase);
const isPhase = (raw: unknown): raw is Phase => typeof raw === "string" && /^[a-z][a-z0-9]{0,19}$/.test(raw);

/** Nunca jogados, já jogados, ou cerca de metade de cada. */
export const CHART_KINDS = ["mixed", "new", "played"] as const;
export type ChartKind = (typeof CHART_KINDS)[number];
export const EFFORTS = ["easy", "medium", "hard", "any"] as const;
export type Effort = (typeof EFFORTS)[number];
/** "score", "clear" e "uc" melhoram só isso, em mapas já jogados. "none" é jogar sem objetivo. */
export const BLOCK_GOALS = ["any", "score", "clear", "uc", "none"] as const;
export type BlockGoal = (typeof BLOCK_GOALS)[number];

/** Uma parte da sessão e que mapas entram nela. */
export interface Block {
  id: Phase;
  name?: string;
  size: number;
  kind: ChartKind;
  effort: Effort;
  goal: BlockGoal;
  /** Níveis do primeiro e do último, inclusive; null = sem limite. */
  from: number | null;
  to: number | null;
}
const block = (id: NamedPhase & keyof typeof SESSION_SIZES, kind: ChartKind, effort: Effort, goal: BlockGoal): Block =>
  ({ id, size: SESSION_SIZES[id], kind, effort, goal, from: null, to: null });
export const DEFAULT_BLOCKS: readonly Block[] = [
  block("warmup", "played", "easy", "none"), block("safe", "mixed", "easy", "any"), block("farm", "mixed", "medium", "any"), block("risk", "mixed", "hard", "any"),
];
export const newBlock = (id: Phase): Block => ({ id, size: 3, kind: "mixed", effort: "any", goal: "any", from: null, to: null });

/** Só faz sentido escolher novos ou já jogados quando o objetivo serve para os dois. */
export const usesKind = ({ goal }: Block) => goal === "any" || goal === "none";
/** Sem objetivo e com níveis escolhidos, são os níveis que dizem a dificuldade. */
export const usesEffort = ({ goal, from, to }: Block) => goal !== "none" || (from === null && to === null);
/** Se escolhe os mapas da mesma maneira que a parte de origem com o mesmo ID. */
export const isUsual = (b: Block) => DEFAULT_BLOCKS.some((d) => d.id === b.id && d.effort === b.effort && d.goal === b.goal && d.from === b.from && d.to === b.to);

/** Lê as partes guardadas. As versões antigas só guardavam a quantidade e o tipo de mapas. */
export function cleanBlocks(raw: unknown): Block[] | null {
  const size = (n: unknown, usual: number) => (Number.isInteger(n) && (n as number) >= 0 && (n as number) <= SESSION_SIZE_MAX ? n as number : usual);
  const one = <T extends string>(all: readonly T[], value: unknown, usual: T) => (all.includes(value as T) ? value as T : usual);
  if (!Array.isArray(raw)) {
    const old = raw as { sizes?: Record<string, unknown>; kinds?: Record<string, unknown> } | null;
    if (!old || typeof old !== "object" || !old.sizes) return null;
    return DEFAULT_BLOCKS.map((b) => ({ ...b, size: size(old.sizes?.[b.id], b.size), kind: one(CHART_KINDS, old.kinds?.[b.id], b.kind) }));
  }
  const seen = new Set<string>(["custom"]);
  return raw.flatMap((b: Partial<Record<keyof Block, unknown>> | null): Block[] => {
    if (!b || !isPhase(b.id) || seen.has(b.id)) return [];
    seen.add(b.id);
    const level = (n: unknown) => (Number.isFinite(n) ? n as number : null);
    const name = typeof b.name === "string" ? b.name.trim().slice(0, PHASE_NAME_MAX) : "";
    return [{
      id: b.id, ...(name && { name }), size: size(b.size, 0), kind: one(CHART_KINDS, b.kind, "mixed"), effort: one(EFFORTS, b.effort, "any"), goal: one(BLOCK_GOALS, b.goal, "any"),
      from: level(b.from), to: level(b.to),
    }];
  }).slice(0, SESSION_BLOCKS_MAX);
}

/** A ordem das partes é a dos mapas. Os juntados à mão ficam a seguir à primeira. */
export function phaseOrder(items: readonly SessionItem[]): Phase[] {
  const all = [...new Set(items.map((i) => i.phase))];
  const rest = all.filter((p) => p !== "custom");
  return rest.length === all.length ? rest : [...rest.slice(0, 1), "custom", ...rest.slice(1)];
}

/** Guardado no browser: só IDs e objetivos, para a lista não mudar a meio da sessão. */
export interface SessionItem {
  chartID: string;
  phase: Phase;
  /** null nas partes sem objetivo e nos mapas juntados à mão sem objetivo. */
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
  return Object.fromEntries(Object.entries(raw).flatMap(([p, name]) =>
    (isPhase(p) && typeof name === "string" && name.trim() ? [[p, name.trim().slice(0, PHASE_NAME_MAX)]] : [])).slice(0, SESSION_BLOCKS_MAX * 2));
}

type Random = () => number;
/** O jogador já com os mapas escondidos fora das recomendações. */
type Source = Pick<Player, "summary" | "samples" | "model" | "recommendations" | "ucs">;
type Goal = Pick<Recommendation, "gain" | "probability" | "meter"> & { chartID: string; played: boolean; target: { score: number; lamp: Lamp } };

const METERS: Record<Effort, Meter[]> = { easy: [1, 2], medium: [3, 4], hard: [5], any: [1, 2, 3, 4, 5] };
const inLevels = ({ from, to }: Block, level: number) => (from === null || level >= from) && (to === null || level <= to);

const ucGoal = (u: UcRecommendation): Goal => ({
  chartID: u.current.pb.chartID, played: true, gain: u.gain, probability: u.probability, meter: meterOf(u.probability),
  target: { score: u.current.pb.scoreData.score, lamp: "ULTIMATE CHAIN" },
});
const goalOf = (r: Recommendation): Goal => ({
  chartID: r.chart.chartID, played: r.current !== null, gain: r.gain, probability: r.probability, meter: r.meter, target: { score: r.target.score, lamp: r.target.lamp },
});
const onlyOf = (goal: BlockGoal) => (goal === "score" ? "score" : goal === "clear" ? "lamp" : null);

/** Objetivos que dão volforce, do maior ganho × hipótese para o menor. */
function goalsOf(goal: BlockGoal, { summary, samples, model, recommendations, ucs }: Source, index: ChartIndex): Goal[] {
  if (goal === "uc") return ucs.filter((u) => u.probability >= MIN_PROBABILITY_NEW).map(ucGoal);
  return (goal === "any" ? recommendations : model ? recommend(summary, index, model, samples, onlyOf(goal)) : []).map(goalOf);
}

/**
 * Objetivos em qualquer mapa da parte, mesmo que não mexam no volforce: abaixo do B50 é o que há.
 * Sem níveis escolhidos ficam de fora os mapas demasiado fáceis para o jogador.
 */
function freeGoals(b: Block, player: Source, index: ChartIndex, effort: Effort, random: Random): Goal[] {
  const { summary, samples, model } = player;
  if (!model) return [];
  const lowest = warmupBase(player, index) - PLAIN_RANGE.any.from;
  const fits = ({ level, d }: ChartFeatures) => inLevels(b, level) && (b.from !== null || d >= lowest || (b.to !== null && level >= b.to - 1));
  if (b.goal === "uc") return recommendUc(summary, index, model, samples, fits).map(ucGoal).filter((g) => g.probability >= MIN_PROBABILITY_NEW && METERS[effort].includes(g.meter));
  const played = new Map(summary.rated.map((r) => [r.pb.chartID, r.pb.scoreData]));
  // Se ainda há alguma coisa a melhorar, para a amostra não se gastar em mapas acabados.
  const open = ({ score, lamp }: { score: number; lamp: Lamp }) => {
    const more = lamp !== "FAILED" && score < Math.max(...FINE_TARGETS), clear = LAMPS.indexOf(lamp) < LAMPS.indexOf("MAXXIVE CLEAR");
    return b.goal === "score" ? more : b.goal === "clear" ? clear : more || clear;
  };
  // Uma amostra de cada nível, metade de novos e metade de já jogados.
  const groups = new Map<string, ChartEntry[]>();
  for (const chart of index.charts) {
    const features = index.features.get(chart.chartID)!, pb = played.get(chart.chartID), old = pb !== undefined;
    if (!fits(features) || (pb && !open(pb)) || (b.goal === "any" ? b.kind !== "mixed" && (b.kind === "new") === old : !old)) continue;
    const key = `${features.level} ${old}`;
    const group = groups.get(key);
    if (group) group.push(chart); else groups.set(key, [chart]);
  }
  const each = Math.ceil(SESSION_SAMPLE / groups.size);
  const charts = [...groups.values()].flatMap((group) => {
    const rest = [...group];
    return Array.from({ length: Math.min(each, rest.length) }, () => rest.splice(Math.floor(random() * rest.length), 1)[0]!);
  });
  return recommend(summary, index, model, samples, onlyOf(b.goal), { charts, meters: METERS[effort] }).map(goalOf);
}

const byLevel = ({ from, to }: Block) => from !== null || to !== null;

/** O nível para o lugar `at` de `of`: reparte os níveis que há pelos lugares e sorteia dentro de cada fatia. */
function levelAt(levels: Iterable<number>, at: number, of: number, random: Random): number | undefined {
  const all = [...new Set(levels)].sort((x, y) => x - y);
  return all[Math.min(all.length - 1, Math.floor(((at + random()) / of) * all.length))];
}

/** Tira até `count` da lista. Com níveis escolhidos, reparte-os por todos os que houver. `best` prefere os primeiros. */
function draw(b: Block, list: Goal[], count: number, best: boolean, index: ChartIndex, random: Random, at = 0, of = count): Goal[] {
  const level = (g: Goal) => index.features.get(g.chartID)?.level ?? 0;
  const pool = byLevel(b) || !best ? [...list] : list.slice(0, count * SESSION_POOL);
  const out: Goal[] = [];
  while (out.length < count && pool.length) {
    const wanted = byLevel(b) ? levelAt(pool.map(level), at + out.length, of, random) : null;
    const same = wanted === null ? pool : pool.filter((g) => level(g) === wanted);
    const some = wanted !== null && best ? same.slice(0, SESSION_POOL) : same;
    const pick = some[Math.floor(random() * some.length)]!;
    out.push(pick);
    pool.splice(pool.indexOf(pick), 1);
  }
  return out;
}

/** Escolhe os mapas de uma parte com objetivo. Guarda o que já calculou, porque um misto pede duas ou três vezes. */
function picker(b: Block, player: Source, index: ChartIndex, random: Random, goals = goalsOf(b.goal, player, index)) {
  const cache = new Map<Effort, Goal[]>();
  const free = (effort: Effort) => cache.get(effort) ?? cache.set(effort, freeGoals(b, player, index, effort, random)).get(effort)!;
  return (kind: ChartKind, count: number, used: ReadonlySet<string>, at = 0, of = count): Goal[] => {
    const out: Goal[] = [];
    const left = (list: Goal[]) => list.filter((g) => !used.has(g.chartID) && !out.some((x) => x.chartID === g.chartID)
      && (kind === "mixed" || (kind === "new") !== g.played) && inLevels(b, index.features.get(g.chartID)?.level ?? 0));
    const take = (list: Goal[], best: boolean) => { out.push(...draw(b, list, count - out.length, best, index, random, at + out.length, of)); };
    const likely = (list: Goal[]) => [...list].sort((x, y) => y.probability - x.probability);
    const wanted = left(goals).filter((g) => METERS[b.effort].includes(g.meter));
    // Quem não tem objetivos fáceis começa pelos mais prováveis que tiver: voltar a um mapa já jogado raramente passa dos 50% numa sessão.
    if (isUsual(b) && b.effort === "easy" && wanted.length < count) take(likely(left(goals)).slice(0, count * SESSION_POOL), true);
    else if (isUsual(b) || !byLevel(b) || wanted.length >= count * SESSION_POOL) take(wanted, true);
    else {
      // Com níveis escolhidos e poucos mapas que dão volforce, saíam sempre os mesmos: misturam-se com os outros.
      const mine = new Set(wanted.map((g) => g.chartID));
      take([...wanted, ...left(free(b.effort)).filter((g) => !mine.has(g.chartID))], false);
    }
    if (out.length < count && !isUsual(b) && !byLevel(b)) take(left(free(b.effort)), false);
    // Se nem assim houver, a dificuldade mais próxima da pedida. As partes de origem só têm mapas que dão volforce.
    if (out.length < count && b.effort !== "any") {
      const middle = METERS[b.effort].reduce((sum, m) => sum + m, 0) / METERS[b.effort].length;
      const extra = isUsual(b) ? [] : left(free("any"));
      const rest = [...left(goals).filter((g) => !extra.some((x) => x.chartID === g.chartID)), ...extra].sort((x, y) => Math.abs(x.meter - middle) - Math.abs(y.meter - middle));
      const reach = rest[Math.min(rest.length, count - out.length) - 1];
      if (reach) take(rest.filter((g) => Math.abs(g.meter - middle) <= Math.abs(reach.meter - middle)), false);
    }
    return out;
  };
}

const toItem = (phase: Phase, { chartID, target }: Pick<Goal, "chartID" | "target">): SessionItem => ({ chartID, phase, done: false, target: { score: target.score, lamp: target.lamp } });

/**
 * De onde se conta a dificuldade dos mapas sem objetivo: a do mapa do meio do B50. A experiência do modelo vem dos mapas
 * mais difíceis que o jogador já fez, e muitas vezes fica bem acima do que lhe corre bem.
 */
export const warmupBase = ({ summary, model }: Pick<Source, "summary" | "model">, index: ChartIndex): number =>
  Math.min(model?.experience ?? Infinity, median(summary.b50.map((r) => featuresOf(index, r.chart).d)));

/** Onde procurar o mapa número `at` de uma parte sem objetivo nem níveis, do mais fácil ao mais difícil. Sorteia dentro da fatia dele, para variar. */
function aimOf(b: Block, at: number, count: number, player: Source, index: ChartIndex, random: Random): { goal: number; reach: number } {
  const range = PLAIN_RANGE[b.effort];
  const step = range.from + (range.to - range.from) * ((at + random()) / count);
  return { goal: warmupBase(player, index) - step, reach: Math.max(PLAIN_REACH, step) };
}

/** Um mapa sem objetivo: já passado e que corra bem ao jogador, ou nunca jogado. */
function plain(b: Block, at: number, count: number, player: Source, index: ChartIndex, used: ReadonlySet<string>, kind: Exclude<ChartKind, "mixed">, random: Random): SessionItem | null {
  const { summary, model } = player;
  if (!model) return null;
  const isGood = ({ pb, features }: { pb: RatedPb["pb"]; features: ChartFeatures }) => lnError(pb.scoreData.score) <= expectedLnError(model, features);
  const played = new Set(summary.rated.map((r) => r.pb.chartID));
  const fresh = () => index.charts.filter((c) => !played.has(c.chartID) && !used.has(c.chartID)).map((c) => ({ id: c.chartID, features: index.features.get(c.chartID)! }));
  const known = () => summary.rated
    .filter(({ pb }) => index.features.has(pb.chartID) && !used.has(pb.chartID) && pb.scoreData.lamp !== "FAILED" && pb.scoreData.score >= MIN_FIT_SCORE)
    .map(({ pb }) => ({ id: pb.chartID, pb, features: index.features.get(pb.chartID)! }));
  let ids: string[];
  if (byLevel(b)) {
    // Só com um dos limites, fica no nível acima ou abaixo dele.
    const whole = { ...b, from: b.from ?? b.to! - 1, to: b.to ?? b.from! + 1 };
    const all = (kind === "new" ? fresh() : known()).filter((c) => inLevels(whole, c.features.level));
    const level = levelAt(all.map((c) => c.features.level), at, count, random);
    const same = all.filter((c) => c.features.level === level);
    const good = same.filter((c) => "pb" in c && isGood(c as Parameters<typeof isGood>[0]));
    ids = (good.length >= SESSION_POOL ? good : same).map((c) => c.id);
  } else {
    const { goal, reach } = aimOf(b, at, count, player, index, random);
    const near = (f: ChartFeatures) => Math.abs(f.d - goal);
    if (kind === "new") {
      const list = fresh().map((c) => ({ id: c.id, off: near(c.features) }));
      // Há muitos com a mesma dificuldade: sorteia entre todos os mais próximos.
      const best = list.reduce((min, c) => Math.min(min, c.off), Infinity);
      ids = best <= reach ? list.filter((c) => c.off <= best + WARMUP_SPREAD).map((c) => c.id) : [];
    } else {
      const list = known().map((c) => ({ id: c.id, off: near(c.features), good: isGood(c) })).filter((c) => c.off <= reach).sort((x, y) => x.off - y.off);
      // Dos que lhe correm bem, se houver que cheguem perto da dificuldade pedida; senão, os mais próximos.
      const good = list.filter((c) => c.good && c.off <= WARMUP_NEAR);
      ids = (good.length >= SESSION_POOL ? good : list).slice(0, SESSION_POOL).map((c) => c.id);
    }
  }
  const id = ids[Math.floor(random() * ids.length)];
  return id === undefined ? null : { chartID: id, phase: b.id, target: null, done: false };
}

/** A lista, com as partes pela ordem escolhida. Os mapas de `keep` ficam, e não se repetem. */
export function buildSession(
  player: Source, index: ChartIndex, hidden: ReadonlySet<string>, blocks: readonly Block[] = DEFAULT_BLOCKS, keep: SessionItem[] = [], random: Random = Math.random,
): SessionItem[] {
  const used = new Set([...hidden, ...keep.map((i) => i.chartID)]);
  const items: SessionItem[] = [...keep];
  // Vários blocos podem usar o mesmo tipo de objetivo: calcula-se uma vez.
  const known = new Map<BlockGoal, Goal[]>();
  for (const b of blocks) {
    if (b.goal === "none") {
      const list: SessionItem[] = [];
      for (let at = 0; at < b.size; at++) {
        const first = b.kind === "mixed" ? (at % 2 ? "new" : "played") : b.kind;
        const item = plain(b, at, b.size, player, index, used, first, random)
          ?? (b.kind === "mixed" ? plain(b, at, b.size, player, index, used, first === "new" ? "played" : "new", random) : null);
        if (item) { list.push(item); used.add(item.chartID); }
      }
      // Num misto, os níveis dos novos e dos já jogados não são os mesmos.
      const d = (i: SessionItem) => index.features.get(i.chartID)![byLevel(b) ? "level" : "d"];
      items.push(...list.sort((x, y) => d(x) - d(y)));
      continue;
    }
    if (!b.size) continue;
    let goals = known.get(b.goal);
    if (!goals) known.set(b.goal, (goals = goalsOf(b.goal, player, index)));
    const pick = picker(b, player, index, random, goals);
    const kind = usesKind(b) ? b.kind : "played";
    const picked: Goal[] = [];
    const take = (from: ChartKind, count: number) => {
      for (const g of count > 0 ? pick(from, count, used) : []) { picked.push(g); used.add(g.chartID); }
    };
    if (kind === "mixed") { take("new", Math.floor(b.size / 2)); take("played", Math.floor(b.size / 2)); }
    // O que falta: tudo, se não for misto, ou o que não deu para dividir ao meio.
    take(kind, b.size - picked.length);
    items.push(...picked.sort((x, y) => y.probability - x.probability).map((g) => toItem(b.id, g)));
  }
  return items;
}

/** Como escolher outro mapa para uma parte que já não existe nas opções, por exemplo de uma sessão guardada. */
function lostBlock(item: SessionItem, index: ChartIndex): Block {
  const usual = DEFAULT_BLOCKS.find((b) => b.id === item.phase);
  if (usual) return usual;
  const level = index.features.get(item.chartID)?.level;
  return item.target || level === undefined ? newBlock(item.phase) : { ...newBlock(item.phase), goal: "none", from: level - 0.5, to: level + 0.5 };
}

/** Troca um mapa por outro da mesma parte. Devolve a mesma lista se não houver mais nenhum. */
export function swapItem(
  items: SessionItem[], chartID: string, player: Source, index: ChartIndex, hidden: ReadonlySet<string>, blocks: readonly Block[] = DEFAULT_BLOCKS, random: Random = Math.random,
): SessionItem[] {
  const at = items.findIndex((i) => i.chartID === chartID);
  const old = items[at];
  if (!old || old.phase === "custom") return items;
  const b = blocks.find((x) => x.id === old.phase) ?? lostBlock(old, index);
  const used = new Set([...hidden, ...items.map((i) => i.chartID)]);
  // Num misto, troca um novo por outro novo e um jogado por outro jogado; só muda se não houver.
  const same = player.summary.rated.some((r) => r.pb.chartID === chartID) ? "played" : "new";
  const kinds = !usesKind(b) ? ["played"] as const : b.kind === "mixed" ? [same, same === "new" ? "played" : "new"] as const : [b.kind];
  const list = items.filter((i) => i.phase === old.phase);
  const choose = b.goal === "none" ? null : picker(b, player, index, random);
  let next: SessionItem | null = null;
  for (const kind of kinds) {
    if (next) break;
    if (!choose) {
      next = plain(b, list.indexOf(old), list.length, player, index, used, kind, random);
    } else {
      // Com objetivo a ordem é a da hipótese, e não a dos níveis: o novo pode ser de qualquer um.
      const pick = choose(kind, 1, used)[0];
      next = pick ? toItem(old.phase, pick) : null;
    }
  }
  return next ? items.map((i, k) => (k === at ? next : i)) : items;
}

/** Junta um mapa escolhido pelo jogador, com o objetivo recomendado se houver um. */
export function addItem(items: SessionItem[], chartID: string, { recommendations }: Pick<Source, "recommendations">): SessionItem[] {
  if (items.some((i) => i.chartID === chartID)) return items;
  const rec = recommendations.find((r) => r.chart.chartID === chartID);
  return [...items, rec ? toItem("custom", { chartID, target: rec.target }) : { chartID, phase: "custom", target: null, done: false }];
}

export const isSession = (raw: unknown): raw is SessionItem[] => Array.isArray(raw) && raw.every((i: SessionItem) =>
  typeof i?.chartID === "string" && isPhase(i.phase) && (i.target == null || (Number.isFinite(i.target.score) && typeof i.target.lamp === "string")));
