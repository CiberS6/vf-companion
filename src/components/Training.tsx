import { useContext, useMemo, useState } from "react";
import { useI18n } from "../i18n/index.tsx";
import { formatScore, LAMP_SHORT, SKILL_LABELS } from "../lib/format.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { trainingLadder, weakestSkill } from "../lib/training.ts";
import { RADAR_KEYS } from "../lib/types.ts";
import type { Radar } from "../lib/types.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { MarksContext, StarButton } from "./marks.tsx";
import { ChartName, Notice } from "./ui.tsx";

export function Training({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const { hidden } = useContext(MarksContext);
  const { model, summary, radar } = player;
  const weakest = useMemo(() => weakestSkill(model, radar.withEx), [model, radar]);
  const [skill, setSkill] = useState<keyof Radar>(weakest);
  const [page, setPage] = useState(0);
  const ladder = (at: number) => (model ? trainingLadder(skill, summary.rated, index, model, hidden, at) : []);
  const steps = useMemo(() => ladder(page), [skill, page, player, index, hidden]);
  const more = useMemo(() => ladder(page + 1).length > 0, [skill, page, player, index, hidden]);

  if (!model) return <Notice>{t.training.none}</Notice>;
  return (
    <>
      <div className="choices" role="group" aria-label={t.training.pick}>
        {RADAR_KEYS.map((k) => (
          <button type="button" key={k} aria-pressed={skill === k} onClick={() => { setSkill(k); setPage(0); }}>
            {SKILL_LABELS[k]}{k === weakest && <b> · {t.training.weakest}</b>}
          </button>
        ))}
      </div>
      <p className="hint">
        {t.training.hint(SKILL_LABELS[skill])}
      </p>
      {!steps.length && <Notice>{t.training.noMore(SKILL_LABELS[skill])}</Notice>}
      <ol className="rows">
        {steps.map(({ chart, current, expected }) => {
          const pb = current?.pb.scoreData;
          return (
            <li key={chart.chartID}>
              <div>
                <ChartButton chartID={chart.chartID}><ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
                <p className="path"><span className="from">{pb ? t.training.best(`${formatScore(pb.score)} ${LAMP_SHORT[pb.lamp]}`) : t.common.never}</span></p>
              </div>
              <StarButton chartID={chart.chartID} />
              <div className="expected"><small>{t.training.expected}</small><b>{formatScore(expected)}</b>{pb && pb.score >= expected && <small className="up">{t.training.passed}</small>}</div>
            </li>
          );
        })}
      </ol>
      <div className="mark-buttons">
        {more && <button type="button" className="ghost" onClick={() => setPage(page + 1)}>{t.training.others}</button>}
        {page > 0 && <button type="button" className="ghost" onClick={() => setPage(0)}>{t.training.restart}</button>}
      </div>
    </>
  );
}
