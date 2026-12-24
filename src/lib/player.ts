import { USE_SKILLS_IN_PREDICTIONS } from "../config.ts";
import { fitCombos, fitFresh, fitNewLamps, fitReplays, recentPlays } from "./calibration.ts";
import type { SessionTry } from "./calibration.ts";
import type { PlayerData } from "./api.ts";
import { gameRadar } from "./gameRadar.ts";
import type { GameRadar } from "./gameRadar.ts";
import type { LastPlay } from "./lastPlay.ts";
import { fitModel, fitSamples } from "./model.ts";
import type { ChartIndex, PlayerModel, Sample } from "./model.ts";
import { countUnplayed, recommend, recommendUc } from "./recommend.ts";
import type { Recommendation, UcRecommendation } from "./recommend.ts";
import { summarizeVolforce } from "./volforce.ts";
import type { VolforceSummary } from "./volforce.ts";

/** Tudo o que a interface precisa de saber sobre um jogador. */
export interface Player {
  data: PlayerData;
  summary: VolforceSummary;
  samples: Sample[];
  /** null quando nenhum PB serve para o modelo. */
  model: PlayerModel | null;
  recommendations: Recommendation[];
  ucs: UcRecommendation[];
  /** Mapas nunca jogados que ainda podem entrar no B50. */
  unplayed: number;
  radar: { withEx: GameRadar; withoutEx: GameRadar };
  lastScoreAt: number | null;
  /** null até se lerem as sessões. */
  last: LastPlay | null;
}

/** `tries` são os mapas jogados nas últimas sessões; sem eles, as previsões ficam sem a correção pessoal. */
export function analyzePlayer(data: PlayerData, index: ChartIndex, tries: readonly SessionTry[] = [], last: LastPlay | null = null): Player {
  const summary = summarizeVolforce(data.body);
  const samples = fitSamples(summary, index);
  const model = samples.length ? fitModel(samples, USE_SKILLS_IN_PREDICTIONS) : null;
  if (model) {
    model.fresh = fitFresh(tries, model, index);
    model.replays = fitReplays(tries, model, index);
    model.combos = fitCombos(tries, model, index);
    model.newLamps = fitNewLamps(tries, model, index, samples);
    model.recent = recentPlays(tries);
  }
  const times = data.body.pbs.flatMap((pb) => (pb.timeAchieved === null ? [] : [pb.timeAchieved]));
  return {
    data, summary, samples, model, last,
    recommendations: model ? recommend(summary, index, model, samples) : [],
    ucs: model ? recommendUc(summary, index, model, samples) : [],
    unplayed: countUnplayed(summary, index),
    radar: { withEx: gameRadar(summary.rated, index.charts), withoutEx: gameRadar(summary.rated, index.charts, false) },
    lastScoreAt: times.length ? times.reduce((a, b) => Math.max(a, b)) : null,
  };
}
