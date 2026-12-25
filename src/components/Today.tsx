import { useContext, useMemo, useState } from "react";
import { RECAP_WAIT_MS } from "../config.ts";
import type { ReactNode } from "react";
import { useI18n } from "../i18n/index.tsx";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import { evaluateGoal } from "../lib/goal.ts";
import type { Target } from "../lib/goals.ts";
import { metKey, reaches } from "../lib/met.ts";
import { nextMilestones, planMilestone } from "../lib/milestone.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { readChartsSeen, readRecapSeen, readSession, writeChartsSeen, writeRecapSeen } from "../lib/storage.ts";
import type { SavedRecap } from "../lib/storage.ts";
import { pickToday, recentCharts } from "../lib/today.ts";
import { changesSince } from "../lib/visits.ts";
import type { Snapshot } from "../lib/visits.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { GoalsContext } from "./goals.tsx";
import { MarksContext } from "./marks.tsx";
import { SessionRecap } from "./SessionRecap.tsx";
import { WhyChart } from "./WhyChart.tsx";
import { ChartName, ChartsById, Notice, Odds } from "./ui.tsx";

const PAGE = 5;
/** Mapas mostrados em "o que mudou"; os outros estão no Histórico. */
const CHANGES = 3;
/** Mapas novos mostrados; os outros estão na Pesquisa. */
const NEW = 3;
type Go = (tab: "calc" | "recs" | "session" | "goal" | "history") => void;

const result = ({ score, lamp }: Target) => `${formatScore(score)} ${LAMP_SHORT[lamp]}`;

export function Today({ player, index, last, recap, onGo }: { player: Player; index: ChartIndex; last: Snapshot | null; recap: SavedRecap | null; onGo: Go }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="today-title">
      <h2 id="today-title">{t.today.title}</h2>
      {recap && <LastSession player={player} recap={recap} />}
      <div className="today">
        <NextRank player={player} onGo={onGo} />
        <SessionNow player={player} onGo={onGo} />
        <Picks player={player} index={index} onGo={onGo} />
        <Changes player={player} last={last} onGo={onGo} />
        <NewCharts player={player} index={index} onGo={onGo} />
      </div>
      <MyGoals player={player} index={index} />
    </section>
  );
}

