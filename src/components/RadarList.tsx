import { useContext, useMemo, useState } from "react";
import { CHARTS_PAGE, RADAR_LEVEL_REACH } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { formatScore, LAMP_SHORT, SKILL_LABELS } from "../lib/format.ts";
import { arrangeRadarGoals, radarGoals, RADAR_SORTS } from "../lib/gameRadar.ts";
import type { RadarFilter, RadarGoal, RadarSort } from "../lib/gameRadar.ts";
import { evaluateGoal } from "../lib/goal.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { warmupBase } from "../lib/session.ts";
import type { Radar } from "../lib/types.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { MarksContext } from "./marks.tsx";
import { ChartName, Notice, Odds } from "./ui.tsx";

/** "mine" são os mapas até ao nível do jogador; "" são todos. */
type Level = "mine" | "" | number;

/** Todos os mapas que sobem um atributo do radar, com o que cada um dava. */
export function RadarList({ skill, countEx, player, index }: { skill: keyof Radar; countEx: boolean; player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const { hidden } = useContext(MarksContext);
  const [level, setLevel] = useState<Level>("mine");
  const [played, setPlayed] = useState<RadarFilter["played"]>("");
  const [sort, setSort] = useState<RadarSort>("gain");
  const [shown, setShown] = useState(10);
  const { model, summary, radar } = player;
  const goals = useMemo(() => (model
    ? radarGoals(skill, countEx ? radar.withEx : radar.withoutEx, summary.rated, index, model, countEx).filter((g) => !hidden.has(g.chart.chartID))
    : []), [skill, countEx, player, index, hidden]);
  const levels = useMemo(() => [...new Set(goals.map((g) => Math.floor(g.chart.levelNum)))].sort((a, b) => b - a), [goals]);
  const top = useMemo(() => warmupBase(player, index) + RADAR_LEVEL_REACH, [player, index]);
  const list = useMemo(
    () => arrangeRadarGoals(goals, { level: typeof level === "number" ? level : null, top: level === "mine" ? top : null, played }, sort, index),
    [goals, level, played, sort, top, index],
  );
  if (!goals.length) return null;
  const change = <T,>(set: (value: T) => void) => (value: T) => { set(value); setShown(10); };
  return (
    <>
      <h3 className="sources-title">{t.skills.raise(SKILL_LABELS[skill])}</h3>
      <p className="hint">{t.skills.raiseHint}</p>
      <div className="filters radar-filters">
        <label>{t.recs.level}
          <select value={level} onChange={(e) => change(setLevel)(e.target.value === "mine" || !e.target.value ? e.target.value as Level : Number(e.target.value))}>
            <option value="mine">{t.skills.atLevel}</option>
            <option value="">{t.common.all}</option>
            {levels.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label>{t.recs.playedFilter}
          <select value={played} onChange={(e) => change(setPlayed)(e.target.value as RadarFilter["played"])}>
            <option value="">{t.common.all}</option>
            <option value="new">{t.recs.unplayed}</option>
            <option value="played">{t.recs.played}</option>
          </select>
        </label>
        <label>{t.history.sort}
          <select value={sort} onChange={(e) => change(setSort)(e.target.value as RadarSort)}>
            {RADAR_SORTS.map((s) => <option key={s} value={s}>{s === "gain" ? t.recs.sorts.gain : t.calc.sorts[s]}</option>)}
          </select>
        </label>
      </div>
      <p className="hint" role="status">{t.calc.count(list.length)}</p>
      {!list.length && <Notice>{t.recs.noMatch}</Notice>}
      <ol className="results">
        {list.slice(0, shown).map((goal) => <Row key={goal.chart.chartID} goal={goal} player={player} index={index} />)}
      </ol>
      {list.length > shown && <button type="button" className="more ghost" onClick={() => setShown(shown + CHARTS_PAGE)}>{t.common.more(list.length - shown)}</button>}
    </>
  );
}

function Row({ goal: { chart, current, score, gain, worth }, player, index }: { goal: RadarGoal; player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  // Só para os mapas à vista: calculá-lo para todos demorava quase um segundo.
  const { probability } = useMemo(() => evaluateGoal(chart, score, "CLEAR", player.summary, index, player.model, player.samples), [chart, score, player, index]);
  return (
    <li className="source">
      <div>
        <ChartButton chartID={chart.chartID}><ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
        <p className="hint">{current ? `${formatScore(current.pb.scoreData.score)} ${LAMP_SHORT[current.pb.scoreData.lamp]}` : t.common.never} → {formatScore(score)}</p>
      </div>
      <span className="nums">
        <b>+{gain.toFixed(2)}</b> <small>{t.skills.worth(worth.toFixed(2))}</small>
        {probability === null ? <small>{t.common.noEstimate}</small> : <Odds probability={probability} />}
      </span>
    </li>
  );
}
