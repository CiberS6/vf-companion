import { useEffect, useState } from "react";
import { GAME_CLOSED_POLL_MS } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { companionGone, mayHaveCompanion } from "../lib/companion.ts";
import { Notice } from "./ui.tsx";

/**
 * A app do plugin só é servida com o jogo aberto. Sem ele, o browser mostra a última cópia que guardou, que pode
 * ser de uma versão antiga: di-lo, e quando o jogo volta propõe recarregar.
 */
export function GameClosed() {
  const { t } = useI18n();
  const [state, setState] = useState<"open" | "closed" | "back">("open");
  useEffect(() => {
    if (!mayHaveCompanion(location.hostname)) return;
    let live = true;
    const look = async () => {
      if (document.hidden) return;
      const gone = await companionGone();
      if (live) setState((s) => (gone ? "closed" : s === "open" ? "open" : "back"));
    };
    void look();
    const timer = window.setInterval(() => void look(), GAME_CLOSED_POLL_MS);
    const now = () => void look();
    document.addEventListener("visibilitychange", now);
    return () => { live = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", now); };
  }, []);
  if (state === "open") return null;
  return (
    <Notice>
      {t.companion.closed[state]}{" "}
      {state === "back" && <button type="button" className="link" onClick={() => location.reload()}>{t.companion.closed.reload}</button>}
    </Notice>
  );
}
