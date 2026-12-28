import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import { useI18n } from "../i18n/index.tsx";
import type { I18n } from "../i18n/index.tsx";
import { profileUrl } from "../lib/api.ts";
import { companionGone, gameNow, mayHaveCompanion, pushStatus } from "../lib/companion.ts";
import { IMPORT_CLOSED_POLL_MS, IMPORT_LOCKED_MS, IMPORT_RESULT_MS, IMPORT_SHOWN } from "../config.ts";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import type { Target } from "../lib/goals.ts";
import { afterImport, CG_NAMES, CG_SERVICES, checkKey, emptyQueue, IMPORT_WHENS, ImportError, importScores, isPassing, nextImportAt, notePlayed } from "../lib/importer.ts";
import type { CgService, ImportFailure, ImportOutcome, ImportQueue, ImportSetup } from "../lib/importer.ts";
import type { Player } from "../lib/player.ts";
import { later } from "../lib/timer.ts";
import { companionToken, onImportChange, readImportQueue, readImportSetup, writeImportQueue, writeImportSetup } from "../lib/storage.ts";
import { changesSince, takeSnapshot } from "../lib/visits.ts";
import type { Snapshot } from "../lib/visits.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { ChartName, Notice } from "./ui.tsx";

type State = { kind: "idle" | "busy" } | { kind: "done"; count: number; before: Snapshot | null } | { kind: "error"; why: ImportFailure; detail: string };
const failure = (e: unknown): State & { kind: "error" } =>
  (e instanceof ImportError ? { kind: "error", why: e.kind, detail: e.detail } : { kind: "error", why: "failed", detail: "" });

/** Um só separador importa de cada vez. Sem esta função do browser (telemóvel por http), vale a fila guardada. */
async function alone(work: () => Promise<boolean>): Promise<boolean | "taken"> {
  if (!("locks" in navigator)) return work();
  return navigator.locks.request("vf-import", { ifAvailable: true }, (lock) => (lock ? work() : "taken" as const));
}

/** Se o jogo está fechado. Só se vê quando `wanted`, e à segunda vez seguida, porque a ligação também falha por instantes. */
function useGameClosed(wanted: boolean): boolean {
  const linked = useSyncExternalStore(gameNow.subscribe, () => gameNow.get() !== null);
  const [closed, setClosed] = useState(false);
  const look = wanted && !linked && mayHaveCompanion(location.hostname);
  useEffect(() => {
    if (!look) return;
    let live = true;
    let times = 0;
    let cancel = () => {};
    const again = async () => {
      times = (await companionGone()) ? times + 1 : 0;
      if (!live) return;
      setClosed(times > 1);
      cancel = later(() => void again(), IMPORT_CLOSED_POLL_MS);
    };
    void again();
    return () => { live = false; cancel(); setClosed(false); };
  }, [look]);
  return look && closed;
}

/**
 * Importação de scores do jogador que está no ecrã.
 * `refresh`: lê os scores outra vez; com `cached`, basta os que outro separador acabou de ler.
 */
