import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { JACKETS_URL } from "../config.ts";
import { formatChance, useI18n } from "../i18n/index.tsx";
import { formatScore, jacketUrl } from "../lib/format.ts";
import { difficultyOf, meterFor, meterRange } from "../lib/recommend.ts";
import type { Meter } from "../lib/recommend.ts";
import type { ChartEntry, Difficulty, ScoreDetail } from "../lib/types.ts";

/** Dificuldade para o jogador: barra, número e nome. */
export function DifficultyGauge({ difficulty, atLeast = false }: { difficulty: number; atLeast?: boolean }) {
  const { t } = useI18n();
  const meter = meterFor(difficulty);
  const number = difficulty.toFixed(1);
  const marks = (state: string) => [0, 1, 2, 3, 4].map((i) => <path key={i} d={`M${i * 14 + 1} 1h11l-5.5 10z`} className={state} />);
  return (
    <span className="meter" data-meter={meter}>
      <svg viewBox="0 0 70 12" width="70" height="12" aria-hidden="true">
        {marks("off")}
        <svg width={difficulty * 7} height="12">{marks("on")}</svg>
      </svg>
      <span><b>{atLeast && difficulty < 10 ? t.goal.atLeast(number) : number}</b> · {t.meters[meter]}</span>
    </span>
  );
}

/** Nome de um nível de dificuldade e os números que abrange. */
export function MeterName({ meter }: { meter: Meter }) {
  const { t } = useI18n();
  return <span className="meter" data-meter={meter}><span>{t.meters[meter]}</span> <small>{meterRange(meter).map((n) => n.toFixed(1)).join("–")}</small></span>;
}

/** Número e hipótese, ao lado do ganho. */
export function Odds({ probability }: { probability: number }) {
  const { t } = useI18n();
  const difficulty = difficultyOf(probability);
  return (
    <span className="odds" data-meter={meterFor(difficulty)}>
      <b title={t.recs.forYou}><span aria-hidden="true">▼</span><span className="sr-only">{t.recs.forYou}: </span>{difficulty.toFixed(1)}</b> <small>{formatChance(probability, t)}</small>
    </span>
  );
}

/** Mapas do charts.json por chartID, para ir buscar a capa em qualquer lista. */
export const ChartsById = createContext<ReadonlyMap<string, ChartEntry>>(new Map());

export function ChartName({ chartID, title, difficulty, level, large = false }: {
  chartID: string; title: string; difficulty: Difficulty; level: number; large?: boolean;
}) {
  const chart = useContext(ChartsById).get(chartID);
  const src = chart ? jacketUrl(chart, large) : null;
  return (
    <span className="chart-name" data-large={large || undefined}>
      {JACKETS_URL && (
        <span className="jacket">
          {/* Se a capa não carregar, fica o quadrado vazio. */}
          {src && <img key={src} src={src} alt="" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.hidden = true; }} />}
        </span>
      )}
      <span className="chart-text">
        <span className="diff" data-diff={difficulty}>{difficulty} {level}</span>
        <span className="title">{title}</span>
      </span>
    </span>
  );
}

/** CRITICAL, NEAR e ERROR de um score, com os nomes do jogo. `full` junta o combo máximo e o EX score. */
export function Judgements({ of, full = false }: { of: ScoreDetail; full?: boolean }) {
  const { critical, near, miss } = of.judgements ?? {};
  const all: [string, number | null | undefined][] = [["CRITICAL", critical], ["NEAR", near], ["ERROR", miss]];
  if (full) all.push(["MAX COMBO", of.optional?.maxCombo], ["EX", of.optional?.exScore]);
  const known = all.filter((x): x is [string, number] => typeof x[1] === "number");
  if (!known.length) return null;
  return <span className="judges">{known.map(([name, n]) => <span key={name} data-judge={name}>{name} <b>{formatScore(n)}</b></span>)}</span>;
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error"; children: ReactNode }) {
  return <div className="notice" data-tone={tone} role={tone === "error" ? "alert" : undefined}>{children}</div>;
}
