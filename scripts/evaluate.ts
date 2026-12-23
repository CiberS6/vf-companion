/**
 * Mede a qualidade das previsões com os PBs guardados por `check-player` e mostra
 * o perfil de skills e as melhores recomendações. Não faz pedidos à rede.
 * Uso: npm run evaluate -- <nome no Kamaitachi> (depois de `npm run check-player -- <nome>`)
 */
import { readFile, readdir } from "node:fs/promises";
import { MIN_PROBABILITY, MIN_PROBABILITY_NEW, TARGET_SCORES, USE_SKILLS_IN_PREDICTIONS } from "../src/config.ts";
import {
  buildChartIndex, expectedLnError, fitModel, fitSamples, median,
} from "../src/lib/model.ts";
import {
  groupByMeter, jointProbability, LAMPS, lampProbability, METER_LABELS, recommend, recommendUc,
} from "../src/lib/recommend.ts";
import type { Meter } from "../src/lib/recommend.ts";
import { relativeSkills } from "../src/lib/skills.ts";
import { RADAR_KEYS } from "../src/lib/types.ts";
import type { ApiUser, ChartsFile, PbsBody } from "../src/lib/types.ts";
import { summarizeVolforce } from "../src/lib/volforce.ts";

const REPEATS = 5;
const FOLDS = 5;
const TOP_PER_METER = 5;

const name = process.argv[2]?.toLowerCase();
const files = (await readdir("tests/fixtures")).filter((f) => f.endsWith(".json"));
const players = await Promise.all(files.map(async (f) =>
  JSON.parse(await readFile(`tests/fixtures/${f}`, "utf8")) as { user: ApiUser; body: PbsBody }));
const player = players.find((p) => p.user.username.toLowerCase() === name);
if (!player) {
  console.error(`Uso: npm run evaluate -- <nome>. Guardados: ${players.map((p) => p.user.username).join(", ") || "nenhum"}`);
  process.exit(1);
}
const { body } = player;
const { charts } = JSON.parse(await readFile("public/charts.json", "utf8")) as ChartsFile;
const index = buildChartIndex(charts);
const summary = summarizeVolforce(body);
const samples = fitSamples(summary, index);

// Sorteio com semente fixa, para o resultado ser sempre o mesmo.
let seed = 1;
const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

const errors = { without: [] as number[], with: [] as number[] };
const outcomes: { p: number; hit: boolean }[] = [];
for (let repeat = 0; repeat < REPEATS; repeat++) {
  const shuffled = samples.map((s) => ({ s, k: random() })).sort((a, b) => a.k - b.k).map((x) => x.s);
  for (let fold = 0; fold < FOLDS; fold++) {
    const hidden = shuffled.filter((_, i) => i % FOLDS === fold);
    const train = shuffled.filter((_, i) => i % FOLDS !== fold);
    const plain = fitModel(train, false);
    const skilled = fitModel(train, true);
    const used = USE_SKILLS_IN_PREDICTIONS ? skilled : plain;
    for (const s of hidden) {
      errors.without.push(Math.abs(Math.exp(s.y) - Math.exp(expectedLnError(plain, s))));
      errors.with.push(Math.abs(Math.exp(s.y) - Math.exp(expectedLnError(skilled, s))));
      const { score, lamp } = s.pb.scoreData;
      for (const target of TARGET_SCORES) {
        for (const wanted of ["CLEAR", "EXCESSIVE CLEAR", "MAXXIVE CLEAR"] as const) {
          const p = jointProbability(target, 0, expectedLnError(used, s), used.sigma, (t) => lampProbability(train, s.d, t, wanted));
          if (p === null) continue;
          outcomes.push({
            p,
            hit: score >= target && LAMPS.indexOf(lamp) >= LAMPS.indexOf(wanted),
          });
        }
      }
    }
  }
}

console.log(`PBs usados: ${samples.length}`);
console.log(`Erro mediano: ${Math.round(median(errors.without))} sem skills, ${Math.round(median(errors.with))} com skills`);
console.log("Probabilidade prevista -> cumprida:");
const edges = [1.01, 0.8, 0.6, 0.4, 0.25, MIN_PROBABILITY, MIN_PROBABILITY_NEW];
for (let i = 0; i + 1 < edges.length; i++) {
  const group = outcomes.filter((o) => o.p < edges[i]! && o.p >= edges[i + 1]!);
  const predicted = group.reduce((s, o) => s + o.p, 0) / group.length;
  const actual = group.filter((o) => o.hit).length / group.length;
  console.log(`  ${METER_LABELS[(i + 1) as Meter] ?? "Abaixo de 15%"}: ${(predicted * 100).toFixed(0)}% -> ${(actual * 100).toFixed(0)}%`);
}

const model = fitModel(samples, USE_SKILLS_IN_PREDICTIONS);
console.log("Skills:", model.skills
  ? relativeSkills(model.skills).map((v, i) => `${RADAR_KEYS[i]} ${v.toFixed(3)}`).join(", ")
  : "PBs insuficientes");

const recommendations = recommend(summary, index, model, samples);
const groups = groupByMeter(recommendations);
console.log(`Recomendações: ${recommendations.length}`);
for (const meter of [1, 2, 3, 4, 5] as const) {
  console.log(`${"●".repeat(meter)}${"○".repeat(5 - meter)} ${METER_LABELS[meter]} (${groups[meter].length})`);
  for (const r of groups[meter].slice(0, TOP_PER_METER)) {
    const now = r.current ? `${r.current.pb.scoreData.score} ${r.current.pb.scoreData.lamp}` : "nunca jogado";
    console.log(
      `  ${r.chart.title} [${r.chart.difficulty} ${r.chart.levelNum}] ${now} -> ` +
      `${r.needsScore ? r.target.score : "="} ${r.needsLamp ? r.target.lamp : "="} ` +
      `+${r.gain.toFixed(3)} ${(r.probability * 100).toFixed(0)}% ${r.kind} (${r.topAttributes.join(", ")})`,
    );
  }
}
console.log("UC:");
for (const r of recommendUc(summary, index, model, samples).slice(0, 5)) {
  console.log(`  ${r.current.song.title} [${r.current.chart.difficulty} ${r.current.chart.level}] ${r.current.pb.scoreData.score} +${r.gain.toFixed(3)} ${(r.probability * 100).toFixed(0)}%`);
}