export function useImport(player: Player | null, refresh: (cached?: boolean) => Promise<void>, { t, dates }: I18n) {
  const userId = player?.data.user.id ?? 0;
  const [setup, setSetup] = useState<ImportSetup | null>(() => readImportSetup(userId));
  const [state, setState] = useState<State>({ kind: "idle" });
  const [queue, setQueue] = useState<ImportQueue | null>(() => readImportQueue(userId));
  const [shown, setShown] = useState(userId);
  if (shown !== userId) { setShown(userId); setSetup(readImportSetup(userId)); setState({ kind: "idle" }); setQueue(readImportQueue(userId)); }

  const when = setup?.works ? setup.when : "never";
  const playedNow = !!queue && queue.seen > queue.started;
  const closed = useGameClosed(when !== "never" && (playedNow || !!queue?.plays.length));
  const now = useRef({ userId, setup, refresh, queue, closed, player });
  useEffect(() => { now.current = { userId, setup, refresh, queue, closed, player }; });
  const change = useCallback((id: number, next: ImportSetup | null) => {
    writeImportSetup(id, next);
    if (now.current.userId === id) { now.current.setup = next; setSetup(next); }
  }, []);

  /** Muda a fila a partir do que está guardado, que outro separador pode ter mudado entretanto. */
  const edit = useCallback((id: number, next: (q: ImportQueue | null) => ImportQueue) => {
    const mine = now.current.queue?.userId === id ? now.current.queue : null;
    const old = readImportQueue(id) ?? mine;
    const q = next(old);
    if (q !== old) writeImportQueue(q);
    if (now.current.userId === id) { now.current.queue = q; setQueue(q); }
  }, []);
  useEffect(() => onImportChange(() => {
    const { userId: id, queue: old } = now.current;
    setSetup(readImportSetup(id));
    const q = readImportQueue(id);
    if (!q) return;
    now.current.queue = q;
    setQueue(q);
    if (q.got > (old?.got ?? 0)) void now.current.refresh(true);
  }), []);

  const running = useRef(false);
  /** Muda para voltar a ver a fila quando outro separador estava a importar. */
  const [look, setLook] = useState(0);
  /** Devolve true se correu bem. Uma de cada vez. */
  const run = useCallback(async (byHand: boolean): Promise<boolean> => {
    const mine = now.current.setup;
    if (!mine || running.current) return false;
    running.current = true;
    // Entretanto o jogador pode ter aberto outro perfil ou mudado a chave: o resultado já não é para aqui.
    const current = () => now.current.setup?.key === mine.key;
    const work = async (): Promise<boolean> => {
      const first = readImportQueue(mine.userId) ?? now.current.queue ?? emptyQueue(mine.userId);
      const due = nextImportAt(first, mine.works ? mine.when : "never", now.current.closed);
      // Outro separador já tratou disto.
      if (!byHand && (due === null || due > Date.now())) { edit(mine.userId, () => first); return false; }
      edit(mine.userId, (q) => ({ ...(q ?? first), last: Date.now() }));
      const finish = (outcome: ImportOutcome) => edit(mine.userId, (q) => afterImport(q ?? first, outcome, byHand, Date.now()));
      const { player: old } = now.current;
      const before = old && takeSnapshot(old.summary, old.data.fetchedAt);
      setState({ kind: "busy" });
      try {
        const count = await importScores(mine, byHand);
        if (current()) {
          if (byHand && !mine.works) change(mine.userId, { ...now.current.setup!, works: true });
          if (count || byHand) await now.current.refresh();
        }
        // Só depois de ler os scores: é o sinal para os outros separadores os irem buscar.
        finish(count);
        if (!current()) return false;
        setState({ kind: "done", count, before });
        return true;
      } catch (e) {
        const error = failure(e);
        finish(isPassing(error.why) ? "passing" : "fatal");
        if (!current()) return false;
        setState(error);
        if (!isPassing(error.why)) change(mine.userId, { ...now.current.setup!, works: false });
        return false;
      }
    };
    try {
      const done = await alone(work);
      if (done !== "taken") return done;
      if (byHand) setState({ kind: "error", why: "busy", detail: "" });
      else later(() => setLook((n) => n + 1), IMPORT_LOCKED_MS);
      return false;
    } finally { running.current = false; }
  }, [change, edit]);

  // Cada play que o jogo conta fica à espera da sua importação, mesmo que a página só tenha aberto depois dela.
  const linked = useSyncExternalStore(gameNow.subscribe, () => gameNow.get() !== null);
  const played = useSyncExternalStore(gameNow.subscribe, () => gameNow.get()?.played ?? 0);
  const started = useSyncExternalStore(gameNow.subscribe, () => gameNow.get()?.started ?? 0);
  const mineId = setup?.userId ?? 0;
  useEffect(() => {
    if (linked && mineId) edit(mineId, (q) => notePlayed(q, mineId, { played, started }, when !== "never", Date.now()));
  }, [linked, played, started, when, mineId, edit]);
  const busy = state.kind === "busy";
  const next = queue && setup ? nextImportAt(queue, when, closed) : null;
  useEffect(() => {
    if (next === null || busy) return;
    // A folga evita que um temporizador adiantado deixe a mesma play para outra importação. Sem bloqueio entre
    // separadores é ao calhas, para um deles chegar primeiro e o outro já ver a fila mudada.
    const slack = 250 + ("locks" in navigator ? 0 : Math.random() * 5000);
    return later(() => void run(false), Math.max(0, next - Date.now()) + slack);
  }, [next, busy, run, look]);

  /** O que se segue, numa frase: a próxima importação ou as músicas que esperam pelo fim do jogo. */
  const coming = !queue || busy ? "" : next !== null ? (queue.tries ? t.importer.again : t.importer.next)(dates.time(next))
    : when === "close" && queue.plays.length ? t.importer.waiting(queue.plays.length) : "";
  const latest = queue?.ok ? `${t.importer.done(queue.count)} ${dates.time(queue.ok)}` : "";
  // O mesmo na janela do jogo. Sai da fila, para todos os separadores dizerem o mesmo.
  const status = !setup ? "" : busy ? t.importer.running : coming || (queue?.failed ? t.importer.stopped : latest);
  const until = busy ? 0 : next ?? (coming || queue?.failed ? Infinity : (queue?.ok ?? 0) + IMPORT_RESULT_MS);
  useEffect(() => {
    const seconds = until === Infinity ? 6 * 3600 : until === 0 ? 240 : (until - Date.now()) / 1000 + 60;
    if (linked && mineId && seconds > 0) void pushStatus(status, seconds, companionToken);
  }, [linked, mineId, status, until]);

  /** O jogo fechou e já se importou tudo o que se jogou: a hora a que ele tinha aberto. Senão, 0. */
  const over = closed && playedNow && !busy && !queue.plays.length ? queue.started : 0;
  return { over, setup, state, change, run, background: when !== "never", coming, last: queue?.ok ?? 0 };
}

