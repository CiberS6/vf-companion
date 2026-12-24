import { FORGOTTEN_DAYS, NEAR_GAP, WHY_EASY_S, WHY_SKILL_Z } from "../config.ts";
import { expectedLnError } from "./model.ts";
import type { ChartIndex, PlayerModel } from "./model.ts";
import { isRealPb } from "./recommend.ts";
import type { Recommendation } from "./recommend.ts";
import { relativeSkills } from "./skills.ts";
import { RADAR_KEYS } from "./types.ts";
import type { Radar } from "./types.ts";
import { gradeOf, nextGradeAt } from "./volforce.ts";

/** Um motivo para um mapa estar recomendado. Só factos: o que os scores e a lista de mapas mostram. */
export type Reason =
  | { kind: "clear" }
  | { kind: "grade"; missing: number; grade: string }
  | { kind: "usual"; usual: number; days: number | null }
  | { kind: "skill"; skill: keyof Radar }
  | { kind: "easy" };

const DAY = 86_400_000;
const STEP = 10_000;
const REASONS = 2;

/** Os motivos mais fortes, no máximo dois. Vazio se só entrou pelo equilíbrio entre ganho e hipótese. */
export function whyRecommended({ chart, current, needsScore, needsLamp }: Recommendation, model: PlayerModel | null, index: ChartIndex, now: number): Reason[] {
  const out: Reason[] = [];
  const features = index.features.get(chart.chartID);
  if (!model || !features) return out;
  const score = current?.pb.scoreData.score ?? 0;
  if (current && needsLamp && !needsScore) out.push({ kind: "clear" });

  const next = nextGradeAt(score);
  if (current && needsScore && next !== null && next - score <= NEAR_GAP) out.push({ kind: "grade", missing: next - score, grade: gradeOf(next) });

  // Uma play abandonada não diz nada, e acima da experiência não se sabe o que é normal para o jogador.
  if (current && needsScore && isRealPb(score) && features.d <= model.experience) {
    const usual = Math.floor((10_000_000 - Math.exp(expectedLnError(model, features))) / STEP) * STEP;
    const days = current.pb.timeAchieved === null ? null : Math.floor((now - current.pb.timeAchieved) / DAY);
    if (usual - score >= STEP) out.push({ kind: "usual", usual, days: days !== null && days >= FORGOTTEN_DAYS ? days : null });
  }

  if (model.skills && features.z) {
    const strong = relativeSkills(model.skills).map((c, k) => ({ k, c, z: features.z![k]! }))
      .filter(({ c }) => c > 0).sort((a, b) => b.c - a.c).slice(0, 2).filter(({ z }) => z >= WHY_SKILL_Z);
    if (strong[0]) out.push({ kind: "skill", skill: RADAR_KEYS[strong[0].k]! });
  }

  if (chart.sTier !== null && index.difficultyOf(chart.levelNum, null) - features.d >= WHY_EASY_S) out.push({ kind: "easy" });
  return out.slice(0, REASONS);
}
