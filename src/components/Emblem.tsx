import { useId } from "react";
import type { ReactNode } from "react";
import { formatVf } from "../lib/format.ts";
import { nextClassAt, volforceClass, volforceRank } from "../lib/volforce.ts";

/** Triângulo ao contrário, com os cantos redondos. */
const TRIANGLE = "M36 14H284Q308 14 294.8 34.1L173.2 219.9Q160 240 146.8 219.9L25.2 34.1Q12 14 36 14Z";
/** O mesmo com os cantos vivos: por baixo das pontas de canto, a curva espreitava. */
const SHARP = "M36 14H308L160 240 12 14Z";
const scaled = (k: number) => `translate(160 89) scale(${k}) translate(-160 -89)`;
const STAR = "M0-7L2-2.2 7-2 3.1 1.2 4.4 6.2 0 3.4-4.4 6.2-3.1 1.2-7-2-2-2.2Z";
const SPARK = "M0-9Q1-1 9 0Q1 1 0 9Q-1 1-9 0Q-1-1 0-9Z";
/** Faíscas da aura do lado esquerdo: posição, tamanho e atraso em segundos. */
const MOTES = [[44, 120, 2.4, 0], [66, 168, 1.8, 1.1], [98, 206, 2.6, 2.3], [26, 84, 1.7, 3], [82, 186, 1.5, 3.7], [126, 236, 2, 0.6]] as const;

/** Lâmina por fora do lado esquerdo, paralela a ele: `gap` é a distância, `from` e `to` vão de 0 (em cima) a 1 (em baixo). */
function Blade({ gap, from, to }: { gap: number; from: number; to: number }) {
  const at = (k: number, out: number) => `${(12 + 148 * k - 0.837 * out).toFixed(1)} ${(14 + 226 * k + 0.548 * out).toFixed(1)}`;
  const wide = from + (to - from) * 0.28;
  const [start, end, edge, ridge] = [at(from, gap), at(to, gap), at(wide, gap + 6.5), at(wide + 0.02, gap + 2.6)];
  return (
    <g className="cut">
      <path d={`M${start}L${edge} ${ridge}Z`} className="f1" /><path d={`M${edge}L${end} ${ridge}Z`} className="f2" />
      <path d={`M${start}L${ridge} ${end}Z`} className="f4" />
    </g>
  );
}
/** Pena da asa esquerda, a sair do brasão: inclinação para cima, em graus, e comprimento. */
const Feather = ({ turn, long }: { turn: number; long: number }) => {
  const x = (k: number) => (-long * k).toFixed(1);
  return (
    <g transform={`rotate(${turn})`}>
      <path d={`M0-3L${x(0.7)}-9.5 ${x(1)}-9 ${x(0.62)}-2.5 0 0Z`} className="f1" /><path d={`M0 0L${x(0.62)}-2.5 ${x(1)}-9 ${x(0.74)} 1.5 0 5Z`} className="f3" />
    </g>
  );
};
/** Da de trás para a da frente. */
const FEATHERS = { crimson: [[18, 66], [9, 58], [0, 42]], imperial: [[27, 80], [18.5, 84], [10, 76], [1.5, 58]] } as const;
const Wing = ({ of }: { of: keyof typeof FEATHERS }) => (
  <g className="cut wing">
    <g transform="translate(148 6)">
      {FEATHERS[of].map(([turn, long]) => <Feather key={turn} turn={turn} long={long} />)}
      <path d="M4-10L-15-7-25-1-10-1Z" className="f1" /><path d="M-10-1L-25-1-14 6 4 7Z" className="f3" /><path d="M4-10L-10-1 4 7Z" className="f2" />
    </g>
  </g>
);
/** Ponta de canto: duas lâminas que saem do canto e seguem os lados do triângulo. `half` é metade do ângulo; `turn` 0 aponta para cima. */
function Corner({ at, turn, half }: { at: string; turn: number; half: number }) {
  const [sin, cos] = [Math.sin((half * Math.PI) / 180), Math.cos((half * Math.PI) / 180)];
  const id = useId();
  // Ao longo do lado e para fora dele.
  const p = (along: number, out: number) => `${(along * sin + out * cos).toFixed(1)} ${(along * cos - out * sin).toFixed(1)}`;
  const axis = (out: number) => `0 ${(-out / sin).toFixed(1)}`;
  // No fim, a lâmina tem a largura da linha (2 para cada lado) e só depois faz o bico, para a linha sair de dentro dela.
  const outer = `M${axis(8)}L${p(28, 7)} ${p(62, 2.2)} ${p(71, 0)} ${axis(1.5)}Z`;
  const line = `M${p(58, 0)}L${p(112, 0)}`;
  const inner = `M${axis(1.5)}L${p(71, 0)} ${p(62, -2.2)} ${p(26, -5)} ${axis(-5)}Z`;
  return (
    <g className={turn === 180 ? "cut corner down" : "cut corner"} transform={`translate(${at}) rotate(${turn})`}>
      {/* A linha sai da ponta com a cor da classe e vai passando à dela. */}
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={62 * sin} y1={62 * cos} x2={112 * sin} y2={112 * cos}>
        <stop offset="0" stopColor="var(--class)" /><stop offset="1" stopColor="var(--class)" stopOpacity="0" />
      </linearGradient>
      <path d={line} className="fade" stroke={`url(#${id})`} />
      <path d={outer} className="f2" /><path d={inner} className="f4" />
      <g transform="scale(-1 1)"><path d={line} className="fade" stroke={`url(#${id})`} /><path d={outer} className="f1" /><path d={inner} className="f3" /></g>
    </g>
  );
}
/** Brasão de cima: uma moldura com pontas e uma joia lapidada lá dentro, com o centro aceso. `core` é a cor do centro. */
const Crest = ({ at, size, core }: { at: string; size: number; core: string }) => (
  <g className="cut crest" transform={`translate(${at}) scale(${size})`}>
    <path d="M0-27L5-15 24-19 17-3 0 25Z" className="f3" /><path d="M0-27L-5-15-24-19-17-3 0 25Z" className="f1" />
    <path d="M24-19L17-3 0 25 0 18 13-5Z" className="f4" /><path d="M-24-19L-17-3 0 25 0 18-13-5Z" className="f2" />
    <path d="M-15-10.5H15L0 16Z" className="socket" />
    <path d="M-12-9H12L0 12.5Z" fill={core} />
    <path d="M-12-9L-5-5.5 0-9ZM12-9L5-5.5 0 4Z" className="light" /><path d="M-12-9L-5-5.5 0 4 0 12.5ZM12-9L5-5.5 0-9Z" className="shade" />
    <path d="M-5-5.5H5L0 4Z" className="shine" />
  </g>
);
/** O mesmo desenho dos dois lados. */
const Both = ({ children }: { children: ReactNode }) => <>{children}<g transform="translate(320 0) scale(-1 1)">{children}</g></>;