const result = ({ score, lamp }: Target) => `${formatScore(score)} ${LAMP_SHORT[lamp]}`;
/** Os recordes que a importação trouxe, e quanto subiu o volforce. */
function Imported({ count, before, player }: { count: number; before: Snapshot | null; player: Player }) {
  const { t } = useI18n();
  const changes = useMemo(() => changesSince(before, player.summary), [before, player]);
  if (!count || !changes) return null;
  if (!changes.improved.length) return <p className="hint">{t.importer.noRecords}</p>;
  return (
    <div className="card">
      <p className="big-line">{changes.gain > 0 && <><b>+{formatVf(changes.gain)}</b> VF · </>}{t.today.improved(changes.improved.length, changes.fresh)}</p>
      <ul className="rows">
        {changes.improved.slice(0, IMPORT_SHOWN).map(({ current, before: old }) => (
          <li key={current.pb.chartID}>
            <div>
              <ChartButton chartID={current.pb.chartID}><ChartName chartID={current.pb.chartID} title={current.song.title} difficulty={current.chart.difficulty} level={current.chart.levelNum} /></ChartButton>
              <p className="path"><span className="from">{old ? result(old) : t.common.never}</span><span className="arrow" aria-label={t.common.to}>→</span><span className="need">{result(current.pb.scoreData)}</span></p>
            </div>
            <div className="card-gain"><small>VF {formatVf(current.vf)}</small></div>
          </li>
        ))}
      </ul>
      {changes.improved.length > IMPORT_SHOWN && <p className="hint">{t.importer.others(changes.improved.length - IMPORT_SHOWN)}</p>}
    </div>
  );
}

