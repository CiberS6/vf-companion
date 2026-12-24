import { useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import { SAVED_SESSIONS_MAX, SESSION_BLOCKS_MAX, SESSION_SIZE_MAX } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import type { Messages } from "../i18n/pt.ts";
import type { ChartEntry } from "../lib/types.ts";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import { evaluateGoal } from "../lib/goal.ts";
import { applyGoals } from "../lib/goals.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { addItem, BLOCK_GOALS, buildSession, CHART_KINDS, DEFAULT_BLOCKS, EFFORTS, isNamed, isUsual, newBlock, PHASE_NAME_MAX, phaseOrder, swapItem, usesEffort, usesKind } from "../lib/session.ts";
import type { Block, Phase, PhaseNames, SessionItem } from "../lib/session.ts";
import { createChartSearch } from "../lib/search.ts";
import { findByName, keptSessions, mergeSaved, putSession, saveSession } from "../lib/savedSessions.ts";
import type { KeptSession, SavedSession } from "../lib/savedSessions.ts";
import { companionToken, readBuiltBlocks, readPlaysAt, readSaved, readSession, readSessionAt, readSessionBlocks, readSessionNames, writeBuiltBlocks, writePlaysAt, writeSaved, writeSession, writeSessionAt, writeSessionBlocks, writeSessionNames } from "../lib/storage.ts";
import { difficultyOf } from "../lib/recommend.ts";
import { gameNow, pullPlays, VIEW_FORMAT } from "../lib/companion.ts";
import type { Shared, ViewRow } from "../lib/companion.ts";
import { wasPlayed } from "../lib/notes.ts";
import { Finished } from "./Finished.tsx";
import { CompanionBar, useCompanion } from "./Companion.tsx";
import { ChartButton } from "./ChartDialog.tsx";
import { GoalsContext } from "./goals.tsx";
import { GoalEditor } from "./GoalEditor.tsx";
import { MarksContext } from "./marks.tsx";
import { ChartName, Notice, Odds } from "./ui.tsx";

const usualName = (t: Messages, phase: Phase) => (isNamed(phase) ? t.session[phase][0]! : t.session.part.fresh);
const showLevel = (n: number) => (n < 17 ? String(n) : n.toFixed(1));
/** Que mapas entram numa parte, numa linha. */
function describe(t: Messages, b: Block): string {
  const { from, to } = b;
  const levels = from !== null && to !== null ? (from === to ? showLevel(from) : `${showLevel(from)}–${showLevel(to)}`) : from !== null ? `${showLevel(from)}+` : to !== null ? `≤ ${showLevel(to)}` : "";
  return [
    levels && `${t.history.byLevel} ${levels}`, usesEffort(b) && `${t.session.part.effort}: ${t.session.part.efforts[b.effort]}`,
    usesKind(b) && t.session.kinds[b.kind], b.goal !== "any" && t.session.part.goals[b.goal],
  ].filter(Boolean).join(" · ");
}

export function Session({ player, index, onRefresh }: { player: Player; index: ChartIndex; onRefresh: () => Promise<void> }) {
  const { t } = useI18n();
  const userId = player.data.user.id;
  const { hidden } = useContext(MarksContext);
  const [names, setNames] = useState<PhaseNames>(() => readSessionNames(userId));
  useEffect(() => writeSessionNames(userId, names), [userId, names]);
  // As partes que se estão a preparar. Os nomes dados antes de cada parte guardar o seu vêm da lista.
  const [blocks, setBlocks] = useState<Block[]>(() => readSessionBlocks().map((b) => (b.name || !names[b.id] ? b : { ...b, name: names[b.id]! })));
  useEffect(() => writeSessionBlocks(blocks), [blocks]);
  // As partes com que se fez a lista de agora: servem para trocar mapas e seguem para os outros aparelhos.
  const [built, setBuilt] = useState<Block[] | undefined>(() => readBuiltBlocks(userId));
  const builtRef = useRef(built);
  useEffect(() => { builtRef.current = built; if (built) writeBuiltBlocks(userId, built); }, [userId, built]);
  const [customizing, setCustomizing] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [items, keepItems] = useState<SessionItem[]>(() => readSession(userId) ?? buildSession(player, index, hidden, blocks));
  useEffect(() => writeSession(userId, items), [userId, items]);
  const [changedAt, setChangedAt] = useState(() => readSessionAt(userId));
  useEffect(() => writeSessionAt(userId, changedAt), [userId, changedAt]);
  /** Mudança feita pelo jogador: passa a ser a lista mais recente de todos os aparelhos. */
  const setItems = (next: SessionItem[]) => { if (next !== items) replaceItems(next); };
  const replaceItems = (next: SessionItem[]) => {
    keepItems(next);
    setChangedAt((before) => Math.max(Date.now(), before + 1));
  };
  const nameOf = useCallback((phase: Phase) => names[phase] ?? usualName(t, phase), [names, t]);
  const rename = (phase: Phase, name: string) => {
    const { [phase]: _, ...rest } = names;
    setNames(name.trim() ? { ...rest, [phase]: name.trim() } : rest);
    setBlocks(blocks.map(({ name: old, ...b }) => (b.id === phase ? { ...b, ...(name.trim() && { name: name.trim() }) } : { ...b, ...(old && { name: old }) })));
    setChangedAt((before) => Math.max(Date.now(), before + 1));
  };
  const [playsAt, setPlaysAt] = useState(() => readPlaysAt(userId));
  useEffect(() => { if (playsAt !== undefined) writePlaysAt(userId, playsAt); }, [userId, playsAt]);
  const [message, setMessage] = useState("");
  const [saved, setSaved] = useState<SavedSession[]>(() => readSaved(userId));
  useEffect(() => writeSaved(userId, saved), [userId, saved]);
  const [shelf, setShelf] = useState(false);
  /** Última coisa feita às sessões guardadas, com forma de voltar atrás. */
  const [undo, setUndo] = useState<{ text: string; back?: () => void } | null>(null);
  const charts = useMemo(() => new Map(index.charts.map((c) => [c.chartID, c])), [index]);
  const pbs = useMemo(() => new Map(player.summary.rated.map((r) => [r.pb.chartID, r.pb.scoreData])), [player]);

  const { goals } = useContext(GoalsContext);
  // O objetivo que o jogador escolheu num mapa vale também na sessão, seja onde for que o escolheu.
  useEffect(() => {
    setItems(applyGoals(items, goals, (chartID, target) => {
      const chart = charts.get(chartID);
      return !chart || evaluateGoal(chart, target.score, target.lamp, player.summary, index, player.model, player.samples).alreadyDone;
    }));
  }, [items, goals, charts, player, index]);

  const rows = useMemo(() => items.flatMap((item) => {
    const chart = charts.get(item.chartID);
    if (!chart || hidden.has(item.chartID)) return [];
    const goal = item.target && evaluateGoal(chart, item.target.score, item.target.lamp, player.summary, index, player.model, player.samples);
    return [{ item, chart, goal, reached: goal?.alreadyDone ?? false }];
  }), [items, charts, hidden, player, index]);
  const done = rows.filter((r) => r.item.done || r.reached).length;

  const total = player.summary.total;
  const view = useMemo((): ViewRow[] => [
    { kind: "summary", text: `${player.data.user.username}  VF ${formatVf(total)}  ·  ${t.session.done(done, rows.length)}` },
    ...phaseOrder(items).flatMap((phase): ViewRow[] => {
      const list = rows.filter((r) => r.item.phase === phase);
      return list.length ? [{ kind: "phase", text: nameOf(phase) }, ...list.map(({ item, chart, goal, reached }): ViewRow => ({
        kind: "chart", done: item.done || reached, meter: goal?.meter ?? 0,
        text: `${chart.title} [${chart.difficulty} ${chart.levelNum}]`,
        goal: goal ? `${formatScore(goal.score)} ${LAMP_SHORT[goal.lamp]}` : "",
        difficulty: goal && goal.probability !== null ? difficultyOf(goal.probability).toFixed(1) : "",
        gain: goal?.gain ? `+${formatVf(goal.gain)}` : "", gameID: chart.gameID,
      }))] : [];
    }),
  ], [items, rows, done, total, player, t, nameOf]);
  const shared = useMemo((): Shared => ({ userId, at: changedAt, readAt: player.data.fetchedAt, items, format: VIEW_FORMAT, saved, names, blocks: built, playsAt }), [userId, changedAt, player, items, saved, names, built, playsAt]);
  const link = useCompanion(shared, view, useCallback((remote: Shared) => { keepItems(remote.items); setChangedAt(remote.at); if (remote.names) setNames(remote.names);
      // Só muda o que se está a preparar aqui se o outro aparelho fez uma lista com outras partes.
      if (remote.blocks && JSON.stringify(remote.blocks) !== JSON.stringify(builtRef.current)) { setBuilt(remote.blocks); setBlocks(remote.blocks); }
      if (remote.playsAt !== undefined) setPlaysAt(remote.playsAt); setEditing(null); }, []),
    useCallback((remote: SavedSession[]) => setSaved((mine) => mergeSaved(mine, remote)), []));

  // Os mapas que o jogo viu serem jogados ficam feitos. Só depois de a lista estar acertada com a do jogo.
  const played = useSyncExternalStore(gameNow.subscribe, () => gameNow.get()?.played ?? null);
  const linked = link.state === "on";
  useEffect(() => {
    if (!linked || played === null || played === playsAt) return;
    // Primeira vez: só contam as plays a partir de agora.
    if (playsAt === undefined) { setPlaysAt(played); return; }
    let live = true;
    void pullPlays(companionToken).then((plays) => {
      if (!live || !plays) return;
      const next = items.map((i) => { const chart = charts.get(i.chartID); return !i.done && chart && wasPlayed(chart, plays, playsAt) ? { ...i, done: true } : i; });
      setPlaysAt(Math.max(played, ...plays.map((p) => p.at)));
      if (next.every((i, n) => i === items[n])) return;
      keepItems(next);
      // Só mais um: todos os aparelhos chegam à mesma lista com o mesmo número.
      setChangedAt((before) => before + 1);
    });
    return () => { live = false; };
  }, [linked, played, playsAt, items, charts]);

  const save = (name: string) => {
    const next = saveSession(saved, name, items, Date.now(), names);
    if (next) setSaved(next);
    setUndo({ text: next ? t.session.saved.done(name) : t.session.saved.full(SAVED_SESSIONS_MAX) });
    return next !== null;
  };
  const load = (s: KeptSession) => {
    const before = { items, names };
    setItems(s.items.map((i) => ({ ...i })));
    setEditing(null);
    setMessage("");
    setShelf(false);
    setUndo({ text: t.session.saved.loaded(s.name), back: () => { replaceItems(before.items); setNames(before.names); } });
    if (s.names) setNames(s.names);
  };
  const erase = (s: KeptSession) => {
    setSaved(putSession(saved, s.id, null, Date.now()));
    setUndo({ text: t.session.saved.erased(s.name), back: () => setSaved((now) => putSession(now, s.id, s.items, Date.now())) });
  };

  const renew = () => {
    const next = buildSession(player, index, hidden, blocks, items.filter((i) => i.phase === "custom"));
    const found = next.filter((i) => i.phase !== "custom").length;
    const wanted = blocks.reduce((sum, b) => sum + b.size, 0);
    setMessage(found < wanted ? t.session.short(found, wanted) : "");
    setItems(next);
    setBuilt(blocks);
    setNames({ ...(names.custom && { custom: names.custom }), ...Object.fromEntries(blocks.flatMap((b) => (b.name?.trim() ? [[b.id, b.name.trim()]] : []))) });
    setEditing(null);
    setCustomizing(false);
  };
  const swap = (id: string) => {
    const next = swapItem(items, id, player, index, hidden, built ?? blocks);
    setMessage(next === items ? t.session.noMore : "");
    setItems(next);
  };

  return (
    <section aria-labelledby="session-title">
      <h2 id="session-title">{t.session.title}</h2>
      <p className="hint">{t.session.hint}</p>
      <div className="session-bar">
        <span role="status">{t.session.done(done, rows.length)}</span>
        <div className="session-actions">
          <button type="button" className="ghost" aria-expanded={shelf} onClick={() => setShelf(!shelf)}>{t.session.saved.open(keptSessions(saved).length)}</button>
          <button type="button" className="ghost" aria-expanded={customizing} onClick={() => setCustomizing(!customizing)}>{customizing ? t.common.close : t.session.customize}</button>
          {!customizing && <button type="button" className="ghost" onClick={renew}>{t.session.renew}</button>}
        </div>
      </div>
      <CompanionBar {...link} />
      {rows.length > 0 && done === rows.length && <Finished player={player} onRefresh={onRefresh} />}
      {undo && (
        <div className="notice undo" role="status">
          <span>{undo.text}</span>
          {undo.back && <button type="button" className="link" onClick={() => { undo.back!(); setUndo(null); }}>{t.session.saved.undo}</button>}
        </div>
      )}
      {shelf && <Shelf saved={saved} charts={charts} empty={!items.length} onSave={save} onLoad={load} onErase={erase} />}
      {customizing && <Options index={index} blocks={blocks} onChange={setBlocks} onBuild={renew} />}
      <AddChart index={index} taken={new Set(items.map((i) => i.chartID))} onAdd={(id) => setItems(addItem(items, id, player))} />
      {message && <Notice>{message}</Notice>}
      {!rows.length && <Notice>{player.recommendations.length ? t.session.blank : t.session.none}</Notice>}
      {phaseOrder(items).map((phase) => {
        const list = rows.filter((r) => r.item.phase === phase);
        if (!list.length) return null;
        const b = (built ?? blocks).find((x) => x.id === phase);
        const about = isNamed(phase) && (!b || isUsual(b)) ? t.session[phase][1] : b && describe(t, b);
        return (
          <div className="group" key={phase}>
            <PhaseTitle name={nameOf(phase)} usual={usualName(t, phase)} onRename={(name) => rename(phase, name)} />
            {about && <p className="hint">{about}</p>}
            <ul className="rows session">
              {list.map(({ item, chart, goal, reached }) => {
                const pb = pbs.get(chart.chartID);
                const checked = item.done || reached;
                return (
                  <li key={chart.chartID} data-done={checked || undefined} data-meter={goal?.meter ?? undefined}>
                    <input type="checkbox" checked={checked} disabled={reached} aria-label={t.session.mark(chart.title)}
                      onChange={() => setItems(items.map((i) => (i === item ? { ...i, done: !i.done } : i)))} />
                    <div>
                      <ChartButton chartID={chart.chartID}><ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
                      <p className="path">
                        <span className="from">{pb ? `${formatScore(pb.score)} ${LAMP_SHORT[pb.lamp]}` : t.common.never}</span>
                        {goal && !reached && <><span className="arrow" aria-label={t.common.to}>→</span><span className="need">{formatScore(goal.score)} {LAMP_SHORT[goal.lamp]}</span></>}
                        {reached && <span className="up">{t.session.reached}</span>}
                      </p>
                      <p className="row-actions">
                        {!checked && phase !== "custom" && <button type="button" className="link" onClick={() => swap(chart.chartID)}>{t.session.swap}</button>}
                        {!checked && <button type="button" className="link" aria-expanded={editing === chart.chartID} onClick={() => setEditing(editing === chart.chartID ? null : chart.chartID)}>
                          {editing === chart.chartID ? t.common.close : item.target ? t.recs.change : t.session.setGoal}</button>}
                        <button type="button" className="link" onClick={() => setItems(items.filter((i) => i !== item))}>{t.common.remove}</button>
                      </p>
                    </div>
                    {goal && !reached && (
                      <div className="card-gain">{goal.gain > 0 && <b>+{formatVf(goal.gain)}</b>}{goal.probability !== null && <Odds probability={goal.probability} />}</div>
                    )}
                    {editing === chart.chartID && !checked && (
                      <GoalEditor chart={chart} index={index} player={player}
                        initial={(item.suggested === undefined ? item.target : item.suggested) ?? (pb && pb.score >= 1_000_000 ? { score: pb.score, lamp: pb.lamp } : { score: 9_800_000, lamp: "EXCESSIVE CLEAR" })}
                        onSaved={() => setEditing(null)} />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      {linked && played !== null && <p className="hint">{t.session.autoDone}</p>}
      <p className="hint">{t.session.after}</p>
    </section>
  );
}

/** Nome de uma parte, que o jogador pode mudar. Vazio volta ao de origem. */
function PhaseTitle({ name, usual, onRename }: { name: string; usual: string; onRename: (name: string) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return <div className="phase-title"><h3>{name}</h3><button type="button" className="link" aria-label={`${t.session.rename}: ${name}`} onClick={() => setDraft(name)}>{t.session.rename}</button></div>;
  }
  const submit = (e: FormEvent) => { e.preventDefault(); onRename(draft.trim() === usual ? "" : draft); setDraft(null); };
  return (
    <form className="phase-title" onSubmit={submit}>
      <input autoFocus aria-label={t.session.newName} value={draft} maxLength={PHASE_NAME_MAX} placeholder={usual} autoComplete="off"
        onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setDraft(null); }} />
      <button type="submit" className="ghost primary">{t.session.saved.save}</button>
      <button type="button" className="link" onClick={() => { onRename(""); setDraft(null); }}>{t.session.usualName}</button>
    </form>
  );
}

/** As sessões guardadas: dar nome à lista de agora, e carregar ou apagar outra. */
function Shelf({ saved, charts, empty, onSave, onLoad, onErase }: {
  saved: SavedSession[]; charts: ReadonlyMap<string, ChartEntry>; empty: boolean;
  onSave: (name: string) => boolean; onLoad: (s: KeptSession) => void; onErase: (s: KeptSession) => void;
}) {
  const { t, dates } = useI18n();
  const [name, setName] = useState("");
  const list = keptSessions(saved);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && onSave(name.trim())) setName("");
  };
  const about = (s: KeptSession) => {
    const levels = s.items.flatMap((i) => charts.get(i.chartID)?.levelNum ?? []);
    const from = Math.min(...levels), to = Math.max(...levels);
    return [t.session.saved.count(s.items.length), levels.length ? (from === to ? String(from) : `${from}–${to}`) : "", dates.date(s.at)].filter(Boolean).join(" · ");
  };
  return (
    <div className="card shelf">
      <h3>{t.session.saved.title}</h3>
      <form onSubmit={submit}>
        <label htmlFor="session-name">{t.session.saved.name}</label>
        <div>
          <input id="session-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" placeholder={t.session.saved.example} />
          <button type="submit" className="ghost primary" disabled={empty || !name.trim()}>{findByName(saved, name) ? t.session.saved.replace : t.session.saved.save}</button>
        </div>
      </form>
      {!list.length && <p className="hint">{t.session.saved.empty}</p>}
      <ul>
        {list.map((s) => (
          <li key={s.id}>
            <div><b>{s.name}</b><small>{about(s)}</small></div>
            <div className="session-actions">
              <button type="button" className="ghost" aria-label={`${t.session.saved.load}: ${s.name}`} onClick={() => onLoad(s)}>{t.session.saved.load}</button>
              <button type="button" className="link" aria-label={`${t.session.saved.erase}: ${s.name}`} onClick={() => onErase(s)}>{t.session.saved.erase}</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** As partes da próxima lista: ordem, quantos mapas, e que mapas entram em cada uma. */
function Options({ index, blocks, onChange, onBuild }: { index: ChartIndex; blocks: Block[]; onChange: (blocks: Block[]) => void; onBuild: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<Phase | null>(null);
  const levels = useMemo(() => [...new Set(index.charts.map((c) => c.levelNum))].sort((a, b) => a - b), [index]);
  const change = (id: Phase, to: Partial<Block>) => onChange(blocks.map((b) => (b.id === id ? { ...b, ...to } : b)));
  const move = (at: number, by: 1 | -1) => {
    const next = [...blocks];
    [next[at], next[at + by]] = [next[at + by]!, next[at]!];
    onChange(next);
  };
  const add = () => {
    const id = `p${Date.now().toString(36)}`;
    onChange([...blocks, newBlock(id)]);
    setOpen(id);
  };
  return (
    <div className="card session-options">
      <h3>{t.session.sizes}</h3>
      <ul>
        {blocks.map((b, at) => {
          const name = b.name?.trim() || usualName(t, b.id);
          const editing = open === b.id;
          return (
            <li key={b.id}>
              <div className="block-name"><b>{name}</b><small>{describe(t, b)}</small></div>
              <div className="stepper">
                <button type="button" aria-label={t.session.fewer(name)} disabled={b.size === 0} onClick={() => change(b.id, { size: b.size - 1 })}>−</button>
                <output>{b.size}</output>
                <button type="button" aria-label={t.session.more(name)} disabled={b.size === SESSION_SIZE_MAX} onClick={() => change(b.id, { size: b.size + 1 })}>+</button>
              </div>
              <div className="block-actions">
                <button type="button" className="link" aria-expanded={editing} aria-label={`${editing ? t.common.close : t.session.part.edit}: ${name}`} onClick={() => setOpen(editing ? null : b.id)}>{editing ? t.common.close : t.session.part.edit}</button>
                <button type="button" className="ghost" aria-label={t.session.part.up(name)} disabled={at === 0} onClick={() => move(at, -1)}>↑</button>
                <button type="button" className="ghost" aria-label={t.session.part.down(name)} disabled={at === blocks.length - 1} onClick={() => move(at, 1)}>↓</button>
              </div>
              {editing && <BlockEditor block={b} levels={levels} last={blocks.length === 1} onChange={(to) => change(b.id, to)} onErase={() => { onChange(blocks.filter((x) => x !== b)); setOpen(null); }} />}
            </li>
          );
        })}
      </ul>
      {blocks.length < SESSION_BLOCKS_MAX && <p><button type="button" className="ghost" onClick={add}>+ {t.session.part.add}</button></p>}
      <div className="mark-buttons">
        <button type="button" className="ghost primary" onClick={onBuild}>{t.session.build}</button>
        <button type="button" className="ghost" onClick={() => { onChange([...DEFAULT_BLOCKS]); setOpen(null); }}>{t.session.defaults}</button>
      </div>
    </div>
  );
}

function BlockEditor({ block, levels, last, onChange, onErase }: { block: Block; levels: number[]; last: boolean; onChange: (to: Partial<Block>) => void; onErase: () => void }) {
  const { t } = useI18n();
  const { from, to } = block;
  const usual = usualName(t, block.id);
  const pick = (value: string) => (value ? Number(value) : null);
  return (
    <div className="block-editor">
      <label>{t.session.newName}
        <input value={block.name ?? ""} maxLength={PHASE_NAME_MAX} placeholder={usual} autoComplete="off" onChange={(e) => onChange({ name: e.target.value })} /></label>
      <Choice label={t.session.part.goal} all={BLOCK_GOALS} value={block.goal} names={t.session.part.goals} onPick={(goal) => onChange({ goal })} />
      {usesEffort(block) && <Choice label={t.session.part.effort} all={EFFORTS} value={block.effort} names={t.session.part.efforts} onPick={(effort) => onChange({ effort })} />}
      <div className="block-levels">
        <label>{t.session.part.from}
          <select value={from ?? ""} onChange={(e) => { const n = pick(e.target.value); onChange({ from: n, ...(n !== null && to !== null && n > to && { to: n }) }); }}>
            <option value="">{t.session.part.efforts.any}</option>{levels.map((l) => <option key={l} value={l}>{showLevel(l)}</option>)}
          </select></label>
        <label>{t.session.part.to}
          <select value={to ?? ""} onChange={(e) => { const n = pick(e.target.value); onChange({ to: n, ...(n !== null && from !== null && n < from && { from: n }) }); }}>
            <option value="">{t.session.part.efforts.any}</option>{levels.map((l) => <option key={l} value={l}>{showLevel(l)}</option>)}
          </select></label>
      </div>
      {usesKind(block)
        ? <Choice label={t.session.which} all={CHART_KINDS} value={block.kind} names={t.session.kinds} onPick={(kind) => onChange({ kind })} />
        : <p className="hint">{t.session.part.playedOnly}</p>}
      {usesKind(block) && block.kind === "mixed" && <p className="hint">{t.session.kindsNote}</p>}
      {block.goal !== "none" && <p className="hint">{t.session.part.vfOnly}</p>}
      {!last && <button type="button" className="link" onClick={onErase}>{t.session.part.erase}</button>}
    </div>
  );
}

function Choice<T extends string>({ label, all, value, names, onPick }: { label: string; all: readonly T[]; value: T; names: Record<T, string>; onPick: (value: T) => void }) {
  return (
    <div className="choice" role="group" aria-label={label}>
      <span>{label}</span>
      <div>{all.map((x) => <button type="button" key={x} aria-pressed={x === value} onClick={() => onPick(x)}>{names[x]}</button>)}</div>
    </div>
  );
}

function AddChart({ index, taken, onAdd }: { index: ChartIndex; taken: ReadonlySet<string>; onAdd: (chartID: string) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const search = useMemo(() => createChartSearch(index.charts), [index]);
  const results = useMemo(() => search(deferred), [search, deferred]).filter((c) => !taken.has(c.chartID)).slice(0, 10);
  return (
    <div className="add-chart">
      <label className="search"><span>{t.session.addMap}</span>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" placeholder={t.calc.placeholder} /></label>
      {deferred.trim() && !results.length && <Notice>{t.calc.none(deferred.trim())}</Notice>}
      {results.length > 0 && (
        <ul className="results">
          {results.map((c) => (
            <li key={c.chartID}><button type="button" onClick={() => onAdd(c.chartID)}><ChartName chartID={c.chartID} title={c.title} difficulty={c.difficulty} level={c.levelNum} /><span className="nums">+ {t.session.add}</span></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