/** Volforce no topo do perfil. Cada classe junta um detalhe aos da anterior; as estrelas são o grau, de I a IV.
 * O grau também muda a aura: I brilho fraco, II mais forte e a respirar, III com faíscas a subir, IV com ondas e uma segunda luz a correr. */
export function Emblem({ total }: { total: number }) {
  const id = useId();
  const { name, tier } = volforceClass(total);
  const { rank, stars } = volforceRank(total);
  const next = nextClassAt(total);
  const progress = next ? (total - next.current) / (next.next - next.current) : 1;
  // Em Imperial há mais um contorno por fora: as lâminas afastam-se dele.
  const clear = rank >= 9 ? 4 : 0;
  const shape = rank >= 5 ? SHARP : TRIANGLE;
  const url = (part: string) => `url(#${id}${part})`;
  return (
    <div className="triangle" data-class={name} data-stars={stars}>
      {/* Por camadas: a aura e as ondas mexem-se inteiras, o desenho grande fica quieto e só as peças leves se redesenham. */}
      <svg viewBox="0 0 320 250" className="layer aura" aria-hidden="true"><path d={shape} /></svg>
      {stars >= 4 && ["wave", "wave late"].map((wave) => <svg key={wave} viewBox="0 0 320 250" className={`layer ${wave}`} aria-hidden="true"><path d={shape} /></svg>)}
      <svg viewBox="0 0 320 250" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}edge`}>
            <stop offset="0" stopColor="var(--accent)" /><stop offset=".35" stopColor="var(--accent-soft)" /><stop offset="1" stopColor="var(--class)" />
          </linearGradient>
          <linearGradient id={`${id}inside`} x2="0" y2="1">
            <stop offset="0" stopColor="var(--raised)" /><stop offset="1" stopColor="var(--bg)" />
          </linearGradient>
          <radialGradient id={`${id}tint`} cy=".3" r=".6">
            <stop offset="0" stopColor="var(--class)" stopOpacity={0.08 + rank * 0.025} /><stop offset="1" stopColor="var(--class)" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={`${id}core`} cy=".32" r=".7">
            <stop offset="0" stopColor="#fff" /><stop offset=".35" stopColor="var(--class)" /><stop offset="1" stopColor="color-mix(in srgb, var(--class) 35%, #000)" />
          </radialGradient>
          {/* A textura apaga-se no meio, para não estorvar o número. */}
          <radialGradient id={`${id}clear`} cx="160" cy="80" r="150" gradientUnits="userSpaceOnUse" gradientTransform="translate(0 16) scale(1 .8)">
            <stop offset=".45" stopColor="#000" /><stop offset="1" stopColor="#fff" />
          </radialGradient>
          <mask id={`${id}mask`}><path d={shape} transform={scaled(0.9)} fill={url("clear")} /></mask>
          <pattern id={`${id}mesh`} width="24" height="36.6" patternUnits="userSpaceOnUse" patternTransform="translate(4 14)">
            <path d="M0 0L12 18.3 24 0M0 36.6L12 18.3 24 36.6M0 0H24M0 18.3H24" className="mesh" />
          </pattern>
        </defs>
        {rank >= 9 && <path d={shape} className="outer" transform={scaled(1.09)} />}
        <path d={shape} fill={url("inside")} />
        <path d={shape} fill={url("tint")} />
        <g mask={url("mask")}>
          {rank >= 3 && <rect width="320" height="250" fill={url("mesh")} />}
          {rank >= 6 && [-120, -84, -50, -17, 17, 50, 84, 120].map((x) => <path key={x} d={`M160 240L${160 + x - 7} 0H${160 + x + 7}Z`} className="ray" />)}
        </g>
        {rank >= 1 && <path d={shape} className="inner" transform={scaled(0.9)} />}
        <path d={shape} className="edge" stroke={url("edge")} strokeWidth={rank === 0 ? 2.5 : 4} data-glow={rank >= 1 || undefined} />
        <Both>
          {rank >= 4 && <Blade gap={8 + clear} from={0.24} to={0.84} />}
          {rank >= 6 && <Blade gap={18 + clear} from={0.36} to={0.74} />}
          {rank >= 8 && <Blade gap={28 + clear} from={0.46} to={0.66} />}
          {rank >= 8 && <Wing of={rank >= 9 ? "imperial" : "crimson"} />}
        </Both>
      </svg>
      <svg viewBox="0 0 320 250" className="layer" aria-hidden="true">
        {rank >= 1 && <path d={shape} className="runner" pathLength={100} strokeDasharray={stars >= 4 ? "8 42" : "8 92"} />}
        {rank >= 2 && <Both><g className="shards"><path d="M41 26.5H88L79 31H44Z" /><path d="M37 32L58 64 54.5 49.5 43 32Z" /><path d="M158.8 214L141 187 151 194 158.8 206Z" /></g></Both>}
        <Both>
          {rank >= 5 && <Corner at="12 14" turn={-61.6} half={28.4} />}
          {stars >= 3 && MOTES.map(([x, y, r, wait]) => <circle key={x} cx={x} cy={y} r={r} className="mote" style={{ animationDelay: `-${wait}s` }} />)}
          {rank >= 9 && <><path d={SPARK} className="spark" transform="translate(58 190)" /><path d={SPARK} className="spark" transform="translate(28 146) scale(.6)" /></>}
        </Both>
        {rank >= 5 && <Corner at="160 240" turn={180} half={33.2} />}
        {rank >= 7 && <Crest at={rank >= 9 ? "160 9" : "160 12"} size={rank >= 9 ? 1.05 : 0.95} core={url("core")} />}
      </svg>
      <div className="triangle-text">
        <span className="label">Volforce</span>
        <strong>{formatVf(total)}</strong>
        <span className="class">{name} {tier}</span>
        <svg className="stars" viewBox="-8 -8 64 16" aria-hidden="true">
          {[0, 1, 2, 3].map((n) => <path key={n} d={STAR} transform={`translate(${n * 16} 0)`} data-on={n < stars || undefined} />)}
        </svg>
        {/* Quanto já andou neste grau; o que falta está escrito ao lado. */}
        <span className="step" aria-hidden="true"><i style={{ width: `${progress * 100}%` }} /></span>
      </div>
    </div>
  );
}
