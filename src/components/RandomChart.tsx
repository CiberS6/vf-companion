import { useContext, useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n/index.tsx";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { DIFFICULTIES, drawOne, filterCharts, levelChoices, toggled } from "../lib/random.ts";
import type { RandomChoice, RandomSource } from "../lib/random.ts";
import type { ChartEntry } from "../lib/types.ts";
import { readRandom, writeRandom } from "../lib/storage.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { MarksContext } from "./marks.tsx";
import { PickButton } from "./PickButton.tsx";
import { ChartName, Notice, Odds } from "./ui.tsx";

/** Um mapa ao calhas: de todos, dos recomendados, ou dos níveis e dificuldades que o jogador escolher. Os escondidos nunca saem. */
export function RandomChart({ index, player }: { index: ChartIndex; player: Player | null }) {
  const { t } = useI18n();
  const { hidden } = useContext(MarksContext);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<RandomChoice>(readRandom);
  useEffect(() => writeRandom(filter), [filter]);
  const { source } = filter;
  const [drawn, setDrawn] = useState<ChartEntry | null>(null);
  const [empty, setEmpty] = useState(false);
  const levels = useMemo(() => levelChoices(index.charts), [index]);
  const from = source === "recs" && !player ? "any" : source;
  const rec = player?.recommendations.find((r) => r.chart.chartID === drawn?.chartID);

  const draw = () => {
    const pool = (from === "recs" ? player!.recommendations.map((r) => r.chart) : from === "choose" ? filterCharts(index.charts, filter) : index.charts)
      .filter((c) => !hidden.has(c.chartID));
    const next = drawOne(pool, drawn);
    setDrawn(next);
    setEmpty(!next);
  };

  if (!open) return <p><button type="button" className="ghost" onClick={() => setOpen(true)}>{t.random.title}</button></p>;
  return (
    <div className="card random">
      <div className="card-head">
        <h3>{t.random.title}</h3>
        <button type="button" className="ghost" onClick={() => setOpen(false)}>{t.common.close}</button>
      </div>
      <div className="mark-buttons" role="group" aria-label={t.random.from}>
        {(["any", ...(player ? ["recs"] : []), "choose"] as RandomSource[]).map((s) => (
          <button type="button" key={s} className="ghost" aria-pressed={from === s} onClick={() => setFilter({ ...filter, source: s })}>{t.random.sources[s]}</button>
        ))}
      </div>
      {from === "choose" && (
        <>
          <div className="filters">
            <label>{t.history.byLevel}
              <select value="" onChange={(e) => setFilter({ ...filter, levels: toggled(filter.levels, e.target.value) })}>
                <option value="">{filter.levels.length ? t.random.addLevel : t.common.all}</option>
                {levels.filter((l) => !filter.levels.includes(l)).map((l) => <option key={l} value={l}>{l.includes(".") ? `\u00a0\u00a0${l}` : l}</option>)}
              </select>
            </label>
          </div>
          {filter.levels.length > 0 && (
            <div className="mark-buttons" role="group" aria-label={t.history.byLevel}>
              {filter.levels.map((l) => (
                <button type="button" key={l} className="ghost" aria-pressed="true" aria-label={`${t.common.remove}: ${l}`} onClick={() => setFilter({ ...filter, levels: toggled(filter.levels, l) })}>{l} ×</button>
              ))}
            </div>
          )}
          <p className="hint">{t.random.difficulty}: {filter.difficulties.length ? filter.difficulties.join(", ") : t.calc.allVersions}</p>
          <div className="mark-buttons" role="group" aria-label={t.random.difficulty}>
            {DIFFICULTIES.map((d) => (
              <button type="button" key={d} className="ghost" aria-pressed={filter.difficulties.includes(d)} onClick={() => setFilter({ ...filter, difficulties: toggled(filter.difficulties, d) })}>{d}</button>
            ))}
          </div>
        </>
      )}
      <button type="button" className="ghost primary" onClick={draw}>{drawn ? t.random.again : t.random.draw}</button>
      {empty && <Notice>{t.calc.noneHere}</Notice>}
      {drawn && (
        <div className="drawn" role="status">
          <ChartButton still chartID={drawn.chartID}><ChartName chartID={drawn.chartID} title={drawn.title} difficulty={drawn.difficulty} level={drawn.levelNum} /></ChartButton>
          <p className="artist">{drawn.artist}</p>
          {rec && <p className="path"><span className="need">{formatScore(rec.target.score)} {LAMP_SHORT[rec.target.lamp]}</span> <b>+{formatVf(rec.gain)}</b> <Odds probability={rec.probability} /></p>}
          <PickButton chart={drawn} />
        </div>
      )}
    </div>
  );
}
