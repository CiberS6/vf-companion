import { useMemo, useState } from "react";
import { MIN_FIT_PBS } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { formatScore, formatVf, LAMP_SHORT, SKILL_LABELS } from "../lib/format.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { groupByMeter } from "../lib/recommend.ts";
import type { GoalKind, Meter, Recommendation } from "../lib/recommend.ts";
import { RADAR_KEYS } from "../lib/types.ts";
import type { Radar } from "../lib/types.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { Favourites } from "./Favourites.tsx";
import { ForgottenList } from "./ForgottenList.tsx";
import { StarButton } from "./marks.tsx";
import { NearlyList } from "./NearlyList.tsx";
import { MyGoal } from "./goals.tsx";
import { GoalEditor } from "./GoalEditor.tsx";
import { ChartName, MeterName, Notice, Odds } from "./ui.tsx";
import { WhyChart } from "./WhyChart.tsx";

const KINDS: GoalKind[] = ["new", "score", "lamp", "score+lamp"];
const METERS: Meter[] = [1, 2, 3, 4, 5];
const PAGE = 5;
/** Abaixo disto vale a pena explicar porque há poucos mapas novos. */
const FEW_UNPLAYED = 200;

const SORTS = ["best", "easy", "hard", "gain"] as const;
type Sort = (typeof SORTS)[number];
/** A lista já vem ordenada pelo melhor equilíbrio entre ganho e hipótese. */
const ORDER: Record<Exclude<Sort, "best">, (a: Recommendation, b: Recommendation) => number> = {
  easy: (a, b) => b.probability - a.probability,
  hard: (a, b) => a.probability - b.probability,
  gain: (a, b) => b.gain - a.gain,
};

type View = "gain" | "nearly" | "forgotten" | "favourites";

