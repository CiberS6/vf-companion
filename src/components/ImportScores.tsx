import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import { useI18n } from "../i18n/index.tsx";
import { profileUrl } from "../lib/api.ts";
import { gameNow } from "../lib/companion.ts";
import { IMPORT_AFTER_PLAY_MS } from "../config.ts";
import { CG_NAMES, CG_SERVICES, checkKey, ImportError, importScores, isPassing, nextImportAt, playTime, stillWaiting } from "../lib/importer.ts";
import type { CgService, ImportFailure, ImportSetup } from "../lib/importer.ts";
import type { ApiUser } from "../lib/types.ts";
import { later } from "../lib/timer.ts";
import { companionToken, readImportedStart, readImportSetup, writeImportedStart, writeImportSetup } from "../lib/storage.ts";
import { Notice } from "./ui.tsx";

type State = { kind: "idle" | "busy" } | { kind: "done"; count: number; at: number } | { kind: "error"; why: ImportFailure; detail: string };
const failure = (e: unknown): State & { kind: "error" } =>
  (e instanceof ImportError ? { kind: "error", why: e.kind, detail: e.detail } : { kind: "error", why: "failed", detail: "" });

/** Importação de scores do jogador que está no ecrã. `setup` é null se a chave não for dele. */
export function useImport(userId: number, refresh: () => Promise<void>) {
  const [saved, setSaved] = useState<ImportSetup | null>(readImportSetup);
  const [state, setState] = useState<State>({ kind: "idle" });
  const setup = saved?.userId === userId ? saved : null;
  const change = useCallback((next: ImportSetup | null) => { writeImportSetup(next); setSaved(next); }, []);
  const now = useRef({ userId, setup, refresh });
  useEffect(() => { now.current = { userId, setup, refresh }; });
  const [shown, setShown] = useState(userId);
  if (shown !== userId) { setShown(userId); setState({ kind: "idle" }); }

  const running = useRef(false);
  const last = useRef(0);
  const [plays, setPlays] = useState<number[]>([]);
  /** Devolve true se correu bem. Uma de cada vez. */
  const run = useCallback(async (byHand: boolean): Promise<boolean> => {
    const mine = now.current.setup;
    if (!mine || running.current) return false;
    running.current = true;
    last.current = Date.now();
    setPlays((p) => stillWaiting(p, last.current));
    setState({ kind: "busy" });
    // Entretanto o jogador pode ter aberto outro perfil ou mudado a chave: o resultado já não é para aqui.
    const current = () => now.current.setup?.key === mine.key;
    try {
      const count = await importScores(mine, byHand);
      if (!current()) return false;
      // Já apanhou tudo o que havia: não repete por causa do jogo ter aberto.
      const started = gameNow.get()?.started;
      if (started) writeImportedStart(started);
      if (byHand && !mine.works) change({ ...now.current.setup!, works: true });
      if (count || byHand) await now.current.refresh();
      if (current()) setState({ kind: "done", count, at: Date.now() });
      return true;
    } catch (e) {
      if (!current()) return false;
      const error = failure(e);
      setState(error);
      if (!isPassing(error.why)) change({ ...now.current.setup!, works: false });
      return false;
    } finally { running.current = false; }
  }, [change]);

  // Cada play nova que o jogo conta fica à espera da sua importação.
  const played = useSyncExternalStore(gameNow.subscribe, () => gameNow.get()?.played ?? null);
  const seen = useRef<number | null>(null);
  const auto = !!setup?.auto && setup.works;
  const onStart = !!setup?.onStart && setup.works;
  useEffect(() => {
    if (played === null) return;
    if (seen.current !== null && played > seen.current && auto) setPlays((p) => [...p, playTime(played, Date.now())]);
    seen.current = played;
  }, [played, auto]);
  // O jogo abriu: uma importação, sem esperar por nenhuma música.
  const started = useSyncExternalStore(gameNow.subscribe, () => gameNow.get()?.started ?? null);
  useEffect(() => {
    if (!started || !onStart || readImportedStart() === started) return;
    writeImportedStart(started);
    setPlays((p) => [...p, Date.now() - IMPORT_AFTER_PLAY_MS]);
  }, [started, onStart]);
  const busy = state.kind === "busy";
  useEffect(() => {
    const at = (auto || onStart) && !busy ? nextImportAt(plays, last.current) : null;
    if (at === null) return;
    // A folga evita que um temporizador adiantado deixe a mesma play para outra importação.
    return later(() => void run(false), Math.max(0, at - Date.now()) + 250);
  }, [plays, auto, onStart, busy, run]);

  return { setup, state, change, run, background: auto || onStart };
}

export function ImportScores({ user, link }: { user: ApiUser; link: ReturnType<typeof useImport> }) {
  const { t, dates } = useI18n();
  const { setup, state, change, run } = link;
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
      change({ key: key.trim(), userId: user.id, service, auto: true, onStart: true, works: false });
      setKey("");
    } catch (err) { setRefused(failure(err)); }
    setChecking(false);
  };
  const problem = (why: ImportFailure, detail: string) => (
    <Notice tone="error">{t.importer.errors[why]}{detail && (why === "failed" || why === "busy") && <> <small lang="en">({detail})</small></>}</Notice>
  );

  if (!setup) {
    return (
      <details className="import" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>{t.importer.title}</summary>
        {open && (
          <form onSubmit={(e) => void save(e)}>
            <p>{t.importer.intro}</p>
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
        <span role="status">{state.kind === "done" ? `${t.importer.done(state.count)} ${dates.time(state.at)}` : ""}</span>
      </div>
      {state.kind === "error" && problem(state.why, state.detail)}
      {linked && (
        <label className="import-auto"><input type="checkbox" checked={setup.auto} onChange={(e) => change({ ...setup, auto: e.target.checked })} /> {t.importer.auto}</label>
      )}
      {linked && (
        <label className="import-auto"><input type="checkbox" checked={setup.onStart} onChange={(e) => change({ ...setup, onStart: e.target.checked })} /> {t.importer.onStart}</label>
      )}
      {linked && (setup.auto || setup.onStart) && <p className="hint">{setup.works ? t.importer.autoHint : t.importer.autoFirst}</p>}
      <p className="hint">{t.importer.from(CG_NAMES[setup.service])} <button type="button" className="link" onClick={() => { change(null); setOpen(true); }}>{t.importer.forget}</button></p>
    </section>
  );
}
