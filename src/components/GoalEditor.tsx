import { useContext, useId, useMemo, useState } from "react";
import { formatChance, useI18n } from "../i18n/index.tsx";
import { MANY_ERRORS } from "../config.ts";
import { formatScore, formatVf, LAMP_SHORT, parseScore } from "../lib/format.ts";
import { evaluateGoal, MAX_SCORE } from "../lib/goal.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { difficultyOf, LAMPS, sameAs } from "../lib/recommend.ts";
import type { BestPlay } from "../lib/recommend.ts";
import type { ChartEntry, Lamp } from "../lib/types.ts";
import { chartVolforce } from "../lib/volforce.ts";
import { useAttempts } from "./chartScores.ts";
import { GoalsContext } from "./goals.tsx";
import { GoalTable } from "./GoalTable.tsx";
import { DifficultyGauge } from "./ui.tsx";

const QUICK_SCORES = [9_500_000, 9_700_000, 9_800_000, 9_900_000, 9_950_000];
const STEP = 10_000;
const PUC: Lamp = "PERFECT ULTIMATE CHAIN";

interface Props {
  chart: ChartEntry;
  index: ChartIndex;
  player: Player | null;
  /** O objetivo sugerido. Se o jogador já escolheu outro para este mapa, começa nesse. */
  initial: { score: number; lamp: Lamp };
  /** Mostra todos os objetivos do mapa numa tabela. */
  table?: boolean;
  /** Mostra o botão para voltar ao objetivo sugerido. */
  resettable?: boolean;
  /** Chamado depois de guardar ou de voltar ao sugerido. */
  onSaved?: () => void;
}

