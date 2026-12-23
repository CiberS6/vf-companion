/**
 * Pede os dados reais de um jogador, guarda-os em tests/fixtures/ e cruza-os com o charts.json.
 * Uso: npm run check-player -- <nome no Kamaitachi>
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fetchPbs, fetchUser, profilePictureUrl, profileUrl } from "../src/lib/api.ts";
import type { ChartsFile } from "../src/lib/types.ts";
import { summarizeVolforce, volforceClass } from "../src/lib/volforce.ts";
import type { RatedPb } from "../src/lib/volforce.ts";

const name = process.argv[2];
if (!name) {
  console.error("Uso: npm run check-player -- <nome no Kamaitachi>");
  process.exit(1);
}

const [user, body] = await Promise.all([fetchUser(name), fetchPbs(name)]);
await mkdir("tests/fixtures", { recursive: true });
await writeFile(`tests/fixtures/${user.id}.json`, JSON.stringify({ user, body }));

const { charts } = JSON.parse(await readFile("public/charts.json", "utf8")) as ChartsFile;
const known = new Map(charts.map((c) => [c.chartID, c]));
const { rated, b50, total, floor } = summarizeVolforce(body);
const missing = rated.filter((r) => !known.has(r.pb.chartID));
const different = rated.filter((r) => r.vf !== r.pb.calculatedData.VF7);
const { name: className, tier } = volforceClass(total);

const describe = ({ pb, chart, song, vf }: RatedPb) =>
  `${String(rated.findIndex((r) => r.pb === pb) + 1).padStart(3)}. ${vf.toFixed(3)}  ${song.title} [${chart.difficulty} ${chart.level}] ${pb.scoreData.score} ${pb.scoreData.lamp}`;

console.log(`Jogador: ${user.username} (${profileUrl(user)})`);
console.log(`Foto própria: ${profilePictureUrl(user) ?? "não tem"}`);
console.log(`PBs: ${rated.length}; no charts.json: ${rated.length - missing.length}`);
for (const r of missing) console.log(`  fora do charts.json: ${describe(r)}`);
console.log(`VF igual ao VF7 do Tachi: ${rated.length - different.length} de ${rated.length}`);
for (const r of different) console.log(`  diferente (Tachi: ${r.pb.calculatedData.VF7}): ${describe(r)}`);
console.log(`Volforce: ${total.toFixed(3)} (${className} ${tier}); 50.º lugar: ${floor.toFixed(3)}`);
console.log("B50:");
for (const r of b50) console.log(describe(r));
