import { useState } from "react";
import type { ChangeEvent } from "react";
import { useI18n } from "../i18n/index.tsx";
import { BACKUP_APP, countBackup, makeBackup, parseBackup, restoreBackup } from "../lib/backup.ts";
import type { Backup } from "../lib/backup.ts";
import { Notice } from "./ui.tsx";

const DONE_KEY = "vf:restored";
/** Diz, depois de a página recarregar, que os dados foram carregados. */
const wasRestored = () => {
  try { const yes = sessionStorage.getItem(DONE_KEY) !== null; sessionStorage.removeItem(DONE_KEY); return yes; } catch { return false; }
};

/** Guardar num ficheiro o que o jogador fez na app, e voltar a carregá-lo aqui ou noutro sítio. */
export function BackupData() {
  const { t, dates } = useI18n();
  const [restored] = useState(wasRestored);
  const [found, setFound] = useState<Backup | null>(null);
  const [failed, setFailed] = useState(false);

  const save = () => {
    const now = new Date();
    const url = URL.createObjectURL(new Blob([JSON.stringify(makeBackup(now.getTime()))], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${BACKUP_APP}-${now.toLocaleDateString("sv")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const open = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    const backup = parseBackup(await file.text().catch(() => ""));
    // Para se poder escolher outra vez o mesmo ficheiro.
    input.value = "";
    setFound(backup);
    setFailed(!backup);
  };
  const load = () => {
    restoreBackup(found!);
    try { sessionStorage.setItem(DONE_KEY, "1"); } catch { /* modo privado */ }
    // Recarrega já: o que está no ecrã é o de antes, e voltaria a ser guardado por cima.
    location.reload();
  };
  const count = found && countBackup(found);
  return (
    <details className="backup" open={restored || undefined}>
      <summary>{t.backup.title}</summary>
      <p>{t.backup.hint}</p>
      <div className="mark-buttons">
        <button type="button" className="ghost" onClick={save}>{t.backup.save}</button>
        <label className="ghost file">{t.backup.open}<input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => void open(e)} /></label>
      </div>
      {restored && <p role="status">{t.backup.done}</p>}
      {failed && <Notice tone="error">{t.backup.failed}</Notice>}
      {found && count && (
        <Notice>
          <p>{t.backup.found(dates.dateTime(found.at))}</p>
          <p>{(Object.keys(count) as (keyof typeof count)[]).map((k) => `${t.backup.counts[k]}: ${count[k]}`).join(" · ")}</p>
          <p>{t.backup.merge}</p>
          <div className="mark-buttons">
            <button type="button" className="ghost primary" onClick={load}>{t.backup.load}</button>
            <button type="button" className="ghost" onClick={() => setFound(null)}>{t.common.close}</button>
          </div>
        </Notice>
      )}
    </details>
  );
}