export function Recommendations({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const [view, setView] = useState<View>("gain");
  return (
    <section aria-labelledby="rec-title">
      <h2 id="rec-title">{t.recs.title}</h2>
      <div className="choices views" role="group" aria-label={t.common.list}>
        {(["gain", "nearly", "forgotten", "favourites"] as const).map((id) => (
          <button type="button" key={id} aria-pressed={view === id} onClick={() => setView(id)}>{t.recs[id]}</button>
        ))}
      </div>
      {/* Fica montada, para não perder filtros nem objetivos abertos. */}
      <div hidden={view !== "gain"}><Recommended player={player} index={index} /></div>
      {view === "nearly" && <NearlyList player={player} index={index} />}
      {view === "forgotten" && <ForgottenList player={player} index={index} />}
      {view === "favourites" && <Favourites player={player} index={index} />}
    </section>
  );
}

function Recommended({ player, index }: { player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const [level, setLevel] = useState("");
  const [skill, setSkill] = useState<keyof Radar | "">("");
  const [kind, setKind] = useState<GoalKind | "">("");
  const [meter, setMeter] = useState<Meter | 0>(0);
  const [sort, setSort] = useState<Sort>("best");
  const [played, setPlayed] = useState<"" | "new" | "played">("");
  const { recommendations, model, unplayed } = player;
  const newCount = useMemo(() => recommendations.filter((r) => !r.current).length, [recommendations]);

  const levels = useMemo(
    () => [...new Set(recommendations.map((r) => Math.floor(r.chart.levelNum)))].sort((a, b) => b - a),
    [recommendations],
  );
  const filtered = useMemo(() => {
    const found = recommendations.filter((r) =>
    (!level || Math.floor(r.chart.levelNum) === Number(level)) &&
    (!skill || r.topAttributes.includes(skill)) &&
    (!played || (played === "new") === (r.current === null)) &&
    (!kind || r.kind === kind));
    return sort === "best" ? found : found.sort(ORDER[sort]);
  }, [recommendations, level, skill, kind, played, sort]);
  const groups = groupByMeter(filtered);
  const shown = (sort === "hard" ? [...METERS].reverse() : METERS).filter((m) => (!meter || m === meter) && groups[m].length);

  const tuned = (model?.fresh?.count ?? 0) + (model?.replays?.count ?? 0);
  return (
    <>
      {(!model || model.count < MIN_FIT_PBS) && (
        <Notice>{t.recs.few(model?.count ?? 0)}</Notice>
      )}
      <div className="choices" role="group" aria-label={t.recs.playedFilter}>
        {([["", t.common.all, recommendations.length], ["new", t.recs.unplayed, newCount], ["played", t.recs.played, recommendations.length - newCount]] as const).map(([id, label, n]) => (
          <button type="button" key={id} aria-pressed={played === id}
            onClick={() => { setPlayed(id); if ((id === "new") !== (kind === "new")) setKind(""); }}>{label} <b>{n}</b></button>
        ))}
      </div>
      {played === "new" && unplayed < FEW_UNPLAYED && (
        <Notice>{t.recs.fewUnplayed(unplayed, newCount)}</Notice>
      )}
      <div className="filters">
        <label>{t.recs.level}
          <select value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="">{t.common.all}</option>
            {levels.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label>{t.recs.highlight}
          <select value={skill} onChange={(e) => setSkill(e.target.value as keyof Radar | "")}>
            <option value="">{t.common.all}</option>
            {RADAR_KEYS.map((k) => <option key={k} value={k}>{SKILL_LABELS[k]}</option>)}
          </select>
        </label>
        <label>{t.recs.what}
          <select value={kind} onChange={(e) => setKind(e.target.value as GoalKind | "")}>
            <option value="">{t.recs.everything}</option>
            {KINDS.map((k) => <option key={k} value={k}>{t.kinds[k]}</option>)}
          </select>
        </label>
        <label>{t.history.sort}
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            {SORTS.map((s) => <option key={s} value={s}>{t.recs.sorts[s]}</option>)}
          </select>
        </label>
      </div>
      <div className="meter-filter" role="group" aria-label={t.recs.forYou}>
        <button type="button" aria-pressed={meter === 0} onClick={() => setMeter(0)}>{t.recs.allMeters} <b>{filtered.length}</b></button>
        {METERS.map((m) => (
          <button type="button" key={m} aria-pressed={meter === m} onClick={() => setMeter(meter === m ? 0 : m)}>
            <MeterName meter={m} /> <b>{groups[m].length}</b>
          </button>
        ))}
      </div>
      {shown.length > 0 && <p className="hint chance-hint">{t.recs.chanceHint}{tuned > 0 && ` ${t.recs.tuned(tuned)}`}</p>}
      {!shown.length && (
        <Notice>{recommendations.length ? t.recs.noMatch : t.recs.none}</Notice>
      )}
      {shown.map((m) => (
        <Group key={`${m}|${level}|${skill}|${kind}|${played}|${sort}`} meter={m} items={groups[m]} player={player} index={index} />
      ))}
      <UcList player={player} />
    </>
  );
}

function Group({ meter, items, player, index }: { meter: Meter; items: Recommendation[]; player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const [count, setCount] = useState(PAGE);
  return (
    <div className="group">
      <h3><MeterName meter={meter} /></h3>
      <ul className="cards">
        {items.slice(0, count).map((r) => <Card key={r.chart.chartID} rec={r} player={player} index={index} />)}
      </ul>
      {items.length > count && (
        <button type="button" className="ghost" onClick={() => setCount(count + 10)}>
          {t.common.more(items.length - count)}
        </button>
      )}
    </div>
  );
}

function Card({ rec, player, index }: { rec: Recommendation; player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { chart, current, target } = rec;
  return (
    <li className="card" data-meter={rec.meter}>
      <div className="card-head">
        <ChartButton chartID={chart.chartID}><ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
        <div className="card-gain"><b>+{formatVf(rec.gain)}</b><Odds probability={rec.probability} /></div>
      </div>
      <div className="path">
        <span className="from">{current ? <>{formatScore(current.pb.scoreData.score)} <i>{LAMP_SHORT[current.pb.scoreData.lamp]}</i></> : t.common.never}</span>
        <span aria-label={t.common.to} className="arrow">→</span>
        <span className="to">
          <span className={rec.needsScore ? "need" : "keep"}>{formatScore(target.score)}</span>{" "}
          <i className={rec.needsLamp ? "need" : "keep"}>{LAMP_SHORT[target.lamp]}</i>
        </span>
      </div>
      <WhyChart rec={rec} player={player} index={index} />
      <MyGoal chart={chart} player={player} index={index} />
      <div className="card-foot">
        <span>{t.kinds[rec.kind]}{rec.topAttributes.length > 0 && ` · ${rec.topAttributes.map((k) => SKILL_LABELS[k]).join(", ")}`}</span>
        <StarButton chartID={chart.chartID} />
        <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t.common.close : t.recs.change}
        </button>
      </div>
      {open && <GoalEditor chart={chart} index={index} player={player} initial={target} resettable />}
    </li>
  );
}

const UC_PAGE = 15;
function UcList({ player }: { player: Player }) {
  const { t } = useI18n();
  const [count, setCount] = useState(UC_PAGE);
  if (!player.ucs.length) return null;
  return (
    <details className="uc">
      <summary>{t.recs.ucTitle(player.ucs.length)}</summary>
      <p className="hint">{t.recs.ucHint}</p>
      <ul>
        {player.ucs.slice(0, count).map(({ current: { chart, song, pb }, gain, probability }) => (
          <li key={pb.chartID}>
            <ChartButton chartID={pb.chartID}><ChartName chartID={pb.chartID} title={song.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
            <span className="nums"><b>+{formatVf(gain)}</b> <Odds probability={probability} /></span>
          </li>
        ))}
      </ul>
      {player.ucs.length > count && <button type="button" className="ghost" onClick={() => setCount(count + UC_PAGE)}>{t.common.more(player.ucs.length - count)}</button>}
    </details>
  );
}