export function ImportScores({ player, link }: { player: Player; link: ReturnType<typeof useImport> }) {
  const { user } = player.data;
  const { t, dates } = useI18n();
  const { setup, state, change, run, coming, last } = link;
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [service, setService] = useState<CgService | "">("");
  const [checking, setChecking] = useState(false);
  const [refused, setRefused] = useState<{ why: ImportFailure; detail: string } | null>(null);
  const linked = companionToken.get() !== "";

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!service) return;
    setChecking(true);
    setRefused(null);
    try {
      await checkKey(key.trim(), user.id);
      change(user.id, { key: key.trim(), userId: user.id, service, when: "song", works: false });
      setKey("");
      // A primeira faz-se logo: é ela que deixa importar sozinho a seguir.
      void run(true);
    } catch (err) { setRefused(failure(err)); }
    setChecking(false);
  };
  const problem = (why: ImportFailure, detail: string) => (
    <Notice tone="error">{t.importer.errors[why]}{detail && (why === "failed" || why === "busy" || why === "server") && <> <small lang="en">({detail})</small></>}</Notice>
  );

  if (!setup) {
    return (
      <details className="import" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{t.importer.title}</summary>
        {open && (
          <form onSubmit={(e) => void save(e)}>
            <p>{t.importer.intro}</p>
            {linked && <p><b>{t.importer.elsewhere}</b></p>}
            <ol>
              <li>{t.importer.stepCg}</li>
              <li><a href={`${profileUrl(user)}/integrations`} target="_blank" rel="noreferrer">{t.importer.openKeys}</a> {t.importer.stepKey}</li>
              <li>{t.importer.stepPaste}</li>
            </ol>
            <div className="import-fields">
              <label>{t.importer.service}
                <select value={service} required onChange={(e) => setService(e.target.value as CgService)}>
                  <option value="" disabled>{t.importer.choose}</option>
                  {CG_SERVICES.map((s) => <option key={s} value={s}>{CG_NAMES[s]}</option>)}
                </select>
              </label>
              <label>{t.importer.key}<input type="password" value={key} required onChange={(e) => setKey(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
              <button type="submit" className="ghost primary" disabled={checking || !key.trim() || !service}>{checking ? t.importer.checking : t.importer.save}</button>
            </div>
            <p className="hint">{t.importer.privacy}</p>
            {refused && problem(refused.why, refused.detail)}
          </form>
        )}
      </details>
    );
  }
  return (
    <section className="import on" aria-label={t.importer.title}>
      <div className="import-row">
        <button type="button" className="ghost primary" disabled={state.kind === "busy"} onClick={() => void run(true)}>{state.kind === "busy" ? t.importer.running : t.importer.go}</button>
        <span role="status">{state.kind === "done" ? `${t.importer.done(state.count)} ${dates.time(last)}` : state.kind === "idle" && last ? t.importer.last(dates.dateTime(last)) : ""}</span>
      </div>
      {state.kind === "error" && problem(state.why, state.detail)}
      {coming && <p className="hint">{coming}</p>}
      {state.kind === "done" && <Imported count={state.count} before={state.before} player={player} />}
      <details className="import-options">
        <summary>{t.importer.options}</summary>
        {linked && (
          <>
            <p id="import-when">{t.importer.when}</p>
            <div className="choices" role="group" aria-labelledby="import-when">
              {IMPORT_WHENS.map((w) => <button type="button" key={w} aria-pressed={setup.when === w} onClick={() => change(user.id, { ...setup, when: w })}>{t.importer.whens[w]}</button>)}
            </div>
            {setup.when !== "never" && <p className="hint">{!setup.works ? t.importer.autoFirst : setup.when === "song" ? t.importer.autoHint : t.importer.closeHint}</p>}
          </>
        )}
        <div className="import-fields">
          <label>{t.importer.service}
            <select value={setup.service} disabled={state.kind === "busy"} onChange={(e) => change(user.id, { ...setup, service: e.target.value as CgService })}>
              {CG_SERVICES.map((s) => <option key={s} value={s}>{CG_NAMES[s]}</option>)}
            </select>
          </label>
          <button type="button" className="ghost" onClick={() => { change(user.id, null); setOpen(true); }}>{t.importer.forget}</button>
        </div>
      </details>
    </section>
  );
}
