import { useI18n } from "../i18n/index.tsx";
import { drawB50 } from "../lib/shareImages.ts";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import type { ChartIndex } from "../lib/model.ts";
import type { Player } from "../lib/player.ts";
import { gradeOf } from "../lib/volforce.ts";
import { ChartButton } from "./ChartDialog.tsx";
import { ShareImage } from "./ShareImage.tsx";
import { ChartName, Judgements } from "./ui.tsx";

export function B50Table({ player, index }: { player: Player; index: ChartIndex }) {
  const i18n = useI18n();
  const { t, lang } = i18n;
  const { username } = player.data.user;
  return (
    <section aria-labelledby="b50-title">
      <h2 id="b50-title">{t.b50.title}</h2>
      <ShareImage key={`${lang}|${player.data.fetchedAt}`} draw={() => drawB50(player, i18n)} name={`b50-${username}`} alt={t.b50.alt(username)} />
      <table className="b50">
        <thead><tr><th>#</th><th>{t.b50.chart}</th><th>{t.goal.score}</th><th>Grade</th><th>{t.goal.clear}</th><th>{t.b50.judgements}</th><th>VF</th></tr></thead>
        <tbody>
          {player.summary.b50.map(({ pb, chart, song, vf }, i) => {
            const name = <ChartName chartID={pb.chartID} title={song.title} difficulty={chart.difficulty} level={chart.levelNum} />;
            return (
              <tr key={pb.chartID}>
                <td className="pos">{i + 1}</td>
                <td className="map">{index.features.has(pb.chartID) ? <ChartButton chartID={pb.chartID}>{name}</ChartButton> : name}</td>
                <td className="score">{formatScore(pb.scoreData.score)}</td>
                <td className="grade">{gradeOf(pb.scoreData.score)}</td>
                <td className="lamp" data-lamp={pb.scoreData.lamp}>{LAMP_SHORT[pb.scoreData.lamp]}</td>
                <td className="judge"><Judgements of={pb.scoreData} /></td>
                <td className="vf">{formatVf(vf)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
