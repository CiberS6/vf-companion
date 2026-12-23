import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n/index.tsx";
import type { Messages } from "../i18n/index.tsx";
import { gameNow, pickSong } from "../lib/companion.ts";
import type { Now } from "../lib/companion.ts";
import { companionToken } from "../lib/storage.ts";
import type { ChartEntry } from "../lib/types.ts";
import { ChartsById } from "./ui.tsx";

/** Último mapa pedido neste aparelho, para o aviso ao fundo da página. */
interface Asked { chart: ChartEntry; failed: boolean; at: number }
let asked: Asked | null = null;
const listeners = new Set<() => void>();
const setAsked = (next: Asked) => { asked = next; for (const tell of listeners) tell(); };
const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

const useGame = () => useSyncExternalStore(gameNow.subscribe, gameNow.get);
const useAsked = () => useSyncExternalStore(subscribe, () => asked);

const isMoving = (now: Now, chart: ChartEntry) => now.pick.gameID === chart.gameID && now.pick.state === "moving";
async function ask(chart: ChartEntry, now: Now) {
  const ok = await pickSong(isMoving(now, chart) ? 0 : chart.gameID, companionToken);
  setAsked({ chart, failed: !ok, at: Date.now() });
}

function note(chart: ChartEntry, now: Now, last: Asked | null, t: Messages): string | null {
  if (last?.failed && last.chart.gameID === chart.gameID) return t.companion.offline;
  const { state, gameID } = now.pick;
  if (gameID !== chart.gameID) return null;
  if (state === "done") return now.gameID === chart.gameID ? t.companion.pick.done(`${chart.difficulty} ${chart.levelNum}`) : null;
  if (state === "missing") return t.companion.pick.missing(String(Math.floor(chart.levelNum)));
  return state === "idle" ? null : t.companion.pick[state];
}

/** "Ir para a música no jogo", por extenso. Só aparece com o plugin ligado. */
export function PickButton({ chart }: { chart: ChartEntry }) {
  const { t } = useI18n();
  const now = useGame();
  const last = useAsked();
  if (!now) return null;
  const text = note(chart, now, last, t);
  return (
    <div className="pick">
      <button type="button" className="ghost primary" onClick={() => void ask(chart, now)}>{isMoving(now, chart) ? t.companion.pick.stop : t.companion.pick.go}</button>
      {text && <span className="pick-note" role="status">{text}</span>}
    </div>
  );
}

/** O mesmo, em pequeno, ao lado do nome do mapa em qualquer lista. */
export function PickIcon({ chartID }: { chartID: string }) {
  const { t } = useI18n();
  const now = useGame();
  const chart = useContext(ChartsById).get(chartID);
  if (!now || !chart) return null;
  const moving = isMoving(now, chart);
  const label = `${moving ? t.companion.pick.stop : t.companion.pick.go}: ${chart.title}`;
  return (
    <button type="button" className="pick-icon" aria-label={label} title={label} data-here={now.gameID === chart.gameID || undefined} onClick={() => void ask(chart, now)}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        {moving ? <path d="M6 6h12v12H6z" fill="currentColor" /> : <path d="M4 12h14M12 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
      </svg>
    </button>
  );
}

const TOAST_MS = 6000;
/** Resultado do último salto, ao fundo da página durante uns segundos. */
export function PickToast() {
  const { t } = useI18n();
  const now = useGame();
  const last = useAsked();
  const [gone, setGone] = useState<Asked | null>(null);
  useEffect(() => {
    if (!last) return;
    const timer = window.setTimeout(() => setGone(last), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [last]);
  const text = now && last && last !== gone ? note(last.chart, now, last, t) : null;
  return <div className="pick-toast" role="status">{text && <p><b>{last!.chart.title}</b> {text}</p>}</div>;
}