function Row({ chartID, path, side, meter }: { chartID: string; path: ReactNode; side?: ReactNode; meter?: number }) {
  const chart = useContext(ChartsById).get(chartID);
  if (!chart) return null;
  return (
    <li data-meter={meter}>
      <div>
        <ChartButton chartID={chartID}><ChartName chartID={chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
        {path}
      </div>
      {side && <div className="card-gain">{side}</div>}
    </li>
  );
}
function Path({ from, to }: { from: Target | null; to: Target }) {
  const { t } = useI18n();
  return (
    <p className="path">
      <span className="from">{from ? result(from) : t.common.never}</span>
      <span className="arrow" aria-label={t.common.to}>→</span>
      <span className="need">{result(to)}</span>
    </p>
  );
}

/** O resumo da última sessão, até o jogador o fechar. Se ela continuar, volta a aparecer. */
function LastSession({ player, recap: { ended, session } }: { player: Player; recap: SavedRecap }) {
  const { t, dates } = useI18n();
  const { met } = useContext(GoalsContext);
  const userId = player.data.user.id;
  const [seen, setSeen] = useState(() => readRecapSeen(userId));
  const key = `${session.id}|${ended}`;
  if (seen === key || !session.plays.length || Date.now() - ended > RECAP_WAIT_MS) return null;
  const played = new Set(session.plays.map((p) => p.chartID));
  const goals = met.filter((m) => m.at >= session.startedAt && played.has(m.chartID));
  return (
    <div className="card last-session" id="last-session">
      <div className="last-session-head">
        <div><h3>{t.recap.heading}</h3><p className="hint">{dates.dateTime(session.startedAt)}</p></div>
        <button type="button" className="ghost" onClick={() => { writeRecapSeen(userId, key); setSeen(key); }}>{t.common.close}</button>
      </div>
      {goals.length > 0 && (
        <>
          <h4>{t.today.goalsMet}</h4>
          <ul className="rows">
            {goals.map((m) => <Row key={metKey(m)} chartID={m.chartID} path={<p className="path"><span className="need">✓ {result(m.target)}</span></p>} side={m.gain ? <b>+{formatVf(m.gain)}</b> : null} />)}
          </ul>
        </>
      )}
      <SessionRecap session={session} player={player} />
    </div>
  );
}

/** Músicas que saíram há pouco e que o jogador ainda não jogou, até ele as dar como vistas. */
function NewCharts({ player, index, onGo }: { player: Player; index: ChartIndex; onGo: Go }) {
  const { t } = useI18n();
  const { hidden } = useContext(MarksContext);
  const [seen, setSeen] = useState(readChartsSeen);
  const recent = useMemo(() => recentCharts(index.charts, Date.now()), [index]);
  const { fresh, picks } = useMemo(() => {
    const skip = new Set([...seen, ...hidden, ...player.summary.rated.map((r) => r.pb.chartID)]);
    const fresh = recent.filter((c) => !skip.has(c.chartID));
    const ids = new Set(fresh.map((c) => c.chartID));
    return { fresh, picks: player.recommendations.filter((r) => ids.has(r.chart.chartID)) };
  }, [recent, seen, hidden, player]);
  if (!fresh.length) return null;
  return (
    <div className="card wide">
      <h3>{t.today.newCharts}</h3>
      <p className="big-line">{t.today.newCount(fresh.length, new Set(fresh.map((c) => c.gameID)).size)}</p>
      <p className="hint">{picks.length ? t.today.newGain(picks.length) : t.today.newNone}</p>
      <ul className="rows">
        {picks.slice(0, NEW).map((r) => (
          <Row key={r.chart.chartID} chartID={r.chart.chartID} meter={r.meter} path={<Path from={null} to={r.target} />}
            side={<><b>+{formatVf(r.gain)}</b><Odds probability={r.probability} /></>} />
        ))}
      </ul>
      <p className="row-actions">
        <button type="button" className="link" onClick={() => onGo("calc")}>{t.today.seeSearch}</button>
        <button type="button" className="link" onClick={() => { const ids = recent.map((c) => c.chartID); writeChartsSeen(ids); setSeen(ids); }}>{t.today.markSeen}</button>
      </p>
    </div>
  );
}

function NextRank({ player: { summary, recommendations }, onGo }: { player: Player; onGo: Go }) {
  const { t } = useI18n();
  const milestones = nextMilestones(summary.total);
  const next = milestones[0];
  // A seguir a uma meta intermédia, diz também quanto falta para o grau.
  const grade = next && !next.label ? milestones[1] : undefined;
  const plan = useMemo(() => next && planMilestone(summary, recommendations.filter((r) => r.meter <= 4), next.total), [summary, recommendations, next?.total]);
  return (
    <div className="card">
      <h3>{t.today.rank}</h3>
      {next && plan ? (
        <>
          <p className="big-line"><b>{formatVf(next.total - summary.total)}</b> {t.today.toReach(next.label ?? formatVf(next.total))}</p>
          <p className="hint">{plan.reached ? t.today.plan(plan.steps.length) : t.today.noPlan(formatVf(plan.total))}</p>
          {grade && <p className="hint">{t.today.grade(grade.label!, formatVf(grade.total), formatVf(grade.total - summary.total))}</p>}
        </>
      ) : <p className="hint">{t.today.top}</p>}
      <button type="button" className="link" onClick={() => onGo("goal")}>{t.today.seeRank}</button>
    </div>
  );
}

function SessionNow({ player, onGo }: { player: Player; onGo: Go }) {
  const { t } = useI18n();
  const { hidden } = useContext(MarksContext);
  const charts = useContext(ChartsById);
  const [items] = useState(() => readSession(player.data.user.id));
  const pbs = new Map(player.summary.rated.map((r) => [r.pb.chartID, r.pb.scoreData]));
  const rows = (items ?? []).filter((i) => charts.has(i.chartID) && !hidden.has(i.chartID))
    .map((i) => { const pb = pbs.get(i.chartID); return { ...i, pb, done: i.done || !!(i.target && pb && reaches(pb, i.target)) }; });
  const next = rows.find((r) => !r.done);
  return (
    <div className="card">
      <h3>{t.session.title}</h3>
      {rows.length === 0 ? <p className="hint">{t.today.noSession}</p> : (
        <>
          <p className="big-line">{t.session.done(rows.length - rows.filter((r) => !r.done).length, rows.length)}</p>
          {next && (
            <>
              <p className="hint">{t.today.nextUp}</p>
              <ul className="rows"><Row chartID={next.chartID} path={next.target
                ? <Path from={next.pb ?? null} to={next.target} />
                : <p className="path"><span className="from">{next.pb ? result(next.pb) : t.common.never}</span></p>} /></ul>
            </>
          )}
        </>
      )}
      <button type="button" className="link" onClick={() => onGo("session")}>{rows.length ? t.today.openSession : t.today.makeSession}</button>
    </div>
  );
}

function Picks({ player, index, onGo }: { player: Player; index: ChartIndex; onGo: Go }) {
  const { t } = useI18n();
  const { goals } = useContext(GoalsContext);
  // Os que já têm um objetivo do jogador aparecem mais abaixo.
  const picks = useMemo(() => pickToday(player.recommendations, new Set(Object.keys(goals).filter((id) => goals[id]!.target))), [player, goals]);
  return (
    <div className="card">
      <h3>{t.today.picks}</h3>
      {!picks.length && <p className="hint">{t.recs.none}</p>}
      <ul className="rows">
        {picks.map((r) => (
          <Row key={r.chart.chartID} chartID={r.chart.chartID} meter={r.meter} path={<><Path from={r.current?.pb.scoreData ?? null} to={r.target} /><WhyChart rec={r} player={player} index={index} /></>}
            side={<><b>+{formatVf(r.gain)}</b><Odds probability={r.probability} /></>} />
        ))}
      </ul>
      <button type="button" className="link" onClick={() => onGo("recs")}>{t.today.seeAll}</button>
    </div>
  );
}

function Changes({ player: { summary }, last, onGo }: { player: Player; last: Snapshot | null; onGo: Go }) {
  const { t, dates } = useI18n();
  const changes = useMemo(() => changesSince(last, summary), [last, summary]);
  return (
    <div className="card">
      <h3>{changes ? t.today.since(dates.date(changes.since)) : t.today.sinceLast}</h3>
      {!changes ? <p className="hint">{t.today.firstVisit}</p> : !changes.improved.length ? <p className="hint">{t.today.noChange}</p> : (
        <>
          <p className="big-line">{changes.gain !== 0 && <><b>{changes.gain > 0 ? "+" : "−"}{formatVf(Math.abs(changes.gain))}</b> VF · </>}{t.today.improved(changes.improved.length, changes.fresh)}</p>
          <ul className="rows">
            {changes.improved.slice(0, CHANGES).map(({ current, before }) => (
              <li key={current.pb.chartID}>
                <div>
                  <ChartButton chartID={current.pb.chartID}><ChartName chartID={current.pb.chartID} title={current.song.title} difficulty={current.chart.difficulty} level={current.chart.levelNum} /></ChartButton>
                  <Path from={before} to={current.pb.scoreData} />
                </div>
                <div className="card-gain"><small>VF {formatVf(current.vf)}</small></div>
              </li>
            ))}
          </ul>
        </>
      )}
      <button type="button" className="link" onClick={() => onGo("history")}>{t.today.seeHistory}</button>
    </div>
  );
}

/** Os objetivos que o jogador guardou: por cumprir e cumpridos. */
function MyGoals({ player, index }: { player: Player; index: ChartIndex }) {
  const { t, dates } = useI18n();
  const { goals, met, choose } = useContext(GoalsContext);
  const charts = useContext(ChartsById);
  const [view, setView] = useState<"open" | "met">("open");
  const [count, setCount] = useState(PAGE);
  const open = useMemo(() => Object.entries(goals).sort((a, b) => b[1].at - a[1].at).flatMap(([id, { target }]) => {
    const chart = target && charts.get(id);
    if (!target || !chart) return [];
    const goal = evaluateGoal(chart, target.score, target.lamp, player.summary, index, player.model, player.samples);
    return goal.alreadyDone ? [] : [{ id, chart, target, goal }];
  }), [goals, charts, player, index]);
  const rated = useMemo(() => new Map(player.summary.rated.map((r) => [r.pb.chartID, r])), [player]);
  const done = met.flatMap((m) => { const r = rated.get(m.chartID); return r ? [{ m, r }] : []; });
  const total = view === "open" ? open.length : done.length;
  const show = (next: typeof view) => { setView(next); setCount(PAGE); };
  return (
    <div className="group my-goals">
      <h3>{t.today.goals}</h3>
      <div className="choices" role="group" aria-label={t.common.list}>
        <button type="button" aria-pressed={view === "open"} onClick={() => show("open")}>{t.today.open} <b>{open.length}</b></button>
        <button type="button" aria-pressed={view === "met"} onClick={() => show("met")}>{t.today.met} <b>{done.length}</b></button>
      </div>
      {!total && <Notice>{view === "open" ? t.today.noGoals : t.today.noMet}</Notice>}
      <ul className="rows">
        {view === "open" ? open.slice(0, count).map(({ id, target, goal }) => (
          <Row key={id} chartID={id} meter={goal.meter ?? undefined}
            path={<><Path from={goal.current?.pb.scoreData ?? null} to={target} />
              <p className="row-actions"><button type="button" className="link" onClick={() => choose(id, null)}>{t.common.remove}</button></p></>}
            side={<>{goal.gain > 0 && <b>+{formatVf(goal.gain)}</b>}{goal.probability !== null ? <Odds probability={goal.probability} /> : <small>{t.common.noEstimate}</small>}</>} />
        )) : done.slice(0, count).map(({ m, r }) => (
          <li key={`${m.chartID}|${m.target.score}|${m.target.lamp}`}>
            <div>
              <ChartButton chartID={m.chartID}><ChartName chartID={m.chartID} title={r.song.title} difficulty={r.chart.difficulty} level={r.chart.levelNum} /></ChartButton>
              <p className="path"><span className="need">✓ {result(m.target)}</span>{result(m) !== result(m.target) && <span className="from">{t.today.with(result(m))}</span>}</p>
              <p className="hint">{dates.date(m.at)}</p>
            </div>
            <div className="card-gain">{m.gain === null ? <small>{t.today.unknownGain}</small> : m.gain > 0 ? <b>+{formatVf(m.gain)}</b> : <small>{t.goalTable.noGain}</small>}</div>
          </li>
        ))}
      </ul>
      {total > count && <button type="button" className="ghost" onClick={() => setCount(count + 10)}>{t.common.more(total - count)}</button>}
      {view === "met" && done.length > 0 && <p className="hint">{t.today.metHint}</p>}
    </div>
  );
}
