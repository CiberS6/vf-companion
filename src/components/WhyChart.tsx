import { useI18n } from "../i18n/index.tsx";
import { formatScore, SKILL_LABELS } from "../lib/format.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import type { Recommendation } from "../lib/recommend.ts";
import { whyRecommended } from "../lib/why.ts";
import type { Reason } from "../lib/why.ts";

/** Porque é que este mapa foi recomendado, numa ou duas frases. */
export function WhyChart({ rec, player, index }: { rec: Recommendation; player: Player; index: ChartIndex }) {
  const { t } = useI18n();
  const say = (r: Reason) => {
    switch (r.kind) {
      case "clear": return t.why.clear;
      case "grade": return t.why.grade(formatScore(r.missing), r.grade);
      case "usual": return `${t.why.usual(formatScore(r.usual))}${r.days === null ? "" : ` ${t.why.old(t.forgotten.age(r.days))}`}`;
      case "skill": return t.why.skill(SKILL_LABELS[r.skill]);
      case "easy": return t.why.easy;
    }
  };
  const reasons = whyRecommended(rec, player.model, index, player.data.fetchedAt).map(say);
  return <p className="hint why-chart"><b>{t.why.title}</b> {reasons.length ? reasons.join(" ") : rec.current ? t.why.balance : t.why.balanceNew}</p>;
}
