import { useContext, useMemo } from "react";
import { useI18n } from "../i18n/index.tsx";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import type { ChartIndex } from "../lib/model.ts";
import { findNearly } from "../lib/nearly.ts";
import type { NearMiss } from "../lib/nearly.ts";
import type { Player } from "../lib/player.ts";
import { gradeOf } from "../lib/volforce.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { MarksContext, StarButton } from "./marks.tsx";
import { ChartName, Notice, Odds } from "./ui.tsx";

export function NearlyList({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const { hidden } = useContext(MarksContext);
  const { score, clear } = useMemo(() => findNearly(player, index, hidden), [player, index, hidden]);
  if (!score.length && !clear.length) {
    return <Notice>{t.nearly.none}</Notice>;
  }
  return (
    <>
      <List title={t.nearly.score} hint={t.nearly.scoreHint} items={score} />
      <List title={t.nearly.clear} hint={t.nearly.clearHint} items={clear} />
    </>
  );
}

function List({ title, hint, items }: { title: string; hint: string; items: NearMiss[] }) {
  const { t } = useI18n();
  if (!items.length) return null;
  return (
    <div className="group">
      <h3>{title} ({items.length})</h3>
      <p className="hint">{hint}</p>
      <ul className="rows">
        {items.map(({ chart, current, goal, missing }) => (
          <li key={chart.chartID} data-meter={goal.meter ?? undefined}>
            <div>
              <ChartButton chartID={chart.chartID}><ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
              <p className="path">
                <span className="from">{formatScore(current.pb.scoreData.score)} {LAMP_SHORT[current.pb.scoreData.lamp]}</span>
                <span className="arrow" aria-label={t.common.to}>→</span>
                <span className="need">{missing ? t.nearly.missing(formatScore(missing), gradeOf(goal.score)) : LAMP_SHORT[goal.lamp]}</span>
              </p>
            </div>
            <StarButton chartID={chart.chartID} />
            <div className="card-gain"><b>+{formatVf(goal.gain)}</b>{goal.probability !== null && <Odds probability={goal.probability} />}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}
