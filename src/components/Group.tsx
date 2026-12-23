import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { GROUP_MAX, PLAYER_CACHE_MS } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { errorKind, loadFriend, loadVolforce } from "../lib/api.ts";
import type { ApiErrorKind } from "../lib/api.ts";
import { formatVf } from "../lib/format.ts";
import type { Player } from "../lib/player.ts";
import { readGroup, writeGroup } from "../lib/storage.ts";
import type { Friend } from "../lib/storage.ts";
import { volforceClass } from "../lib/volforce.ts";
import { Notice } from "./ui.tsx";

type Problem = { kind: ApiErrorKind | "already"; name: string } | { kind: "refresh"; name: string };

export function Group({ player, onCompare }: { player: Player; onCompare: (name: string) => void }) {
  const { t, dates } = useI18n();
  const { user, fetchedAt } = player.data;
  const [group, setGroup] = useState<Friend[]>(readGroup);
  useEffect(() => writeGroup(group), [group]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // Quem está a ver entra sempre na tabela, com os scores que já foram lidos.
  const me: Friend = { id: user.id, name: user.username, total: player.summary.total, at: fetchedAt };
  const friends = group.filter((f) => f.id !== user.id);
  const rows = [me, ...friends].sort((a, b) => b.total - a.total);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const wanted = name.trim();
    if (!wanted) return;
    if (rows.some((f) => f.name.toLowerCase() === wanted.toLowerCase())) { setProblem({ kind: "already", name: wanted }); return; }
    setBusy(true);
    setProblem(null);
    try {
      const friend = await loadFriend(wanted);
      setGroup((old) => [...old.filter((f) => f.id !== friend.id), { ...friend, at: Date.now() }]);
      setName("");
    } catch (error) {
      setProblem({ kind: errorKind(error), name: wanted });
    } finally {
      setBusy(false);
    }
  };

  // Um de cada vez, só quem já passou do prazo da cache, e para se o Kamaitachi pedir para abrandar.
  const refresh = async () => {
    setBusy(true);
    setProblem(null);
    const failed: string[] = [];
    for (const friend of friends) {
      if (Date.now() - friend.at < PLAYER_CACHE_MS) continue;
      try {
        const total = await loadVolforce(friend.id);
        setGroup((old) => old.map((f) => (f.id === friend.id ? { ...f, total, at: Date.now() } : f)));
      } catch (error) {
        const kind = errorKind(error);
        if (kind === "rate-limited" || kind === "offline") { setProblem({ kind, name: friend.name }); setBusy(false); return; }
        failed.push(friend.name);
      }
    }
    if (failed.length) setProblem({ kind: "refresh", name: failed.join(", ") });
    setBusy(false);
  };

  return (
    <>
      <p className="hint">{t.group.hint}</p>
      {friends.length < GROUP_MAX ? (
        <form className="rival-form" onSubmit={(e) => void add(e)}>
          <label htmlFor="friend" className="sr-only">{t.app.name}</label>
          <input id="friend" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.app.name} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <button type="submit" className="ghost" disabled={busy || !name.trim()}>{busy ? t.app.reading : t.group.add}</button>
        </form>
      ) : <Notice>{t.group.full(GROUP_MAX)}</Notice>}
      {problem && (
        <Notice tone="error">
          {problem.kind === "already" ? t.group.already : problem.kind === "refresh" ? t.group.failed(problem.name) : t.errors[problem.kind](problem.name)}
        </Notice>
      )}
      <ol className="rows group-table">
        {rows.map((f, i) => {
          const { name: cls, tier } = volforceClass(f.total);
          const mine = f.id === user.id;
          return (
            <li key={f.id} data-class={cls}>
              <span className="pos">{i + 1}</span>
              <div>
                <b>{f.name}</b>{mine && <small> ({t.group.you})</small>}
                <p className="hint">{t.group.readAt(dates.dateTime(f.at))}</p>
                {!mine && (
                  <p className="group-actions">
                    <button type="button" className="link" onClick={() => onCompare(f.name)}>{t.group.duel}</button>
                    <button type="button" className="link" aria-label={t.group.removeName(f.name)} onClick={() => setGroup(group.filter((g) => g.id !== f.id))}>{t.common.remove}</button>
                  </p>
                )}
              </div>
              <div className="card-gain"><span className="plain">{formatVf(f.total)}</span><small className="class">{cls} {tier}</small></div>
            </li>
          );
        })}
      </ol>
      {friends.length > 0 && <button type="button" className="ghost" disabled={busy} onClick={() => void refresh()}>{busy ? t.common.updating : t.group.refresh}</button>}
    </>
  );
}
