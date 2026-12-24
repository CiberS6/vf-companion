import { useState } from "react";
import { SESSION_RECENT_MS } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { errorKind, loadSessionList, loadSessions } from "../lib/api.ts";
import type { ApiErrorKind } from "../lib/api.ts";
import type { Player } from "../lib/player.ts";
import { replaySessions } from "../lib/plays.ts";
import type { PlaySession } from "../lib/types.ts";
import { SessionRecap } from "./SessionRecap.tsx";
import { Notice } from "./ui.tsx";

/** Lista toda feita: lembra de importar os scores e, num só botão, atualiza e mostra o resumo da sessão. */
export function Finished({ player, importing, onRefresh }: { player: Player; importing: boolean; onRefresh: () => Promise<void> }) {
  const { t } = useI18n();
  const { user } = player.data;
  const [session, setSession] = useState<PlaySession | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "none" | ApiErrorKind>("idle");
  const update = async () => {
    setState("busy");
    try {
      await onRefresh();
      const latest = (await loadSessionList(user.id))[0];
      // Uma sessão antiga quer dizer que a de hoje ainda não foi importada.
      if (!latest || Date.now() - latest.timeEnded > SESSION_RECENT_MS) { setSession(null); setState("none"); return; }
      setSession((await loadSessions([latest.sessionID]))[0] ?? null);
      setState("idle");
    } catch (e) { setState(errorKind(e)); }
  };
  const [replayed] = session ? replaySessions([session], player.summary.rated) : [];
  return (
    <div className="card finished">
      <h3>{t.session.finished.title}</h3>
      {!importing && <p>{t.session.finished.text}</p>}
      <button type="button" className="ghost primary" disabled={state === "busy"} onClick={() => void update()}>{state === "busy" ? t.app.reading : t.session.finished.update}</button>
      {state === "none" && <Notice>{t.session.finished.none}</Notice>}
      {state !== "idle" && state !== "busy" && state !== "none" && <Notice tone="error">{t.errors[state](user.username)}</Notice>}
      {replayed && <SessionRecap session={replayed} player={player} />}
    </div>
  );
}
