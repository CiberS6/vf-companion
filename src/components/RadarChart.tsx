import { SKILL_LABELS } from "../lib/format.ts";
import { RADAR_KEYS } from "../lib/types.ts";
import type { Radar } from "../lib/types.ts";

const SIZE = 150;
const point = (k: number, radius: number) => {
  const angle = (Math.PI / 3) * k - Math.PI / 2;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius] as const;
};
const polygon = (radii: number[]) => radii.map((r, k) => point(k, r).map((v) => v.toFixed(1)).join(",")).join(" ");

interface Props {
  /** Fração do raio para cada atributo, de 0 a 1. */
  shape: Radar;
  /** Linha tracejada de comparação, na mesma escala. */
  reference?: Radar | null;
  /** Segundo jogador, na mesma escala. */
  rival?: Radar;
  /** Texto por baixo do nome de cada atributo. */
  values?: Record<keyof Radar, string>;
  description: string;
}

export function RadarChart({ shape, reference, rival, values, description }: Props) {
  const radii = (r: Radar) => RADAR_KEYS.map((k) => SIZE * Math.min(1, Math.max(0.02, r[k])));
  return (
    <svg className="radar" viewBox="-215 -192 430 390" role="img" aria-label={description}>
      {[1, 0.75, 0.5, 0.25].map((f) => <polygon key={f} points={polygon(Array(6).fill(SIZE * f))} className="ring" />)}
      {RADAR_KEYS.map((key, k) => { const [x, y] = point(k, SIZE); return <line key={key} x2={x} y2={y} className="ring" />; })}
      <polygon points={polygon(radii(shape))} className="shape" />
      {rival && <polygon points={polygon(radii(rival))} className="shape rival" />}
      {reference && <polygon points={polygon(radii(reference))} className="ring mid" />}
      {RADAR_KEYS.map((key, k) => {
        const [x, y] = point(k, SIZE + 16);
        const top = y + (k === 0 ? (values ? -14 : 0) : k === 3 ? 12 : values ? -4 : 5);
        return (
          <text key={key} x={x} y={top} textAnchor={Math.abs(x) < 1 ? "middle" : x > 0 ? "start" : "end"}>
            {SKILL_LABELS[key]}
            {values && <tspan x={x} dy="18" className="value">{values[key]}</tspan>}
          </text>
        );
      })}
    </svg>
  );
}
