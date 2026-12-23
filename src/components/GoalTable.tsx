import { useMemo, useState } from "react";
import { formatChance, useI18n } from "../i18n/index.tsx";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import { easiestForGain, evaluateGoal, gainFor, goalTable, TABLE_LAMPS } from "../lib/goal.ts";
import type { GoalCell } from "../lib/goal.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { difficultyOf, meterFor } from "../lib/recommend.ts";
import type { BestPlay } from "../lib/recommend.ts";
import type { ChartEntry, Lamp } from "../lib/types.ts";
import { DifficultyGauge } from "./ui.tsx";

const QUICK_GAINS = [0.005, 0.01, 0.02, 0.03];

interface Props {
  chart: ChartEntry;
  index: ChartIndex;
  player: Player;
  attempts: readonly BestPlay[] | null;
  selected: { score: number | null; lamp: Lamp };
  onPick: (goal: { score: number; lamp: Lamp }) => void;
}

/** Todos os objetivos de um mapa de uma vez, e o mais fácil para um certo ganho. */
export function GoalTable({ chart, index, player, attempts, selected, onPick }: Props) {
  const { t } = useI18n();
  const [text, setText] = useState("0.010");
  const { summary, model, samples } = player;
  const now = summary.rated.find((r) => r.pb.chartID === chart.chartID)?.pb.scoreData;
  const evaluate = useMemo(
    () => (score: number, lamp: Lamp) => evaluateGoal(chart, score, lamp, summary, index, model, samples, attempts),
    [chart, summary, index, model, samples, attempts]);
  const table = useMemo(() => goalTable(evaluate, now), [evaluate, now]);
  const wanted = /^\s*\+?\d*[.,]?\d+\s*$/.test(text) ? Number(text.replace(",", ".")) : 0;
  const valid = wanted >= 0.001 && wanted <= 1;
  const found = useMemo(() => (valid ? easiestForGain(evaluate, gainFor(chart, summary), now, wanted) : null), [evaluate, chart, summary, now, wanted, valid]);
  const most = useMemo(() => gainFor(chart, summary)(10_000_000, "PERFECT ULTIMATE CHAIN"), [chart, summary]);

  const cell = (c: GoalCell) => {
    const difficulty = c.probability === null ? c.atLeast : difficultyOf(c.probability);
    const more = c.probability === null && difficulty !== null && difficulty < 10;
    const name = `${formatScore(c.score)} ${LAMP_SHORT[c.lamp]}`;
    if (c.done) return <span className="done">{t.goalTable.done}</span>;
    return (
      <button type="button" data-meter={difficulty === null ? undefined : meterFor(difficulty)} data-best={c === table.best || undefined}
        aria-pressed={selected.score === c.score && selected.lamp === c.lamp} onClick={() => onPick(c)}
        title={c.probability === null ? t.common.noEstimate : formatChance(c.probability, t)}>
        <span className="sr-only">{name}: </span>
        <b>{difficulty === null ? "?" : `${difficulty.toFixed(1)}${more ? "+" : ""}`}</b>
        <small className={c.gain > 0 ? "gain" : undefined}>{c.gain > 0 ? `+${formatVf(c.gain)}` : t.goalTable.noGain}</small>
      </button>
    );
  };

  return (
    <div className="goal-table">
      <h3>{t.goalTable.title}</h3>
      <p className="hint">{t.goalTable.hint}</p>
      <table>
        <thead><tr><th scope="col">{t.goal.score}</th>{TABLE_LAMPS.map((l) => <th scope="col" key={l}>{LAMP_SHORT[l]}</th>)}</tr></thead>
        <tbody>
          {table.rows.map((r) => (
            <tr key={r.score}>
              <th scope="row">{(Math.floor(r.score / 1000) / 1000).toFixed(r.now ? 3 : 2)}{r.now && <small>{t.goalTable.now}</small>}</th>
              {r.cells.map((c) => <td key={c.lamp}>{cell(c)}</td>)}
            </tr>
          ))}
          <tr><th scope="row">10.00</th><td colSpan={TABLE_LAMPS.length - 1} className="hint">PUC</td><td>{cell(table.puc)}</td></tr>
        </tbody>
      </table>
      {table.best && <p className="hint"><span className="best-mark" aria-hidden="true" /> {t.goalTable.best}</p>}

      {most > 0 && (
        <div className="gain-finder">
          <label>
            <span>{t.goalTable.want}</span>
            <input inputMode="decimal" autoComplete="off" value={text} aria-invalid={!valid} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="quick">
            {QUICK_GAINS.map((g) => <button type="button" key={g} aria-pressed={wanted === g} onClick={() => setText(g.toFixed(3))}>+{g.toFixed(3)}</button>)}
          </div>
          <div className="gain-found" aria-live="polite">
            {!valid ? <p className="hint">{t.goalTable.invalid}</p>
              : !found ? <p className="hint">{t.goalTable.tooMuch(formatVf(most))}</p>
              : (
                <>
                  <p>{t.goalTable.easiest} <b>{formatScore(found.score)} {LAMP_SHORT[found.lamp]}</b> <span className="gain">+{formatVf(found.gain)}</span></p>
                  <p>{found.probability !== null ? <><DifficultyGauge difficulty={difficultyOf(found.probability)} /> <small>{formatChance(found.probability, t)}</small></>
                    : found.atLeast !== null ? <DifficultyGauge difficulty={found.atLeast} atLeast /> : t.common.noEstimate}</p>
                  <button type="button" className="ghost" onClick={() => onPick(found)}>{t.goalTable.see}</button>
                </>
              )}
          </div>
        </div>
      )}
    </div>
  );
}
