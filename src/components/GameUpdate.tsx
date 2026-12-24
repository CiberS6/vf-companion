import { useCallback, useEffect, useState } from "react";
import { UPDATE_POLL_MS, UPDATE_WAIT_MS, UPDATES_URL } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { installUpdate, mayHaveCompanion, PAIRED_EVENT, pullUpdate } from "../lib/companion.ts";
import type { GameUpdate as Update } from "../lib/companion.ts";
import { companionToken } from "../lib/storage.ts";

/** Aviso de uma versão nova do plugin. Só instala quando o jogador carrega no botão. */
export function GameUpdate() {
  const { t } = useI18n();
  const [update, setUpdate] = useState<Update | null>(null);
  const look = useCallback(async () => { if (companionToken.get()) setUpdate(await pullUpdate(companionToken)); }, []);

  useEffect(() => {
    if (!mayHaveCompanion(location.hostname)) return;
    const again = () => { if (!document.hidden) void look(); };
    again();
    // O plugin só pergunta uns segundos depois de o jogo abrir.
    const later = window.setTimeout(again, UPDATE_WAIT_MS);
    addEventListener(PAIRED_EVENT, again);
    document.addEventListener("visibilitychange", again);
    return () => { window.clearTimeout(later); removeEventListener(PAIRED_EVENT, again); document.removeEventListener("visibilitychange", again); };
  }, [look]);

  const working = update?.state === "working";
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => void look(), UPDATE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [working, look]);

  if (!update?.latest) return null;
  const { state, latest } = update;
  const install = () => {
    setUpdate({ state: "working", latest });
    void installUpdate(companionToken).then((ok) => { if (!ok) setUpdate({ state: "failed", latest }); });
  };
  if (working) return <p className="companion on" role="status">{t.companion.update.working}</p>;
  if (state === "done") return <p className="companion on" role="status">{t.companion.update.done(latest)}</p>;
  return (
    <div className="companion on">
      <p role={state === "failed" ? "alert" : "status"}>{state === "failed" ? t.companion.update.failed : t.companion.update.available(latest)}</p>
      <div>
        <button type="button" className="ghost primary" onClick={install}>{t.companion.update.go}</button>
        <a className="ghost" href={UPDATES_URL} target="_blank" rel="noreferrer">{t.companion.update.changes}</a>
      </div>
    </div>
  );
}
