import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { COMPANION_POLL_MS } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { decide, encodeShared, findCompanion, mayHaveCompanion, PAIRED_EVENT, pairCompanion, pullSession, pushSession } from "../lib/companion.ts";
import type { PairResult, Shared, ViewRow } from "../lib/companion.ts";
import { mergeSaved } from "../lib/savedSessions.ts";
import type { SavedSession } from "../lib/savedSessions.ts";
import { companionToken } from "../lib/storage.ts";

export type LinkState = "off" | "code" | "on" | "other";

/** Mantém a lista igual à do jogo e dos outros aparelhos, enquanto o separador Sessão estiver aberto. */
export function useCompanion(shared: Shared, view: ViewRow[], onRemote: (shared: Shared) => void, onSaved: (saved: SavedSession[]) => void) {
  const [state, setState] = useState<LinkState>("off");
  // O ciclo lê sempre os valores mais recentes sem ter de recomeçar.
  const latest = useRef({ shared, view, onRemote, onSaved });
  useEffect(() => { latest.current = { shared, view, onRemote, onSaved }; });
  const takeOver = useRef(false);
  const [round, setRound] = useState(0);
  const again = useCallback(() => setRound((n) => n + 1), []);

  useEffect(() => {
    if (!mayHaveCompanion(location.hostname)) return;
    let open = true;
    let timer = 0;
    let rev = 0;
    let remote: Shared | null = null;
    const step = async (): Promise<LinkState> => {
      const pull = await pullSession(rev, companionToken);
      if (pull.state === "offline") return "off";
      if (pull.state === "denied") { companionToken.set(""); return "code"; }
      if (pull.state === "changed") { rev = pull.rev; remote = pull.shared; }
      if (!open) return "off";
      const { shared: here, view: rows, onRemote: apply, onSaved: keep } = latest.current;
      let mine = here;
      if (remote && remote.userId !== mine.userId && !takeOver.current) return "other";
      // As sessões guardadas juntam-se sempre, seja qual for a lista de hoje que ganha.
      if (remote?.saved && remote.userId === mine.userId) {
        const saved = mergeSaved(mine.saved ?? [], remote.saved);
        if (saved !== mine.saved) { mine = { ...mine, saved }; keep(saved); }
      }
      const todo = remote && remote.userId === mine.userId ? decide(mine, remote) : "push";
      if (todo === "apply") apply(remote!);
      if (todo === "push") {
        const next = await pushSession(rev, encodeShared(mine, rows), companionToken);
        // Se outro aparelho chegou primeiro, a volta seguinte lê a lista dele e volta a comparar.
        if (next !== null) { rev = next; remote = mine; takeOver.current = false; }
      }
      return "on";
    };
    const loop = async () => {
      if (!document.hidden) {
        const next = await step();
        if (!open) return;
        setState(next);
        // Sem plugin ou sem código não insiste: volta a tentar quando a página ganhar o foco.
        if (next === "off" || next === "code") return;
      }
      timer = window.setTimeout(() => void loop(), COMPANION_POLL_MS);
    };
    const begin = async () => {
      window.clearTimeout(timer);
      if (!(await findCompanion())) { if (open) setState("off"); return; }
      if (!open) return;
      if (!companionToken.get()) { setState("code"); return; }
      window.clearTimeout(timer);
      void loop();
    };
    void begin();
    const onFocus = () => { if (stateRef.current === "off") void begin(); };
    addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => { open = false; window.clearTimeout(timer); removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onFocus); };
  }, [round]);
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);

  const pair = useCallback(async (code: string) => {
    const result = await pairCompanion(code, companionToken);
    if (result === "ok") { again(); dispatchEvent(new Event(PAIRED_EVENT)); }
    return result;
  }, [again]);
  const replace = useCallback(() => { takeOver.current = true; }, []);
  return { state, pair, replace };
}

export function CompanionBar({ state, pair, replace }: { state: LinkState; pair: (code: string) => Promise<PairResult>; replace: () => void }) {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const [result, setResult] = useState<PairResult | null>(null);
  if (state === "off") return null;
  if (state === "on") return <p className="companion on" role="status">{t.companion.on}</p>;
  if (state === "other") {
    return <div className="companion"><p>{t.companion.other}</p><button type="button" className="ghost" onClick={replace}>{t.companion.replace}</button></div>;
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void pair(code).then((r) => { setResult(r); setCode(""); });
  };
  return (
    <form className="companion" onSubmit={submit}>
      <label htmlFor="companion-code">{t.companion.ask}</label>
      <div>
        <input id="companion-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="off" maxLength={7} placeholder="000000" />
        <button type="submit" className="ghost primary" disabled={code.replace(/\D/g, "").length !== 6}>{t.companion.connect}</button>
      </div>
      {result && result !== "ok" && <p role="alert">{t.companion[result]}</p>}
    </form>
  );
}
