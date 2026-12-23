import { useEffect, useState } from "react";
import { useI18n } from "../i18n/index.tsx";

/** Evento do Chrome, Edge e Android; os outros browsers instalam pelo próprio menu. */
interface InstallPrompt extends Event {
  prompt: () => Promise<unknown>;
}

export function InstallButton() {
  const { t } = useI18n();
  const [ready, setReady] = useState<InstallPrompt | null>(null);
  useEffect(() => {
    const keep = (e: Event) => { e.preventDefault(); setReady(e as InstallPrompt); };
    const done = () => setReady(null);
    addEventListener("beforeinstallprompt", keep);
    addEventListener("appinstalled", done);
    return () => { removeEventListener("beforeinstallprompt", keep); removeEventListener("appinstalled", done); };
  }, []);
  if (!ready) return null;
  return <p><button type="button" className="link" onClick={() => { void ready.prompt(); setReady(null); }}>{t.app.install}</button></p>;
}