/** Escolher score e clear para um mapa e ver logo quanto dava. */
export function GoalEditor({ chart, index, player, initial, table, resettable, onSaved }: Props) {
  const { t } = useI18n();
  const id = useId();
  const { goals, choose } = useContext(GoalsContext);
  const isDone = (score: number, lamp: Lamp) => !!player && evaluateGoal(chart, score, lamp, player.summary, index, player.model, player.samples).alreadyDone;
  const mine = player ? goals[chart.chartID]?.target : null;
  const saved = mine && !isDone(mine.score, mine.lamp) ? mine : null;
  const [text, setText] = useState(formatScore((saved ?? initial).score));
  const [lamp, setLamp] = useState<Lamp>((saved ?? initial).lamp);
  const score = parseScore(text);
  const { scores, state } = useAttempts(player, chart.chartID);
  const attempts = useMemo(() => scores?.map((s) => s.scoreData) ?? null, [scores]);

  // 10M é sempre PUC, e só 10M é PUC: os dois campos acompanham-se.
  const applyScore = (value: number | null) => {
    if (value === MAX_SCORE) setLamp(PUC);
    else if (value !== null && lamp === PUC) setLamp("ULTIMATE CHAIN");
  };
  const setScore = (value: number) => {
    const next = Math.min(MAX_SCORE, Math.max(0, value));
    setText(formatScore(next));
    applyScore(next);
  };
  const chooseLamp = (next: Lamp) => {
    if (next === PUC) setText(formatScore(MAX_SCORE));
    else if (score === MAX_SCORE) setText(formatScore(MAX_SCORE - STEP));
    setLamp(next);
  };
  const changed = score !== initial.score || lamp !== initial.lamp;

  const goBack = () => { setText(formatScore(initial.score)); setLamp(initial.lamp); };

  return (
    <div className="goal">
      <div className="goal-inputs">
        <div className="field">
          <label htmlFor={`${id}-score`}>{t.goal.score}</label>
          <div className="stepper">
            <button type="button" aria-label={t.goal.minus} disabled={!score} onClick={() => setScore((score ?? 0) - STEP)}>−</button>
            <input
              id={`${id}-score`} inputMode="decimal" autoComplete="off" value={text}
              aria-invalid={score === null} aria-describedby={`${id}-hint`}
              onChange={(e) => { setText(e.target.value); applyScore(parseScore(e.target.value)); }}
              onBlur={() => { if (score !== null) setText(formatScore(score)); }}
            />
            <button type="button" aria-label={t.goal.plus} disabled={score === null || score === MAX_SCORE} onClick={() => setScore((score ?? 0) + STEP)}>+</button>
          </div>
          <div className="quick">
            {QUICK_SCORES.map((q) => (
              <button type="button" key={q} aria-pressed={score === q} onClick={() => setScore(q)}>{(q / 1e6).toFixed(2)}</button>
            ))}
          </div>
          <p id={`${id}-hint`} className="hint">
            {score === null ? t.goal.invalid : t.goal.short}
          </p>
        </div>
        <fieldset className="field">
          <legend>{t.goal.clear}</legend>
          <div className="lamps">
            {LAMPS.map((l) => (
              <label key={l} data-lamp={l}>
                <input type="radio" name={`${id}-lamp`} checked={lamp === l} onChange={() => chooseLamp(l)} />
                <span>{LAMP_SHORT[l]}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="goal-result" aria-live="polite">
        {score === null ? <p className="hint">{t.goal.empty}</p>
          : player ? <PlayerResult {...{ chart, index, player, score, lamp, attempts, state }} />
          : <dl className="stats"><div><dt>{t.goal.chartVf}</dt><dd className="big">{formatVf(chartVolforce(chart.levelNum, score, lamp))}</dd></div></dl>}
      </div>
      {player && (
        <div className="goal-save">
          <button type="button" className="ghost primary" disabled={score === null || isDone(score, lamp) || (saved?.score === score && saved.lamp === lamp)}
            onClick={() => { if (score !== null) { choose(chart.chartID, { score, lamp }); onSaved?.(); } }}>{t.goal.save}</button>
          {saved && <button type="button" className="ghost" onClick={() => { choose(chart.chartID, null); goBack(); onSaved?.(); }}>{t.goal.reset}</button>}
          <span className="hint" role="status">{saved ? t.goal.saved(`${formatScore(saved.score)} ${LAMP_SHORT[saved.lamp]}`) : t.goal.saveHint}</span>
        </div>
      )}
      {resettable && changed && !saved && (
        <button type="button" className="ghost" onClick={goBack}>
          {t.goal.reset}
        </button>
      )}
      {table && player && <GoalTable {...{ chart, index, player, attempts }} selected={{ score, lamp }} onPick={(g) => { setText(formatScore(g.score)); setLamp(g.lamp); }} />}
    </div>
  );
}

function PlayerResult({ chart, index, player, score, lamp, attempts, state }: {
  chart: ChartEntry; index: ChartIndex; player: Player; score: number; lamp: Lamp;
  attempts: readonly BestPlay[] | null; state: ReturnType<typeof useAttempts>["state"];
}) {
  const { t } = useI18n();
  const g = evaluateGoal(chart, score, lamp, player.summary, index, player.model, player.samples, attempts);
  const onlyClear = !g.alreadyDone && g.current?.pb.scoreData.score === g.score && (g.lamp === "MAXXIVE CLEAR" || g.lamp === "EXCESSIVE CLEAR");
  const like = g.alreadyDone || g.probability === null || !player.model ? null : sameAs(g.probability, player.model);
  const kept = !g.alreadyDone && (g.score !== score || g.lamp !== lamp);
  const { near, miss } = player.summary.rated.find((r) => r.pb.chartID === chart.chartID)?.pb.scoreData.judgements ?? {};
  const needs = g.alreadyDone || typeof near !== "number" || typeof miss !== "number" ? null
    : g.lamp === PUC ? t.goal.pucNeeds(near, miss)
    : g.lamp === "ULTIMATE CHAIN" && miss > 0 ? t.goal.ucNeeds(miss)
    : g.lamp === "MAXXIVE CLEAR" && onlyClear && miss > MANY_ERRORS ? t.goal.maxxiveNeeds(miss) : null;
  return (
    <>
      <dl className="for-you">
        <dt>{t.recs.forYou}</dt>
        <dd>
          {g.alreadyDone ? t.goal.done
            : g.probability !== null ? <DifficultyGauge difficulty={difficultyOf(g.probability)} />
            : g.minDifficulty ? <DifficultyGauge difficulty={g.minDifficulty} atLeast />
            : t.common.noEstimate}
        </dd>
        {like && <dd className="hint">{t.goal.likeGrade(like.grade, String(like.level))}</dd>}
      </dl>
      <dl className="stats">
        <div><dt>{t.goal.chartVf}</dt><dd>{formatVf(g.vf)}</dd></div>
        <div><dt>{t.goal.gain}</dt><dd className={g.gain > 0 ? "big gain" : "big"}>+{formatVf(g.gain)}</dd></div>
        <div><dt>{t.goal.newTotal}</dt><dd>{formatVf(g.newTotal)}</dd></div>
        <div>
          <dt>{t.goal.chance}</dt>
          <dd>{g.alreadyDone ? t.goal.done : g.probability === null ? t.common.noEstimate : formatChance(g.probability, t)}</dd>
        </div>
      </dl>
      {needs && <p className="hint">{needs}</p>}
      {onlyClear && state === "busy" && <p className="hint">{t.goal.readingTries}</p>}
      {onlyClear && state === "failed" && <p className="hint">{t.goal.triesFailed}</p>}
      {onlyClear && g.failed > 0 && <p className="hint">{t.goal.triesCounted(g.failed)}</p>}
      {!g.alreadyDone && g.noEstimate && <p className="hint">{t.goal.noBase[g.noEstimate]}</p>}
      <p className="hint">
        {g.alreadyDone ? t.goal.alreadyDone
          : g.gain === 0 && g.inB50 ? t.goal.rounding
          : g.gain === 0 ? t.goal.notInB50
          : kept ? t.goal.kept(`${formatScore(g.score)}, ${LAMP_SHORT[g.lamp]}`) : null}
      </p>
    </>
  );
}
