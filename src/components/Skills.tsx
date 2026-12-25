import { useContext, useMemo, useState } from "react";
import { MIN_SKILL_PBS } from "../config.ts";
import { rich, useI18n } from "../i18n/index.tsx";
import type { Messages } from "../i18n/index.tsx";
import { formatScore, LAMP_SHORT, SKILL_LABELS } from "../lib/format.ts";
import { GAME_RADAR_MAX, radarGoals } from "../lib/gameRadar.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { relativeSkills, skillStrength } from "../lib/skills.ts";
import { readStrengthShown, writeStrengthShown } from "../lib/storage.ts";
import { RADAR_KEYS } from "../lib/types.ts";
import type { Radar } from "../lib/types.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { MarksContext } from "./marks.tsx";
import { Training } from "./Training.tsx";
import { RadarChart } from "./RadarChart.tsx";
import { ChartName, Notice } from "./ui.tsx";

/** Abaixo disto a diferença é pequena demais para lhe chamar forte ou fraca. */
const NEUTRAL = 0.03;
const byKey = <T,>(value: (key: keyof Radar, k: number) => T) =>
  Object.fromEntries(RADAR_KEYS.map((key, k) => [key, value(key, k)])) as Record<keyof Radar, T>;

export function Skills({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const [view, setView] = useState<"game" | "relative" | "train">("game");
  return (
    <section aria-labelledby="skills-title">
      <h2 id="skills-title">{t.skills.title}</h2>
      <div className="choices" role="group" aria-label={t.skills.kind}>
        <button type="button" aria-pressed={view === "game"} onClick={() => setView("game")}>{t.skills.game}</button>
        <button type="button" aria-pressed={view === "relative"} onClick={() => setView("relative")}>{t.skills.relative}</button>
        <button type="button" aria-pressed={view === "train"} onClick={() => setView("train")}>{t.skills.train}</button>
      </div>
      {view === "game" && <GameRadarView player={player} index={index} />}
      {view === "relative" && <RelativeView player={player} />}
      {view === "train" && <Training player={player} index={index} />}
    </section>
  );
}

function GameRadarView({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const { hidden } = useContext(MarksContext);
  const [countEx, setCountEx] = useState(true);
  const { values, sources } = countEx ? player.radar.withEx : player.radar.withoutEx;
  const ranked = [...RADAR_KEYS].sort((a, b) => values[b] - values[a]);
  const [open, setOpen] = useState<keyof Radar>(ranked[0]!);
  const goals = useMemo(() => (player.model
    ? radarGoals(open, countEx ? player.radar.withEx : player.radar.withoutEx, player.summary.rated, index, player.model, countEx)
      .filter((g) => !hidden.has(g.chart.chartID)).slice(0, 10)
    : []), [open, countEx, player, index, hidden]);
  return (
    <>
      <div className="skills">
        <RadarChart
          shape={byKey((k) => values[k] / GAME_RADAR_MAX)} values={byKey((k) => values[k].toFixed(2))}
          description={t.skills.radar(ranked.map((k) => `${SKILL_LABELS[k]} ${values[k].toFixed(2)}`).join("; "))}
        />
        <div>
          <p className="verdict">{t.skills.uses(player.summary.rated.length)}</p>
          <label className="check">
            <input type="checkbox" checked={countEx} onChange={(e) => setCountEx(e.target.checked)} />
            <span>{t.skills.critical} <small>{t.skills.criticalHint}</small></span>
          </label>
          <ul className="skill-list">
            {ranked.map((key) => (
              <li key={key}>
                <button type="button" aria-pressed={open === key} onClick={() => setOpen(key)}><b>{SKILL_LABELS[key]}</b> <small>{t.skills.about[key]}</small></button>
                <span>{values[key].toFixed(2)}</span>
              </li>
            ))}
          </ul>
          <p className="hint">
            {rich(t.skills.estimate, (label) => <a href="https://note.com/takumario66/n/nccf9239a98ee" target="_blank" rel="noreferrer">{label}</a>)}
          </p>
        </div>
      </div>
      <p className="hint">{t.skills.pick}</p>
      {goals.length > 0 && (
        <>
          <h3 className="sources-title">{t.skills.raise(SKILL_LABELS[open])}</h3>
          <p className="hint">{t.skills.raiseHint}</p>
          <ol className="results">
            {goals.map(({ chart, current, score, gain }) => (
              <li key={chart.chartID} className="source">
                <div>
                  <ChartButton chartID={chart.chartID}><ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
                  <p className="hint">{current ? `${formatScore(current.pb.scoreData.score)} ${LAMP_SHORT[current.pb.scoreData.lamp]}` : t.common.never} → {formatScore(score)}</p>
                </div>
                <span className="nums"><b>+{gain.toFixed(2)}</b></span>
              </li>
            ))}
          </ol>
        </>
      )}
      <h3 className="sources-title">{t.skills.sources(SKILL_LABELS[open])}</h3>
      <ol className="results">
        {sources[open].slice(0, 10).map(({ rated: { pb, chart, song }, points }) => (
          <li key={pb.chartID} className="source">
            <ChartButton chartID={pb.chartID}><ChartName chartID={pb.chartID} title={song.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
            <span className="nums">{formatScore(pb.scoreData.score)} · <b>{(points / 100).toFixed(2)}</b></span>
          </li>
        ))}
      </ol>
    </>
  );
}

function RelativeView({ player }: { player: Player }) {
  const { t } = useI18n();
  const [bars, setBars] = useState(readStrengthShown);
  const show = (on: boolean) => { setBars(on); writeStrengthShown(on); };
  const fit = player.model?.skills;
  if (!fit) {
    return (
      <Notice>{t.skills.needMore(MIN_SKILL_PBS, player.model?.count ?? 0)}</Notice>
    );
  }
  const values = relativeSkills(fit);
  const ranked = RADAR_KEYS.map((key, k) => ({ key, value: values[k]! })).sort((a, b) => b.value - a.value);
  const scale = Math.max(0.15, ...values.map(Math.abs));
  const shape = byKey((_, k) => 0.5 + 0.42 * (values[k]! / scale));
  const strong = ranked.slice(0, 2).filter((s) => s.value > NEUTRAL);
  const weak = ranked[5]!;
  return (
      <div className="skills">
        <RadarChart
          shape={shape} reference={byKey(() => 0.5)}
          description={t.skills.relativeAlt(ranked.map((s) => `${SKILL_LABELS[s.key]} ${describe(s.value, t)}`).join("; "))}
        />
        <div>
          <p className="verdict">
            {rich((strong[0] ? t.skills.strong(SKILL_LABELS[strong[0].key], strong[1] && SKILL_LABELS[strong[1].key]) : t.skills.flat)
              + (weak.value < -NEUTRAL ? t.skills.weak(SKILL_LABELS[weak.key]) : "") + t.skills.end)}
          </p>
          <div className="choices" role="group" aria-label={t.skills.showAs}>
            <button type="button" aria-pressed={!bars} onClick={() => show(false)}>{t.skills.asError}</button>
            <button type="button" aria-pressed={bars} onClick={() => show(true)}>{t.skills.asStrength}</button>
          </div>
          <ul className="skill-list">
            {ranked.map(({ key, value }) => (
              <li key={key}>
                <span><b>{SKILL_LABELS[key]}</b> <small>{t.skills.about[key]}</small></span>
                <span className={value > NEUTRAL ? "up" : value < -NEUTRAL ? "down" : ""}>{bars ? <b>{skillStrength(value)}</b> : describe(value, t)}</span>
                {bars && <i className="strength" aria-hidden="true"><i style={{ width: `${skillStrength(value)}%` }} className={value > NEUTRAL ? "up" : value < -NEUTRAL ? "down" : ""} /></i>}
              </li>
            ))}
          </ul>
          {bars && <p className="hint">{t.skills.strengthHint}</p>}
          <p className="hint">
            {t.skills.relativeHint}
          </p>
        </div>
      </div>
  );
}

function describe(value: number, t: Messages): string {
  if (Math.abs(value) <= NEUTRAL) return t.skills.average;
  return value > 0 ? t.skills.less(Math.round((1 - Math.exp(-value)) * 100)) : t.skills.moreError(Math.round((Math.exp(-value) - 1) * 100));
}
