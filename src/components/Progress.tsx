import { Fragment, useMemo, useState } from "react";
import { useI18n } from "../i18n/index.tsx";
import { formatScore, LAMP_SHORT } from "../lib/format.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { levelLabel, levelProgress, missingCharts, PROGRESS_GOALS } from "../lib/progress.ts";
import type { LevelCount, LevelRange, ProgressGoal } from "../lib/progress.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { StarButton } from "./marks.tsx";
import { ChartName, Notice } from "./ui.tsx";

const PAGE = 15;

export function Progress({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const levels = useMemo(() => levelProgress(player.summary, index), [player, index]);
  const [open, setOpen] = useState<{ range: LevelRange; goal: ProgressGoal } | null>(null);
  const [count, setCount] = useState(PAGE);
  // Começa aberto o nível com mais mapas no B50, que é onde o jogador está a trabalhar.
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => {
    const counts = new Map<number, number>();
    for (const r of player.summary.b50) counts.set(Math.floor(r.chart.levelNum), (counts.get(Math.floor(r.chart.levelNum)) ?? 0) + 1);
    return new Set([...counts].sort((a, b) => b[1] - a[1]).slice(0, 1).map(([level]) => level));
  });
  const toggle = (level: number) => { const next = new Set(expanded); if (!next.delete(level)) next.add(level); setExpanded(next); };
  const missing = useMemo(() => (open ? missingCharts(player.summary, index, open.range, open.goal) : []), [player, index, open]);

  const row = (l: LevelCount, onToggle: false | (() => void) = false, isOpen = false) => {
    const label = levelLabel(l);
    return (
      <tr key={`${l.whole}|${l.level}`} className={l.whole ? "" : "part"}>
        <th scope="row">
          {onToggle ? <button type="button" className="expand" aria-expanded={isOpen} aria-label={`${t.progress.level} ${label}`} onClick={onToggle}><i aria-hidden="true">▸</i>{label}</button> : label}
        </th>
        <td>{l.played}<small>/{l.total}</small></td>
        {PROGRESS_GOALS.map((goal) => {
          const on = open?.goal === goal && open.range.level === l.level && open.range.whole === l.whole;
          return (
            <td key={goal}>
              <button type="button" className="count" aria-pressed={on} aria-label={`${goal}, ${t.progress.level} ${label}: ${l.done[goal]}/${l.total}`}
                onClick={() => { setOpen(on ? null : { range: l, goal }); setCount(PAGE); }}>
                {l.done[goal]}
                <i style={{ width: `${(l.done[goal] / l.total) * 100}%` }} />
              </button>
            </td>
          );
        })}
      </tr>
    );
  };

  return (
    <>
      <p className="hint">{t.progress.hint}</p>
      <table className="progress">
        <thead><tr><th scope="col">{t.progress.level}</th><th scope="col">{t.progress.played}</th>{PROGRESS_GOALS.map((g) => <th scope="col" key={g}>{g}</th>)}</tr></thead>
        <tbody>
          {levels.map((l) => (
            <Fragment key={l.level}>
              {row(l, l.parts.length > 0 && (() => toggle(l.level)), expanded.has(l.level))}
              {expanded.has(l.level) && l.parts.map((p) => row(p))}
            </Fragment>
          ))}
        </tbody>
      </table>
      {open && (
        <>
          <h3 className="sources-title">{t.progress.missing(open.goal, levelLabel(open.range), missing.length)}</h3>
          {missing.length ? <p className="hint">{t.progress.order}</p> : <Notice>{t.progress.all}</Notice>}
          <ul className="rows">
            {missing.slice(0, count).map(({ chart, current }) => (
              <li key={chart.chartID}>
                <div>
                  <ChartButton chartID={chart.chartID}><ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
                  <p className="path"><span className="from">{current ? `${formatScore(current.pb.scoreData.score)} ${LAMP_SHORT[current.pb.scoreData.lamp]}` : t.common.never}</span></p>
                </div>
                <StarButton chartID={chart.chartID} />
              </li>
            ))}
          </ul>
          {missing.length > count && <button type="button" className="ghost" onClick={() => setCount(count + PAGE)}>{t.common.more(missing.length - count)}</button>}
        </>
      )}
    </>
  );
}
