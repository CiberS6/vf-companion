import { useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { rich, useI18n } from "../i18n/index.tsx";
import { formatVf } from "../lib/format.ts";
import type { HistoryPoint } from "../lib/storage.ts";

const W = 400, H = 180, LEFT = 44, RIGHT = 52, TOP = 12, BOTTOM = 26;
const DAY = 86_400_000;
const RANGES = [["d30", 30], ["d91", 91], ["all", Infinity]] as const;

/** Valores redondos para o eixo, com 3 a 5 linhas. */
function ticks(min: number, max: number): number[] {
  const step = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5].find((s) => (max - min) / s <= 3) ?? 5;
  const from = Math.floor(min / step);
  return Array.from({ length: Math.max(1, Math.ceil(max / step) - from) + 1 }, (_, i) => (from + i) * step);
}

export function HistoryChart({ history: all, note }: { history: HistoryPoint[]; note: string }) {
  const { t, dates } = useI18n();
  const [active, setActive] = useState<number | null>(null);
  const [days, setDays] = useState(Infinity);
  const history = all.filter((p) => p.at >= (all.at(-1)?.at ?? 0) - days * DAY);
  const first = history[0];
  const last = history.at(-1);
  if (!first || !last || first === last) {
    return (
      <>
        <h3 className="sources-title">{t.history.evolution}</h3>
        <p className="hint">{t.history.oneDay}</p>
      </>
    );
  }
  const values = history.map((p) => p.total);
  const grid = ticks(Math.min(...values), Math.max(...values));
  const [low, high] = [grid[0]!, grid.at(-1)!];
  const x = (at: number) => LEFT + ((at - first.at) / (last.at - first.at)) * (W - LEFT - RIGHT);
  const y = (total: number) => TOP + (1 - (total - low) / (high - low)) * (H - TOP - BOTTOM);
  const shown = active === null ? null : history[active] ?? null;
  const follow = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    setActive(history.reduce((best, p, i) => (Math.abs(x(p.at) - px) < Math.abs(x(history[best]!.at) - px) ? i : best), 0));
  };
  const keys = (e: KeyboardEvent) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (move === undefined) return;
    e.preventDefault();
    setActive(Math.min(history.length - 1, Math.max(0, (active ?? history.length - 1) + move)));
  };

  return (
    <>
      <h3 className="sources-title">{t.history.evolution}</h3>
      <div className="choices ranges" role="group" aria-label={t.history.period}>
        {RANGES.map(([id, value]) => <button type="button" key={id} aria-pressed={days === value} onClick={() => { setDays(value); setActive(null); }}>{id === "all" ? t.common.all : t.history[id]}</button>)}
      </div>
      <p className="history-read" role="status">{rich(shown ? t.history.at(formatVf(shown.total), dates.date(shown.at)) : t.history.fromTo(formatVf(first.total), formatVf(last.total), dates.date(first.at)))}</p>
      <svg className="history" viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} aria-label={t.history.chartAlt}
        onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setActive(null)} onKeyDown={keys} onBlur={() => setActive(null)}>
        {grid.map((v) => (
          <g key={v}><line x1={LEFT} x2={W - RIGHT} y1={y(v)} y2={y(v)} className="ring" /><text x={LEFT - 8} y={y(v) + 5} textAnchor="end">{v.toFixed(grid[1]! - grid[0]! < 0.0099 ? 3 : 2)}</text></g>
        ))}
        <text x={LEFT} y={H - 6}>{dates.short(first.at)}</text>
        <text x={W - RIGHT} y={H - 6} textAnchor="end">{dates.short(last.at)}</text>
        {shown && <line x1={x(shown.at)} x2={x(shown.at)} y1={TOP} y2={H - BOTTOM} className="cross" />}
        <polyline points={history.map((p) => `${x(p.at).toFixed(1)},${y(p.total).toFixed(1)}`).join(" ")} className="line" />
        <circle cx={x((shown ?? last).at)} cy={y((shown ?? last).total)} r="5" className="dot" />
        {!shown && <text x={x(last.at) + 11} y={y(last.total) + 5} className="end">{formatVf(last.total)}</text>}
      </svg>
      <details className="why">
        <summary>{t.history.days}</summary>
        <ul>{history.filter((p, i) => p.total !== history[i - 1]?.total).reverse().map((p) => <li key={p.at}>{dates.date(p.at)}: {formatVf(p.total)}</li>)}</ul>
      </details>
      <p className="hint history-note">{note}</p>
    </>
  );
}
