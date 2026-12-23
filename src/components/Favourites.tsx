import { useContext, useMemo } from "react";
import { useI18n } from "../i18n/index.tsx";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { MarksContext, StarButton } from "./marks.tsx";
import { ChartName, Notice, Odds } from "./ui.tsx";

export function Favourites({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const { favourites, hidden, toggle } = useContext(MarksContext);
  const pick = (ids: ReadonlySet<string>) => index.charts.filter((c) => ids.has(c.chartID)).sort((a, b) => b.levelNum - a.levelNum);
  const recs = useMemo(() => new Map(player.recommendations.map((r) => [r.chart.chartID, r])), [player]);
  const played = useMemo(() => new Map(player.summary.rated.map((r) => [r.pb.chartID, r.pb.scoreData])), [player]);
  const hiddenCharts = pick(hidden);
  return (
    <>
      {!favourites.size && <Notice>{t.marks.none}</Notice>}
      <ul className="rows">
        {pick(favourites).map((c) => {
          const rec = recs.get(c.chartID);
          const pb = played.get(c.chartID);
          return (
            <li key={c.chartID} data-meter={rec?.meter}>
              <div>
                <ChartButton chartID={c.chartID}><ChartName chartID={c.chartID} title={c.title} difficulty={c.difficulty} level={c.levelNum} /></ChartButton>
                <p className="path">
                  <span className="from">{pb ? `${formatScore(pb.score)} ${LAMP_SHORT[pb.lamp]}` : t.common.never}</span>
                  {rec && <><span className="arrow" aria-label={t.common.to}>→</span><span className="need">{formatScore(rec.target.score)} {LAMP_SHORT[rec.target.lamp]}</span></>}
                </p>
              </div>
              <StarButton chartID={c.chartID} />
              <div className="card-gain">{rec ? <><b>+{formatVf(rec.gain)}</b><Odds probability={rec.probability} /></> : <small>{t.marks.noGain}</small>}</div>
            </li>
          );
        })}
      </ul>
      {hiddenCharts.length > 0 && (
        <details className="uc">
          <summary>{t.marks.hidden(hiddenCharts.length)}</summary>
          <ul>
            {hiddenCharts.map((c) => (
              <li key={c.chartID}>
                <ChartButton chartID={c.chartID}><ChartName chartID={c.chartID} title={c.title} difficulty={c.difficulty} level={c.levelNum} /></ChartButton>
                <button type="button" className="link" onClick={() => toggle("hidden", c.chartID)}>{t.marks.unhide}</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="hint">{t.marks.local}</p>
    </>
  );
}
