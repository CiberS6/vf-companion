/**
 * Guarda todas as sessões de um jogador em tests/fixtures/sessions/, para o calibrate.ts.
 * Um pedido por sessão, com uma pausa entre eles, e nunca repete as que já estão guardadas.
 * Uso: npm run check-sessions -- <nome no Kamaitachi>
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { fetchPbs, fetchUser, loadSessionList, loadSessions } from "../src/lib/api.ts";
import type { PlaySession } from "../src/lib/types.ts";

const PAUSE_MS = 500;
const name = process.argv[2];
if (!name) {
  console.error("Uso: npm run check-sessions -- <nome no Kamaitachi>");
  process.exit(1);
}
const user = await fetchUser(name);
const file = `tests/fixtures/sessions/${user.id}.json`;
await mkdir("tests/fixtures/sessions", { recursive: true });
const saved = await readFile(file, "utf8").then((t) => (JSON.parse(t) as { sessions: PlaySession[] }).sessions, () => []);
const known = new Map(saved.map((s) => [s.session.sessionID, s]));
const events = await loadSessionList(user.id);
const sessions: PlaySession[] = [];
for (const [i, { sessionID }] of events.entries()) {
  // A mais recente pode ter crescido desde a última vez.
  let session = i ? known.get(sessionID) : undefined;
  if (!session) {
    [session] = await loadSessions([sessionID]);
    await sleep(PAUSE_MS);
  }
  sessions.push(session!);
}
await writeFile(file, JSON.stringify({ user, body: await fetchPbs(name), sessions }));
console.log(`${user.username}: ${sessions.length} sessões, ${sessions.reduce((n, s) => n + s.scores.length, 0)} plays`);
