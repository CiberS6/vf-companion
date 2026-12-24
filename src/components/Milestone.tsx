import { useMemo, useState } from "react";
import { formatChance, rich, useI18n } from "../i18n/index.tsx";
import { MILESTONE_MAX } from "../config.ts";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import { nextMilestones, planMilestone } from "../lib/milestone.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import type { Meter } from "../lib/recommend.ts";
import { B50_SIZE } from "../lib/volforce.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { Progress } from "./Progress.tsx";
import { difficultyOf, meterRange } from "../lib/recommend.ts";
import { ChartName, DifficultyGauge, Notice } from "./ui.tsx";

type Played = "all" | "new" | "played";

export function Rank({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const [view, setView] = useState<"next" | "levels">("next");
  return (
    <section aria-labelledby="goal-title">
      <h2 id="goal-title">{view === "next" ? t.rank.title : t.progress.title}</h2>
      <div className="choices views" role="group" aria-label={t.common.list}>
        <button type="button" aria-pressed={view === "next"} onClick={() => setView("next")}>{t.rank.nextView}</button>
        <button type="button" aria-pressed={view === "levels"} onClick={() => setView("levels")}>{t.rank.progressView}</button>
      </div>
      {/* Fica montado, para não perder os mapas tirados. */}
      <div hidden={view !== "next"}><Milestone player={player} /></div>
      {view === "levels" && <Progress player={player} index={index} />}
    </section>
  );
}

function Milestone({ player }: { player: Player }) {
  const { t } = useI18n();
  const { summary, recommendations } = player;
  const milestones = useMemo(() => nextMilestones(summary.total), [summary]);
  const [choice, setChoice] = useState(0);
  const [custom, setCustom] = useState((Math.floor(summary.total * 10 + 1) / 10).toFixed(1));
  const [maxMeter, setMaxMeter] = useState<Meter>(4);
  const [played, setPlayed] = useState<Played>("all");
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());

  const isCustom = choice >= milestones.length;
  const typed = Number(custom.trim().replace(",", "."));
  const target = isCustom ? (custom.trim() && Number.isFinite(typed) ? typed : NaN) : milestones[choice]!.total;
  const valid = target > summary.total && target <= MILESTONE_MAX;
  const plan = useMemo(() => {
    if (!valid) return null;
    const pool = recommendations.filter((r) => r.meter <= maxMeter && !skipped.has(r.chart.chartID) &&
      (played === "all" || (played === "new") === (r.current === null)));
    return planMilestone(summary, pool, target);
  }, [valid, recommendations, maxMeter, skipped, played, summary, target]);

  return (
    <>
      <div className="choices" role="group" aria-label={t.rank.goal}>
        {milestones.map((m, i) => (
          <button type="button" key={m.total} aria-pressed={choice === i} onClick={() => setChoice(i)}>{m.label ?? t.rank.step} <b>{formatVf(m.total)}</b></button>
        ))}
        <button type="button" aria-pressed={isCustom} onClick={() => setChoice(milestones.length)}>{t.rank.other}</button>
      </div>
      <div className="filters">
        {isCustom && <label>{t.rank.target}<input inputMode="decimal" value={custom} aria-invalid={!valid} onChange={(e) => setCustom(e.target.value)} /></label>}
        <label>{t.rank.max}
          <select value={maxMeter} onChange={(e) => setMaxMeter(Number(e.target.value) as Meter)}>
            {([1, 2, 3, 4, 5] as const).map((m) => <option key={m} value={m}>{t.meters[m]} (≤ {meterRange(m)[1].toFixed(1)})</option>)}
          </select>
        </label>
        <label>{t.rank.charts}
          <select value={played} onChange={(e) => setPlayed(e.target.value as Played)}>
            <option value="all">{t.common.all}</option><option value="played">{t.recs.played}</option><option value="new">{t.recs.unplayed}</option>
          </select>
        </label>
      </div>
      {!plan ? <Notice>{t.rank.invalid(formatVf(summary.total))}</Notice> : (
        <>
          <dl className="stats milestone">
            <div><dt>{t.rank.left}</dt><dd className="big">{formatVf(target - summary.total)}</dd></div>
            <div><dt>{t.rank.average}</dt><dd>{formatVf(summary.total / B50_SIZE)} → {formatVf(target / B50_SIZE)}</dd></div>
            <div><dt>{plan.reached ? t.rank.todo : t.rank.possible}</dt><dd>{plan.steps.length}</dd></div>
          </dl>
          {!plan.reached && (
            <Notice>
              {rich(t.rank.short(formatVf(plan.total), formatVf(target - plan.total)))}{" "}
              {maxMeter < 5 || played !== "all" ? t.rank.widen : t.rank.playMore}
            </Notice>
          )}
          {plan.steps.length > 0 && (
            <>
              <p className="hint">
                {t.rank.planHint}
              </p>
              <ol className="plan">
                {plan.steps.map(({ rec, gain, totalAfter }, i) => (
                  <li key={rec.chart.chartID}>
                    <span className="pos">{i + 1}</span>
                    <div>
                      <ChartButton chartID={rec.chart.chartID}><ChartName chartID={rec.chart.chartID} title={rec.chart.title} difficulty={rec.chart.difficulty} level={rec.chart.levelNum} /></ChartButton>
                      <p className="path">
                        <span className="from">{rec.current ? `${formatScore(rec.current.pb.scoreData.score)} ${LAMP_SHORT[rec.current.pb.scoreData.lamp]}` : t.common.never}</span>
                        <span className="arrow" aria-label={t.common.to}>→</span>
                        <span><span className={rec.needsScore ? "need" : "keep"}>{formatScore(rec.target.score)}</span> <i className={rec.needsLamp ? "need" : "keep"}>{LAMP_SHORT[rec.target.lamp]}</i></span>
                      </p>
                      <p className="plan-foot"><DifficultyGauge difficulty={difficultyOf(rec.probability)} /> <span className="hint">{formatChance(rec.probability, t)}</span>
                        <button type="button" className="link" onClick={() => setSkipped(new Set(skipped).add(rec.chart.chartID))}>{t.common.remove}</button></p>
                    </div>
                    <div className="card-gain"><b>+{formatVf(gain)}</b><small>{formatVf(totalAfter)}</small></div>
                  </li>
                ))}
              </ol>
            </>
          )}
          {skipped.size > 0 && <button type="button" className="ghost" onClick={() => setSkipped(new Set())}>{t.rank.restore(skipped.size)}</button>}
        </>
      )}
    </>
  );
}
