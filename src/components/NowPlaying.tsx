import { useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { COMPANION_HIDDEN_MS, COMPANION_POLL_MS, COMPANION_RETRY_MS, LAST_PLAY_MS } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { bookName, describeChart, encodeBook, encodeGoals, encodeLast, newerPlay } from "../lib/chartBook.ts";
import type { BookChart } from "../lib/chartBook.ts";
import { findCompanion, gameNow, mayHaveCompanion, PAIRED_EVENT, pullGoals, pullNotes, pullNow, pullSession, pushBook, pushGoals, pushNotes } from "../lib/companion.ts";
import { reconcile, withEdits } from "../lib/goals.ts";
import type { Goals } from "../lib/goals.ts";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import { metBy, notePlay } from "../lib/lastPlay.ts";
import { mergeMet } from "../lib/met.ts";
import type { Met } from "../lib/met.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { encodeNotes, marksOf, mergeNotes } from "../lib/notes.ts";
import { companionToken, readNotes, readNotesVersion, writeNotes } from "../lib/storage.ts";
import { later } from "../lib/timer.ts";
import type { Marks } from "../lib/storage.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { GoalsContext } from "./goals.tsx";
import { ChartName, ChartsById } from "./ui.tsx";

/** `background`: continuar ligado ao jogo com a página escondida atrás dele, para importar os scores.
 * Mapa em que o jogo está, para o telemóvel acompanhar. Também envia ao plugin o resumo dos mapas do jogador. */
export function NowPlaying({ player, index, background, busy, onNewer, onGoals, onMarks }: { player: Player; index: ChartIndex; background: boolean; busy: boolean; onNewer: () => void; onGoals: (goals: Goals, met: Met[]) => void; onMarks: (marks: Marks) => void }) {
  const { t } = useI18n();
  const now = useSyncExternalStore(gameNow.subscribe, gameNow.get);
  const { goals, met } = useContext(GoalsContext);
  /** Outro aparelho leu uma play mais nova, quase sempre o PC que importa: este vai buscar os scores, uma vez por play. */
  const seen = useRef(new Set<string>());
  const waiting = useRef<{ scoreID: string; had: string | undefined } | null>(null);
  const book = now?.book ?? "";
  useEffect(() => {
    if (player.last) seen.current.add(player.last.scoreID);
    const scoreID = busy ? null : newerPlay(book, player, seen.current);
    if (!scoreID) return;
    seen.current.add(scoreID);
    waiting.current = { scoreID, had: player.last?.scoreID };
    onNewer();
  }, [book, player, busy, onNewer]);
  const latest = useRef({ goals, met, background, onGoals, onMarks });
  useEffect(() => { latest.current = { goals, met, background, onGoals, onMarks }; });

  useEffect(() => {
    if (!mayHaveCompanion(location.hostname)) return;
    let open = true;
    let timer = () => {};
    let running = false;
    /** Já houve ligação: se o jogo se calar, volta-se a tentar. */
    let linked = false;
    let rev = "";
    let sent = false;
    const name = bookName(player, index);
    const send = async (known: string) => {
      if (known === name) return;
      // Foi buscar uma play que outro aparelho já mostrou e ainda não a tem: o resumo de lá é melhor do que este.
      const wait = waiting.current;
      if (wait && known.split("|")[5] === wait.scoreID && player.last?.scoreID === wait.had) { sent = false; return; }
      // O jogo é de outro jogador: tenta-se outra vez se este assumir a lista.
      if (!(await mayReplace(known, player))) { sent = false; return; }
      const rows: BookChart[] = [];
      let pause = performance.now();
      for (const chart of index.charts) {
        rows.push(describeChart(chart, player, index));
        // São milhares de mapas: aos bocados, para a página continuar a responder. Escondida não: cada pausa podia durar um minuto.
        if (!document.hidden && performance.now() - pause > 12) { await new Promise((done) => setTimeout(done)); pause = performance.now(); }
        if (!open) return;
      }
      await pushBook(encodeBook(name, rows, player.summary.floor, encodeLast(player, index, latest.current.goals)), companionToken);
    };
    /** O que já foi acertado com o jogo. */
    let agreed: { rev: number; goals: Goals; met: Met[] } | null = null;
    const syncGoals = async () => {
      const game = gameNow.get();
      const { goals: mine, met: myMet } = latest.current;
      if (!game?.goals || (agreed?.rev === game.goals && agreed.goals === mine && agreed.met === myMet) || !(await isOwner(game.book, player))) return;
      const remote = await pullGoals(companionToken);
      if (!open || !remote) return;
      const shared = { userId: player.data.user.id, readAt: player.data.fetchedAt, goals: mine };
      // As escolhas feitas na janela são de quem lá está: só contam para esse jogador.
      const inGame = remote.shared ?? { ...shared, readAt: 0, goals: {} };
      const theirs = inGame.userId === shared.userId && Number(game.book.split("|")[0]) === shared.userId ? withEdits(inGame, remote.edits, index.charts) : inGame;
      const { goals: merged, push } = reconcile(shared, remote.shared || remote.edits.length ? theirs : null);
      const theirMet = remote.shared?.userId === shared.userId ? remote.shared.met ?? [] : [];
      const allMet = mergeMet(myMet, theirMet);
      const newMet = mergeMet(theirMet, myMet) !== theirMet;
      const rev = push || newMet || remote.edits.length ? await pushGoals(remote.rev, encodeGoals({ ...shared, goals: merged, met: allMet }, player, index), companionToken, remote.edits.length > 0) : remote.rev;
      // Se outro aparelho chegou primeiro, a volta seguinte lê os dele e volta a juntar.
      if (!open || rev === null) return;
      agreed = { rev, goals: merged, met: allMet };
      if (!sent) { sent = true; void send(game.book); }
      if (merged !== mine || allMet !== myMet) latest.current.onGoals(merged, allMet);
    };
    /** O mesmo para os favoritos, escondidos e partes marcadas, que são de quem está a jogar neste PC. */
    let noted: { rev: number; version: number } | null = null;
    const syncNotes = async () => {
      const game = gameNow.get();
      const version = readNotesVersion();
      if (!game?.notes || (noted?.rev === game.notes && noted.version === version) || !(await isOwner(game.book, player))) return;
      const remote = await pullNotes(companionToken);
      if (!open || !remote) return;
      const mine = readNotes();
      const merged = mergeNotes(mine, remote.notes);
      if (merged !== mine) { writeNotes(merged); latest.current.onMarks(marksOf(merged)); }
      const rev = mergeNotes(remote.notes, mine) === remote.notes ? remote.rev : await pushNotes(remote.rev, encodeNotes(merged, index.charts), companionToken);
      if (open && rev !== null) noted = { rev, version };
    };
    const loop = async () => {
      if (!document.hidden || latest.current.background) {
        const answer = await pullNow(rev, companionToken);
        if (!open) return;
        if (answer === "offline") { running = false; gameNow.set(null); timer = later(wake, COMPANION_RETRY_MS); return; }
        if (answer !== "same") {
          rev = answer.rev;
          gameNow.set(answer.now);
          if (!sent) { sent = true; void send(answer.now.book); }
        }
        await syncGoals();
        if (open) await syncNotes();
        if (!open) return;
      }
      timer = later(() => void loop(), document.hidden ? COMPANION_HIDDEN_MS : COMPANION_POLL_MS);
    };
    const begin = async () => {
      if (running || !companionToken.get()) return;
      timer();
      running = true;
      const found = await findCompanion();
      if (!open) return;
      if (found) { linked = true; void loop(); return; }
      running = false;
      if (linked || latest.current.background) timer = later(wake, COMPANION_RETRY_MS);
    };
    const wake = () => void begin();
    void begin();
    for (const event of ["focus", PAIRED_EVENT]) addEventListener(event, wake);
    return () => { open = false; gameNow.set(null); timer(); for (const event of ["focus", PAIRED_EVENT]) removeEventListener(event, wake); };
    // Ligar a importação automática com o jogo ainda fechado também o faz começar a procurar.
  }, [player, index, background]);

  const rows = useMemo(() => (now?.gameID
    ? index.charts.filter((c) => c.gameID === now.gameID).map((c) => describeChart(c, player, index, goals[c.chartID]?.target)).sort((a, b) => a.slot - b.slot)
    : []), [now?.gameID, player, index, goals]);
  if (!rows.length) return null;
  return (
    <section className="now-playing card" aria-label={t.companion.now}>
      <p className="hint">{t.companion.now}</p>
      <ul className="rows">
        {rows.map((r) => (
          <li key={r.chart.chartID} data-meter={r.meter || undefined} data-faded={(now!.slot > 0 && r.slot !== now!.slot) || undefined}>
            <div>
              <ChartButton still chartID={r.chart.chartID}><ChartName chartID={r.chart.chartID} title={r.chart.title} difficulty={r.chart.difficulty} level={r.chart.levelNum} /></ChartButton>
              <p className="path">
                <span className="from">{r.record || t.common.never}</span>
                {r.goal && <><span className="arrow" aria-label={t.common.to}>→</span><span className="need">{r.goal}</span>{r.mine && <small className="yours">{t.goal.yours}</small>}</>}
              </p>
            </div>
            {r.goal && <div className="card-gain">{r.gain && <b>{r.gain}</b>}{r.difficulty && <span className="odds" data-meter={r.meter || undefined}><b title={t.recs.forYou}><span aria-hidden="true">▼</span><span className="sr-only">{t.recs.forYou}: </span>{r.difficulty}</b></span>}</div>}
          </li>
        ))}
      </ul>
      <LastPlayLine player={player} />
    </section>
  );
}

/** A play que chegou por último ao Kamaitachi. O plugin mostra a mesma na janela do jogo. */
function LastPlayLine({ player: { last } }: { player: Player }) {
  const { t } = useI18n();
  const { goals } = useContext(GoalsContext);
  const chart = useContext(ChartsById).get(last?.chartID ?? "");
  if (!last || !chart || Date.now() - last.at > LAST_PLAY_MS) return null;
  const { note, points } = notePlay(last);
  return (
    <div className="last-play">
      <p className="hint">{t.companion.last.title}</p>
      <ChartButton still chartID={last.chartID}><ChartName chartID={last.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} /></ChartButton>
      <p><b>{formatScore(last.score)} {LAMP_SHORT[last.lamp]}</b> · {t.companion.last.notes[note](formatScore(points))}{last.gain > 0 && <> · <b className="gain">+{formatVf(last.gain)} VF</b></>}{metBy(last, goals[last.chartID]) && <> · {t.companion.last.goal}</>}</p>
    </div>
  );
}

/**
 * O resumo é do dono da sessão: ver o perfil de outro jogador não o muda. Do mesmo jogador, só se troca
 * por scores mais recentes, porque outro aparelho pode ter uns antigos em cache.
 */
async function mayReplace(book: string, player: Player): Promise<boolean> {
  const [user, readAt] = book.split("|").map(Number);
  return user === player.data.user.id ? (readAt ?? 0) <= player.data.fetchedAt : isOwner(book, player);
}

/** Se o jogo é deste jogador: pelo resumo que lá está ou pela sessão. */
async function isOwner(book: string, player: Player): Promise<boolean> {
  if (!book || Number(book.split("|")[0]) === player.data.user.id) return true;
  const session = await pullSession(0, companionToken);
  return session.state === "changed" && session.shared?.userId === player.data.user.id;
}
