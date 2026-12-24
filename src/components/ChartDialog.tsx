import { createContext, useContext, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { useI18n } from "../i18n/index.tsx";
import { chartViewUrl, formatScore, formatVf, LAMP_SHORT, SKILL_LABELS } from "../lib/format.ts";
import { nextGoal } from "../lib/goal.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { averageRadar } from "../lib/skills.ts";
import { RADAR_KEYS } from "../lib/types.ts";
import type { ChartEntry, Radar } from "../lib/types.ts";
import { Attempts } from "./Attempts.tsx";
import { ChartView } from "./ChartView.tsx";
import { MarkButtons } from "./marks.tsx";
import { GoalEditor } from "./GoalEditor.tsx";
import { PickButton, PickIcon } from "./PickButton.tsx";
import { RadarChart } from "./RadarChart.tsx";
import { ChartName, ChartsById, Judgements } from "./ui.tsx";

/** Abre o detalhe de um mapa a partir de qualquer lista. Recebe o chartID. */
export const OpenChart = createContext<(chartID: string) => void>(() => {});

/** `still`: sem o botão de saltar no jogo, onde não faz falta. */
export function ChartButton({ chartID, children, still = false }: { chartID: string; children: ReactNode; still?: boolean }) {
  const { t } = useI18n();
  const open = useContext(OpenChart);
  // Um mapa que já saiu do jogo não tem detalhe para abrir.
  if (!useContext(ChartsById).has(chartID)) return <span className="chart-line">{children}</span>;
  return (
    <span className="chart-line">
      <button type="button" className="chart-button" title={t.chart.details} onClick={() => open(chartID)}>{children}</button>
      {!still && <PickIcon chartID={chartID} />}
    </span>
  );
}

export function ChartDialog({ chart, index, player, onClose }: {
  chart: ChartEntry; index: ChartIndex; player: Player | null; onClose: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const average = useMemo(() => averageRadar(index.charts, chart.levelNum), [index, chart]);
  const played = player?.summary.rated.find((r) => r.pb.chartID === chart.chartID);
  const position = player ? player.summary.b50.findIndex((r) => r.pb.chartID === chart.chartID) + 1 : 0;
  // Começa num objetivo por fazer, para se ver logo a dificuldade: o recomendado ou o passo seguinte ao recorde.
  const suggested = player?.recommendations.find((r) => r.chart.chartID === chart.chartID)?.target;
  const best = played?.pb.scoreData;
  const initial = nextGoal(best, suggested);
  // A escala acompanha os charts que passam de 200.
  const scale = chart.radar ? Math.max(200, ...RADAR_KEYS.map((k) => chart.radar![k])) : 200;
  const scaled = (r: Radar) => Object.fromEntries(RADAR_KEYS.map((k) => [k, r[k] / scale])) as unknown as Radar;

  return (
    <dialog ref={ref} className="dialog" onClose={onClose} aria-labelledby="chart-title"
      onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="dialog-body">
        <header>
          <h2 id="chart-title"><ChartName large chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></h2>
          <button type="button" className="ghost" onClick={() => ref.current?.close()}>{t.common.close}</button>
        </header>
        <p className="artist">{chart.artist}</p>
        <a className="chart-view" href={chartViewUrl(chart)} target="_blank" rel="noreferrer">
          {t.chart.view} <small>{t.chart.opens}</small>
        </a>
        <PickButton chart={chart} />
        <MarkButtons chartID={chart.chartID} />
        <ChartView chart={chart} />
        <div className="dialog-cols">
          {chart.radar && (
            <figure>
              <RadarChart
                shape={scaled(chart.radar)} reference={average && scaled(average)}
                values={Object.fromEntries(RADAR_KEYS.map((k) => [k, String(chart.radar![k])])) as Record<keyof Radar, string>}
                description={t.chart.radar(RADAR_KEYS.map((k) => `${SKILL_LABELS[k]} ${chart.radar![k]}`).join(", "))}
              />
              <figcaption className="hint">{t.chart.average}</figcaption>
            </figure>
          )}
          <dl className="facts">
            <div><dt>{t.chart.sDifficulty}</dt><dd>{chart.sTier === null ? t.chart.noData : t.chart.like(chart.sTier)}</dd></div>
            {player && <div><dt>{t.chart.best}</dt><dd>{played ? `${formatScore(played.pb.scoreData.score)} ${LAMP_SHORT[played.pb.scoreData.lamp]}` : t.chart.never}</dd></div>}
            {played?.pb.scoreData.judgements && <div><dt>{t.b50.judgements}</dt><dd><Judgements of={{ ...played.pb.scoreData, optional: { maxCombo: played.pb.scoreData.optional?.maxCombo } }} full /></dd></div>}
            {/* O Kamaitachi guarda o melhor EX, que pode ser de outra play. */}
            {typeof played?.pb.scoreData.optional?.exScore === "number" && <div><dt>EX</dt><dd>{formatScore(played.pb.scoreData.optional.exScore)}</dd></div>}
            {played && <div><dt>VF</dt><dd>{formatVf(played.vf)}</dd></div>}
            {player && <div><dt>{t.chart.inB50}</dt><dd>{position ? t.chart.place(position) : t.chart.no}</dd></div>}
          </dl>
        </div>
        {player && played && <Attempts userId={player.data.user.id} readAt={player.data.fetchedAt} chart={chart} />}
        {!player && <p className="hint">{t.calc.noPlayer}</p>}
        <GoalEditor chart={chart} index={index} player={player} initial={initial} table />
      </div>
    </dialog>
  );
}
