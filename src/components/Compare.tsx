import { useContext, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { rich, useI18n } from "../i18n/index.tsx";
import { errorKind, loadPlayer, PlayerError } from "../lib/api.ts";
import type { ApiErrorKind } from "../lib/api.ts";
import { comparePlayers } from "../lib/compare.ts";
import type { Duel } from "../lib/compare.ts";
import { formatScore, formatVf, LAMP_SHORT, SKILL_LABELS } from "../lib/format.ts";
import { GAME_RADAR_MAX } from "../lib/gameRadar.ts";
import type { ChartIndex } from "../lib/model.ts";
import { analyzePlayer } from "../lib/player.ts";
import type { Player } from "../lib/player.ts";
import { readRival, writeRival } from "../lib/storage.ts";
import { RADAR_KEYS } from "../lib/types.ts";
import type { PB, Radar } from "../lib/types.ts";
import { volforceClass } from "../lib/volforce.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { Group } from "./Group.tsx";
import { MarksContext } from "./marks.tsx";
import { RadarChart } from "./RadarChart.tsx";
import { ChartName, Notice, Odds } from "./ui.tsx";

const PAGE = 15;
const result = ({ scoreData: { score, lamp } }: PB) => `${formatScore(score)} ${LAMP_SHORT[lamp]}`;
const scaled = (r: Radar) => Object.fromEntries(RADAR_KEYS.map((k) => [k, r[k] / GAME_RADAR_MAX])) as unknown as Radar;

export function Compare({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const [view, setView] = useState<"duel" | "group">("duel");
  const [name, setName] = useState(() => { const saved = readRival(); return saved.toLowerCase() === player.data.user.username.toLowerCase() ? "" : saved; });
  const [other, setOther] = useState<Player | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ kind: ApiErrorKind | "self"; name: string } | null>(null);

  const compare = async (wanted: string) => {
    if (!wanted) return;
    if (wanted.toLowerCase() === player.data.user.username.toLowerCase()) { setError({ kind: "self", name: wanted }); return; }
    setBusy(true);
    setError(null);
    try {
      const loaded = analyzePlayer(await loadPlayer(wanted), index);
      setOther(loaded);
      setName(loaded.data.user.username);
      writeRival(loaded.data.user.username);
    } catch (err) {
      if (!(err instanceof PlayerError)) console.error(err);
      setOther(null);
      setError({ kind: errorKind(err), name: wanted });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="compare-title">
      <h2 id="compare-title">{t.compare.title}</h2>
      <div className="choices views" role="group" aria-label={t.common.list}>
        <button type="button" aria-pressed={view === "duel"} onClick={() => setView("duel")}>{t.compare.duel}</button>
        <button type="button" aria-pressed={view === "group"} onClick={() => setView("group")}>{t.compare.group}</button>
      </div>
      {view === "group" && <Group player={player} onCompare={(friend) => { setName(friend); setView("duel"); void compare(friend); }} />}
      <div hidden={view !== "duel"}>
      <form className="rival-form" onSubmit={(e: FormEvent) => { e.preventDefault(); void compare(name.trim()); }}>
        <label htmlFor="rival" className="sr-only">{t.compare.other}</label>
        <input id="rival" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.app.name} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        <button type="submit" className="ghost" disabled={busy || !name.trim()}>{busy ? t.app.reading : t.compare.button}</button>
      </form>
      {error && <Notice tone="error">{error.kind === "self" ? t.compare.someoneElse : t.errors[error.kind](error.name)}</Notice>}
      {!other && !error && <p className="hint">{t.compare.intro}</p>}
      {other && <Result key={other.data.user.id} me={player} other={other} index={index} />}
      </div>
    </section>
  );
}

function Result({ me, other, index }: { me: Player; other: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const { hidden } = useContext(MarksContext);
  const { ahead, behind, tied, steals } = useMemo(() => comparePlayers(me, other, index, hidden), [me, other, index, hidden]);
  const [view, setView] = useState<"steals" | "behind" | "ahead">(steals.length ? "steals" : "behind");
  const [count, setCount] = useState(PAGE);
  const shared = ahead.length + behind.length + tied;
  const mine = me.data.user.username;
  const theirs = other.data.user.username;
  const show = (next: typeof view) => { setView(next); setCount(PAGE); };
  const total = { steals, behind, ahead }[view].length;
  const cls = (p: Player) => { const c = volforceClass(p.summary.total); return `${c.name} ${c.tier}`; };

  return (
    <>
      <div className="skills versus">
        <RadarChart shape={scaled(me.radar.withEx.values)} rival={scaled(other.radar.withEx.values)}
          description={t.compare.radars(mine, theirs)} />
        <table>
          <thead><tr><td /><th scope="col"><i className="key" />{mine}</th><th scope="col"><i className="key rival" />{theirs}</th></tr></thead>
          <tbody>
            <tr><th scope="row">{t.compare.volforce}</th><td>{formatVf(me.summary.total)}</td><td>{formatVf(other.summary.total)}</td></tr>
            <tr><th scope="row">{t.compare.cls}</th><td>{cls(me)}</td><td>{cls(other)}</td></tr>
            <tr><th scope="row">{t.compare.floor}</th><td>{formatVf(me.summary.floor)}</td><td>{formatVf(other.summary.floor)}</td></tr>
            {RADAR_KEYS.map((k) => (
              <tr key={k}><th scope="row">{SKILL_LABELS[k]}</th><td>{me.radar.withEx.values[k].toFixed(2)}</td><td>{other.radar.withEx.values[k].toFixed(2)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="verdict">
        {shared ? rich(t.compare.result(shared, mine, ahead.length, theirs, behind.length, tied)) : t.compare.nothing}
      </p>
      <div className="choices" role="group" aria-label={t.common.list}>
        <button type="button" aria-pressed={view === "steals"} onClick={() => show("steals")}>{t.compare.steals} <b>{steals.length}</b></button>
        <button type="button" aria-pressed={view === "behind"} onClick={() => show("behind")}>{t.compare.ahead(theirs)} <b>{behind.length}</b></button>
        <button type="button" aria-pressed={view === "ahead"} onClick={() => show("ahead")}>{t.compare.ahead(mine)} <b>{ahead.length}</b></button>
      </div>
      {view === "steals" && <p className="hint">{t.compare.stealsHint(theirs, mine)}</p>}
      {!total && <Notice>{t.compare.empty}</Notice>}
      <ul className="rows">
        {view === "steals" && steals.slice(0, count).map(({ chart, mine: own, theirs: their, goal }) => (
          <li key={chart.chartID} data-meter={goal.meter ?? undefined}>
            <div>
              <ChartButton chartID={chart.chartID}><ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
              <p className="path"><span className="from">{own ? result(own.pb) : t.common.never}</span><span className="arrow" aria-label={t.common.to}>→</span><span className="need">{result(their.pb)}</span></p>
            </div>
            <div className="card-gain"><b>+{formatVf(goal.gain)}</b>{goal.probability === null ? <small>{t.common.noEstimate}</small> : <Odds probability={goal.probability} />}</div>
          </li>
        ))}
        {view !== "steals" && (view === "behind" ? behind : ahead).slice(0, count).map((d) => <DuelRow key={d.mine.pb.chartID} duel={d} me={mine} other={theirs} index={index} />)}
      </ul>
      {total > count && <button type="button" className="ghost" onClick={() => setCount(count + PAGE)}>{t.common.more(total - count)}</button>}
    </>
  );
}

function DuelRow({ duel: { mine, theirs }, me, other, index }: { duel: Duel; me: string; other: string; index: ChartIndex }) {
  const name = <ChartName chartID={mine.pb.chartID} title={mine.song.title} difficulty={mine.chart.difficulty} level={mine.chart.levelNum} />;
  const diff = mine.vf - theirs.vf;
  return (
    <li>
      <div>
        {index.features.has(mine.pb.chartID) ? <ChartButton chartID={mine.pb.chartID}>{name}</ChartButton> : name}
        <p className="path"><span><span className="from">{me}</span> {result(mine.pb)}</span><span><span className="from">{other}</span> {result(theirs.pb)}</span></p>
      </div>
      <div className="card-gain"><small>VF</small> {diff > 0 ? "+" : diff < 0 ? "−" : ""}{formatVf(Math.abs(diff))}</div>
    </li>
  );
}
