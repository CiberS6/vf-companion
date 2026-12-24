import { useI18n } from "../i18n/index.tsx";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import type { Player } from "../lib/player.ts";
import type { PlayedSession } from "../lib/plays.ts";
import { recapSession } from "../lib/recap.ts";
import { drawRecap } from "../lib/shareImages.ts";
import { gradeOf } from "../lib/volforce.ts";
import { ShareImage } from "./ShareImage.tsx";
import { ChartButton } from "./ChartDialog.tsx";
import { ChartName, Judgements } from "./ui.tsx";

export function SessionRecap({ session, player }: { session: PlayedSession; player: Player }) {
  const i18n = useI18n();
  const { t, dates, lang } = i18n;
  const { plays, records, newCharts, gain, best } = recapSession(session);
  // O dia de quem está a ver, e não o de UTC: depois da meia-noite não eram o mesmo.
  const day = new Date(session.startedAt).toLocaleDateString("sv");
  return (
    <div className="card recap">
      <dl className="stats">
        <div><dt>{t.recap.gained}</dt><dd className="gain">+{formatVf(gain)}</dd></div>
        <div><dt>{t.recap.plays}</dt><dd>{plays}</dd></div>
        <div><dt>{t.recap.records}</dt><dd>{records}</dd></div>
        <div><dt>{t.recap.fresh}</dt><dd>{newCharts}</dd></div>
      </dl>
      <h4>{t.recap.best}</h4>
      <ul className="rows">
        {best.map((p) => (
          <li key={p.scoreID}>
            <div>
              <ChartButton chartID={p.chartID}><ChartName chartID={p.chartID} title={p.title} difficulty={p.difficulty} level={p.level} /></ChartButton>
              <p className="path"><span>{formatScore(p.score)} {gradeOf(p.score)}</span> <i>{LAMP_SHORT[p.lamp]}</i>{!p.before && <span className="from">{t.recap.isNew}</span>}</p>
              <Judgements of={p.detail} />
            </div>
            <div className="card-gain">{p.gain > 0 && <b>+{formatVf(p.gain)}</b>}<small>VF {formatVf(p.vf)}</small></div>
          </li>
        ))}
      </ul>
      <ShareImage key={lang} draw={() => drawRecap(player, session, i18n)} name={`${player.data.user.username}-${day}`}
        alt={`${t.recap.heading}, ${dates.long(session.startedAt)}`} />
    </div>
  );
}
