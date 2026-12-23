import { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { CHARTS_PAGE } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { formatScore, LAMP_SHORT, VERSION_NAMES } from "../lib/format.ts";
import { nextGoal } from "../lib/goal.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { arrangeCharts, CHART_SORTS, createChartSearch } from "../lib/search.ts";
import type { ChartFilter, ChartSort } from "../lib/search.ts";
import { GAME_VERSIONS } from "../lib/types.ts";
import type { ChartEntry, GameVersion } from "../lib/types.ts";
import { PickButton, PickIcon } from "./PickButton.tsx";
import { ChartButton } from "./ChartDialog.tsx";
import { GoalEditor } from "./GoalEditor.tsx";
import { ChartName, Judgements, Notice } from "./ui.tsx";

interface Props {
  index: ChartIndex;
  player: Player | null;
  chart: ChartEntry | null;
  onChart: (chart: ChartEntry | null) => void;
  /** O sorteio, por cima da lista. */
  random: ReactNode;
}

/** Separador Pesquisa: a lista de todos os mapas e, ao escolher um, quanto dava. */
export function Calculator({ index, player, chart, onChart, random }: Props) {
  const { t, dates } = useI18n();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const search = useMemo(() => createChartSearch(index.charts), [index]);
  /** null = a ordem normal: os mais recentes ou, com texto, os mais parecidos. */
  const [sort, setSort] = useState<ChartSort | null>(null);
  const [filter, setFilter] = useState<ChartFilter>({ level: null, version: null });
  const [shown, setShown] = useState(CHARTS_PAGE);
  const typed = deferred.trim() !== "";
  const results = useMemo(
    () => arrangeCharts(typed ? search(deferred, Infinity) : index.charts, filter, sort ?? (typed ? null : "newest")),
    [search, deferred, typed, index, filter, sort],
  );
  const levels = useMemo(() => [...new Set(index.charts.map((c) => Math.floor(c.levelNum)))].sort((a, b) => b - a), [index]);
  // Ao escolher um mapa a página passa para o topo dele, e ao voltar fica onde estava na lista.
  const top = useRef<HTMLElement>(null);
  const left = useRef<number | null>(null);
  const open = chart !== null;
  useLayoutEffect(() => {
    if (left.current === null) return;
    if (open) top.current?.scrollIntoView();
    else { scrollTo(0, left.current); left.current = null; }
  }, [open]);
  const played = useMemo(() => new Map(player?.summary.rated.map((r) => [r.pb.chartID, r.pb.scoreData])), [player]);
  const pb = chart ? played.get(chart.chartID) : undefined;

  return (
    <section className="calc" aria-labelledby="calc-title" ref={top}>
      <h2 id="calc-title">{chart ? t.calc.title : t.calc.browse}</h2>
      {chart ? (
        <div className="card picked">
          <div className="card-head">
            <ChartButton still chartID={chart.chartID}><ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
            <button type="button" className="ghost" onClick={() => onChart(null)}>{t.calc.another}</button>
          </div>
          <p className="artist">{chart.artist}</p>
          <PickButton chart={chart} />
          {player && <p className="hint">{pb ? t.calc.best(`${formatScore(pb.score)}, ${LAMP_SHORT[pb.lamp]}`) : t.calc.never}</p>}
          {pb && <Judgements of={pb} />}
          <GoalEditor table
            key={`${chart.chartID}|${player?.data.user.id}`} chart={chart} index={index} player={player}
            initial={nextGoal(pb, player?.recommendations.find((r) => r.chart.chartID === chart.chartID)?.target)}
          />
        </div>
      ) : (
        <>
          {random}
          <label className="search">
            <span>{t.calc.search}</span>
            <input
              type="search" value={query} onChange={(e) => { setQuery(e.target.value); setShown(CHARTS_PAGE); }} autoComplete="off"
              placeholder={t.calc.placeholder}
            />
          </label>
          <div className="filters">
            <label>{t.history.sort}
              <select value={sort ?? (typed ? "match" : "newest")} onChange={(e) => { setSort(e.target.value === "match" ? null : e.target.value as ChartSort); setShown(CHARTS_PAGE); }}>
                {typed && <option value="match">{t.calc.match}</option>}
                {CHART_SORTS.map((s) => <option key={s} value={s}>{t.calc.sorts[s]}</option>)}
              </select>
            </label>
            <label>{t.calc.version}
              <select value={filter.version ?? ""} onChange={(e) => { setFilter({ ...filter, version: (e.target.value || null) as GameVersion | null }); setShown(CHARTS_PAGE); }}>
                <option value="">{t.calc.allVersions}</option>
                {[...GAME_VERSIONS].reverse().map((v) => <option key={v} value={v}>{VERSION_NAMES[v]}</option>)}
              </select>
            </label>
            <label>{t.history.byLevel}
              <select value={filter.level ?? ""} onChange={(e) => { setFilter({ ...filter, level: e.target.value ? Number(e.target.value) : null }); setShown(CHARTS_PAGE); }}>
                <option value="">{t.common.all}</option>
                {levels.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </label>
          </div>
          {!player && <p className="hint">{t.calc.noPlayer}</p>}
          <p className="hint" role="status">{t.calc.count(results.length)}</p>
          {(filter.version || sort) && <p className="hint">{t.calc.dated}</p>}
          {!results.length && <Notice>{typed ? t.calc.none(deferred.trim()) : t.calc.noneHere}</Notice>}
          <ul className="results">
            {results.slice(0, shown).map((c) => {
              const s = played.get(c.chartID);
              return (
                <li key={c.chartID}>
                  <button type="button" onClick={() => { left.current = scrollY; onChart(c); }}>
                    <ChartName chartID={c.chartID} title={c.title} difficulty={c.difficulty} level={c.levelNum} />
                    <span className="nums">{s ? `${formatScore(s.score)} ${LAMP_SHORT[s.lamp]}` : c.artist}
                      {(c.version || c.date) && <small>{[c.version && VERSION_NAMES[c.version], c.date && dates.date(new Date(`${c.date}T12:00`))].filter(Boolean).join(" · ")}</small>}
                    </span>
                  </button>
                  <PickIcon chartID={c.chartID} />
                </li>
              );
            })}
          </ul>
          {results.length > shown && <button type="button" className="more ghost" onClick={() => setShown(shown + CHARTS_PAGE)}>{t.common.more(results.length - shown)}</button>}
        </>
      )}
    </section>
  );
}
