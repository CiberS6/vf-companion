import { useState } from "react";
import { useI18n } from "../i18n/index.tsx";
import { errorKind } from "../lib/api.ts";
import type { ApiErrorKind } from "../lib/api.ts";
import { listAttempts } from "../lib/attempts.ts";
import type { Attempt } from "../lib/attempts.ts";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import type { ApiScore, ChartEntry } from "../lib/types.ts";
import { gradeOf } from "../lib/volforce.ts";
import { requestScores, seenScores } from "./chartScores.ts";
import { Judgements, Notice } from "./ui.tsx";

const PAGE = 8;

export function Attempts({ userId, readAt, chart }: { userId: number; readAt: number; chart: ChartEntry }) {
  const { t, dates } = useI18n();
  const [scores, setScores] = useState<ApiScore[] | null>(() => seenScores(userId, readAt, chart.chartID));
  const [state, setState] = useState<"" | "busy" | ApiErrorKind>("");
  const [count, setCount] = useState(PAGE);
  const load = () => {
    setState("busy");
    requestScores(userId, readAt, chart.chartID).then(
      (list) => { setScores(list); setState(""); },
      (error: unknown) => setState(errorKind(error)),
    );
  };

  if (!scores) {
    return (
      <div className="attempts">
        <button type="button" className="ghost" disabled={state === "busy"} onClick={load}>{state === "busy" ? t.chart.loading : t.chart.attempts}</button>
        {state !== "" && state !== "busy" && <Notice tone="error">{t.errors[state]("")}</Notice>}
      </div>
    );
  }
  const attempts = listAttempts(scores, chart.levelNum);
  return (
    <div className="attempts">
      <h3>{t.chart.attemptsTitle(attempts.length)}</h3>
      {attempts.length > 1 && <AttemptsChart attempts={attempts} />}
      <p className="hint">{t.chart.attemptsHint}</p>
      <ul className="rows">
        {[...attempts].reverse().slice(0, count).map((a) => (
          <li key={a.scoreID}>
            <div>
              <p><b>{formatScore(a.score)}</b> {gradeOf(a.score)} {LAMP_SHORT[a.lamp]}{a.record && <span className="up"> · {t.chart.record}</span>}</p>
              <Judgements of={a.detail} full />
              <p className="hint">{a.at === null ? t.chart.noDate : dates.date(a.at)}</p>
            </div>
            <div className="card-gain"><small>VF {formatVf(a.vf)}</small></div>
          </li>
        ))}
      </ul>
      {attempts.length > count && <button type="button" className="ghost" onClick={() => setCount(Infinity)}>{t.common.more(attempts.length - count)}</button>}
    </div>
  );
}

const W = 400, H = 150, LEFT = 44, RIGHT = 12, TOP = 12, BOTTOM = 14;
const GRADES = [["S", 9_900_000], ["AAA", 9_700_000], ["AA", 9_300_000], ["A", 8_700_000], ["B", 8_000_000]] as const;

/** Score em cada tentativa. As plays abandonadas ficam coladas ao fundo, para não esmagar as outras. */
function AttemptsChart({ attempts }: { attempts: Attempt[] }) {
  const { t } = useI18n();
  const best = Math.max(...attempts.map((a) => a.score));
  const low = Math.max(Math.min(...attempts.map((a) => a.score)), best - 1_000_000) - 30_000;
  const high = Math.min(10_000_000, best + 60_000);
  const x = (i: number) => LEFT + 8 + (i / (attempts.length - 1)) * (W - LEFT - RIGHT - 16);
  const y = (score: number) => TOP + (1 - (Math.max(low, score) - low) / (high - low)) * (H - TOP - BOTTOM);
  return (
    <svg className="history" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t.chart.attemptsAlt(formatScore(attempts[0]!.score), formatScore(attempts.at(-1)!.score))}>
      {GRADES.filter(([, at]) => at > low && at < high).map(([grade, at]) => (
        <g key={grade}><line x1={LEFT} x2={W - RIGHT} y1={y(at)} y2={y(at)} className="ring" /><text x={LEFT - 8} y={y(at) + 4} textAnchor="end">{grade}</text></g>
      ))}
      <polyline points={attempts.map((a, i) => `${x(i).toFixed(1)},${y(a.score).toFixed(1)}`).join(" ")} className="line faint" />
      {attempts.map((a, i) => (
        <circle key={a.scoreID} cx={x(i)} cy={y(a.score)} r={a.record ? 5 : 4} className={a.record ? "dot" : "dot open"}><title>{formatScore(a.score)}</title></circle>
      ))}
    </svg>
  );
}
