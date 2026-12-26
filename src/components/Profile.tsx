import { useState } from "react";
import { STALE_SCORES_MS } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { profilePictureUrl, profileUrl } from "../lib/api.ts";
import { formatVf } from "../lib/format.ts";
import type { Player } from "../lib/player.ts";
import type { HistoryPoint } from "../lib/storage.ts";
import { nextClassAt } from "../lib/volforce.ts";
import { Emblem } from "./Emblem.tsx";
import { Notice } from "./ui.tsx";

export function Profile({ player, history, busy, onRefresh }: { player: Player; history: HistoryPoint[]; busy: boolean; onRefresh: () => void }) {
  const { t, dates } = useI18n();
  const { user, fetchedAt, offline } = player.data;
  const { total, floor, rated } = player.summary;
  const next = nextClassAt(total);
  const before = history.at(-2);
  const change = before ? total - before.total : 0;
  const [brokenPicture, setBrokenPicture] = useState<string | null>(null);
  const picture = profilePictureUrl(user);
  const stale = player.lastScoreAt !== null && Date.now() - player.lastScoreAt > STALE_SCORES_MS;

  return (
    <div className="profile">
      <Emblem total={total} />
      <div className="who">
        <a href={profileUrl(user)} target="_blank" rel="noreferrer" className="user">
          {picture && brokenPicture !== picture && <img src={picture} alt="" width="56" height="56" onError={() => setBrokenPicture(picture)} />}
          <span>{user.username}<small>{t.profile.onKamaitachi}</small></span>
        </a>
        <dl className="facts">
          {before && Math.abs(change) >= 0.0005 && <div><dt>{t.profile.since(dates.date(before.at))}</dt><dd className={change > 0 ? "up" : ""}>{change > 0 ? "+" : "−"}{formatVf(Math.abs(change))}</dd></div>}
          {next && <div><dt>{t.profile.next}</dt><dd>{t.profile.left(formatVf(next.next - total))}</dd></div>}
          <div><dt>{t.profile.floor}</dt><dd>{floor ? formatVf(floor) : t.profile.unfilled}</dd></div>
          <div><dt>{t.profile.played}</dt><dd>{rated.length}</dd></div>
          {player.lastScoreAt !== null && <div><dt>{t.profile.last}</dt><dd>{dates.date(player.lastScoreAt)}</dd></div>}
        </dl>
        <p className="hint">
          {!offline && t.profile.readAt(dates.time(fetchedAt))} <button type="button" className="link" disabled={busy} onClick={onRefresh}>{busy ? t.common.updating : t.common.update}</button>
        </p>
        {offline && <Notice>{t.profile.offline(dates.dateTime(fetchedAt))}</Notice>}
        {stale && <Notice>{t.profile.stale}</Notice>}
        <details className="why">
          <summary>{t.profile.whyTitle}</summary>
          <p>{t.profile.why}</p>
        </details>
      </div>
    </div>
  );
}
