import { useContext, useMemo, useState } from "react";
import { useI18n } from "../i18n/index.tsx";
import { findForgotten } from "../lib/forgotten.ts";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { MarksContext, StarButton } from "./marks.tsx";
import { ChartName, Notice, Odds } from "./ui.tsx";

const PAGE = 15;

export function ForgottenList({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const { hidden } = useContext(MarksContext);
  const [count, setCount] = useState(PAGE);
  const items = useMemo(() => findForgotten(player, index, hidden), [player, index, hidden]);
  if (!items.length) return <Notice>{t.forgotten.none}</Notice>;
  return (
    <>
      <p className="hint">{t.forgotten.hint}</p>
      <ul className="rows">
        {items.slice(0, count).map(({ chart, current: { pb }, goal, days }) => (
          <li key={chart.chartID} data-meter={goal.meter ?? undefined}>
            <div>
              <ChartButton chartID={chart.chartID}><ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
              <p className="path">
                <span className="from">{formatScore(pb.scoreData.score)} {LAMP_SHORT[pb.scoreData.lamp]}</span>
                <span className="arrow" aria-label={t.common.to}>→</span>
                <span className="need">{formatScore(goal.score)} {LAMP_SHORT[goal.lamp]}</span>
              </p>
              <p className="hint">{days === null ? t.forgotten.unknownAge : t.forgotten.age(days)}</p>
            </div>
            <StarButton chartID={chart.chartID} />
            <div className="card-gain"><b>+{formatVf(goal.gain)}</b>{goal.probability !== null && <Odds probability={goal.probability} />}</div>
          </li>
        ))}
      </ul>
      {items.length > count && <button type="button" className="ghost" onClick={() => setCount(count + PAGE)}>{t.common.more(items.length - count)}</button>}
    </>
  );
}
