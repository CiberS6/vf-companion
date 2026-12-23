import { useCallback, useContext, useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import { SAVED_SESSIONS_MAX, SESSION_SIZE_MAX } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import type { ChartEntry } from "../lib/types.ts";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import { evaluateGoal } from "../lib/goal.ts";
import { applyGoals } from "../lib/goals.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { addItem, AUTO_PHASES, buildSession, CHART_KINDS, DEFAULT_OPTIONS, PHASE_NAME_MAX, PHASES, swapItem } from "../lib/session.ts";
import type { AutoPhase, Phase, PhaseNames, SessionItem, SessionOptions } from "../lib/session.ts";
import { createChartSearch } from "../lib/search.ts";
import { findByName, keptSessions, mergeSaved, putSession, saveSession } from "../lib/savedSessions.ts";
import type { KeptSession, SavedSession } from "../lib/savedSessions.ts";
import { companionToken, readPlaysAt, readSaved, readSession, readSessionAt, readSessionNames, readSessionOptions, writePlaysAt, writeSaved, writeSession, writeSessionAt, writeSessionNames, writeSessionOptions } from "../lib/storage.ts";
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

export function Session({ player, index, onRefresh }: { player: Player; index: ChartIndex; onRefresh: () => Promise<void> }) {
  const { t } = useI18n();
  const userId = player.data.user.id;
  const { hidden } = useContext(MarksContext);
  const [options, setOptions] = useState<SessionOptions>(readSessionOptions);
  useEffect(() => writeSessionOptions(options), [options]);
  const [customizing, setCustomizing] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [items, keepItems] = useState<SessionItem[]>(() => readSession(userId) ?? buildSession(player, index, hidden, options));
  useEffect(() => writeSession(userId, items), [userId, items]);
  const [changedAt, setChangedAt] = useState(() => readSessionAt(userId));
  useEffect(() => writeSessionAt(userId, changedAt), [userId, changedAt]);
  /** Mudança feita pelo jogador: passa a ser a lista mais recente de todos os aparelhos. */
  const setItems = (next: SessionItem[]) => { if (next !== items) replaceItems(next); };
  const replaceItems = (next: SessionItem[]) => {
    keepItems(next);
    setChangedAt((before) => Math.max(Date.now(), before + 1));
  };
  const [names, setNames] = useState<PhaseNames>(() => readSessionNames(userId));
  useEffect(() => writeSessionNames(userId, names), [userId, names]);
  const nameOf = useCallback((phase: Phase) => names[phase] ?? t.session[phase][0]!, [names, t]);
  const rename = (phase: Phase, name: string) => {
    const { [phase]: _, ...rest } = names;
    setNames(name.trim() ? { ...rest, [phase]: name.trim() } : rest);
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
    ...PHASES.flatMap((phase): ViewRow[] => {
      const list = rows.filter((r) => r.item.phase === phase);
      return list.length ? [{ kind: "phase", text: nameOf(phase) }, ...list.map(({ item, chart, goal, reached }): ViewRow => ({
        kind: "chart", done: item.done || reached, meter: goal?.meter ?? 0,
        text: `${chart.title} [${chart.difficulty} ${chart.levelNum}]`,
        goal: goal ? `${formatScore(goal.score)} ${LAMP_SHORT[goal.lamp]}` : "",
        difficulty: goal && goal.probability !== null ? difficultyOf(goal.probability).toFixed(1) : "",
        gain: goal ? `+${formatVf(goal.gain)}` : "", gameID: chart.gameID,
      }))] : [];
    }),
  ], [rows, done, total, player, t, nameOf]);
  const shared = useMemo((): Shared => ({ userId, at: changedAt, readAt: player.data.fetchedAt, items, format: VIEW_FORMAT, saved, names, playsAt }), [userId, changedAt, player, items, saved, names, playsAt]);
  const link = useCompanion(shared, view, useCallback((remote: Shared) => { keepItems(remote.items); setChangedAt(remote.at); if (remote.names) setNames(remote.names); if (remote.playsAt !== undefined) setPlaysAt(remote.playsAt); setEditing(null); }, []),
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
    const next = buildSession(player, index, hidden, options, items.filter((i) => i.phase === "custom"));
    const found = next.filter((i) => i.phase !== "custom").length;
    const wanted = AUTO_PHASES.reduce((sum, p) => sum + options.sizes[p], 0);
    setMessage(found < wanted ? t.session.short(found, wanted) : "");
    setItems(next);
    setEditing(null);
    setCustomizing(false);
  };
  const swap = (id: string) => {
    const next = swapItem(items, id, player, index, hidden, options);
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
      {customizing && <Options nameOf={nameOf} options={options} onChange={setOptions} onBuild={renew} />}
      <AddChart index={index} taken={new Set(items.map((i) => i.chartID))} onAdd={(id) => setItems(addItem(items, id, player))} />
      {message && <Notice>{message}</Notice>}
      {!rows.length && <Notice>{player.recommendations.length ? t.session.blank : t.session.none}</Notice>}
      {PHASES.map((phase) => {
        const list = rows.filter((r) => r.item.phase === phase);
        if (!list.length) return null;
        return (
          <div className="group" key={phase}>
            <PhaseTitle name={nameOf(phase)} usual={t.session[phase][0]!} onRename={(name) => rename(phase, name)} />
            <p className="hint">{t.session[phase][1]}</p>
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
                      <div className="card-gain"><b>+{formatVf(goal.gain)}</b>{goal.probability !== null && <Odds probability={goal.probability} />}</div>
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

function Options({ nameOf, options, onChange, onBuild }: { nameOf: (phase: Phase) => string; options: SessionOptions; onChange: (options: SessionOptions) => void; onBuild: () => void }) {
  const { t } = useI18n();
  const { sizes, kinds } = options;
  const set = (phase: AutoPhase, n: number) => onChange({ ...options, sizes: { ...sizes, [phase]: n } });
  return (
    <div className="card session-options">
      <h3>{t.session.sizes}</h3>
      <ul>
        {AUTO_PHASES.map((phase) => {
          const name = nameOf(phase);
          return (
            <li key={phase}>
              <b>{name}</b>
              <div className="stepper">
                <button type="button" aria-label={t.session.fewer(name)} disabled={sizes[phase] === 0} onClick={() => set(phase, sizes[phase] - 1)}>−</button>
                <output>{sizes[phase]}</output>
                <button type="button" aria-label={t.session.more(name)} disabled={sizes[phase] === SESSION_SIZE_MAX} onClick={() => set(phase, sizes[phase] + 1)}>+</button>
              </div>
              <div className="kinds" role="group" aria-label={`${name}: ${t.session.which}`}>
                {CHART_KINDS.map((kind) => (
                  <button type="button" key={kind} disabled={sizes[phase] === 0} aria-pressed={kinds[phase] === kind}
                    onClick={() => onChange({ ...options, kinds: { ...kinds, [phase]: kind } })}>{t.session.kinds[kind]}</button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="hint">{t.session.kindsNote}</p>
      <div className="mark-buttons">
        <button type="button" className="ghost primary" onClick={onBuild}>{t.session.build}</button>
        <button type="button" className="ghost" onClick={() => onChange(DEFAULT_OPTIONS)}>{t.session.defaults}</button>
      </div>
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
