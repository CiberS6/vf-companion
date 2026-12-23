import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { CHART_MIN_SCALE, CHART_ZOOMS } from "../config.ts";
import { useI18n } from "../i18n/index.tsx";
import { secondsAt } from "../lib/chartImage.ts";
import { chartAtScale, columnBottom, CROP, fitChart, piecesOf } from "../lib/chartLayout.ts";
import { loadChartImages } from "../lib/chartLoad.ts";
import type { LoadedChart } from "../lib/chartLoad.ts";
import { addPart, partBetween } from "../lib/chartParts.ts";
import type { Part } from "../lib/chartParts.ts";
import { chartImagesUrl, formatTime } from "../lib/format.ts";
import { readParts, readPartsShown, writeParts, writePartsShown } from "../lib/storage.ts";
import type { ChartEntry } from "../lib/types.ts";
import { ChartName, Notice } from "./ui.tsx";

/** Largura da imagem original. */
const IMAGE_WIDTH = 151;
/** Espaço por baixo de cada coluna para o tempo em que começa. */
const FOOT = 18;
/** Até aqui, em píxeis, é um toque e não um arrastar. */
const TAP = 8;

/** A chart só é pedida quando o jogador carrega no botão. */
export function ChartView({ chart }: { chart: ChartEntry }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!chartImagesUrl(chart, false)) return null;
  return (
    <>
      <p><button type="button" className="ghost" onClick={() => setOpen(true)}>{t.chartView.open}</button></p>
      {open && <Viewer chart={chart} onClose={() => setOpen(false)} />}
    </>
  );
}

function Viewer({ chart, onClose }: { chart: ChartEntry; onClose: () => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const [loaded, setLoaded] = useState<LoadedChart | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  useEffect(() => {
    let live = true;
    loadChartImages(chart).then((result) => { if (live) setLoaded(result); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [chart]);
  return (
    // stopPropagation: senão o detalhe do mapa, por baixo, fechava também.
    <dialog ref={ref} className="chart-viewer" onClose={(e) => { e.stopPropagation(); onClose(); }} aria-label={`${t.chartView.strip}: ${chart.title}`}>
      <header>
        <ChartName chartID={chart.chartID} title={chart.title} difficulty={chart.difficulty} level={chart.levelNum} />
        <button type="button" className="ghost" onClick={() => ref.current?.close()}>{t.common.close}</button>
      </header>
      {failed ? <Notice tone="error">{t.chartView.failed}</Notice>
        : loaded ? <Loaded chartID={chart.chartID} loaded={loaded} />
        : <p className="hint" role="status">{t.chartView.loading}</p>}
    </dialog>
  );
}

function Loaded({ chartID, loaded: { layers, seconds, height } }: { chartID: string; loaded: LoadedChart }) {
  const { t } = useI18n();
  const [zoom, setZoom] = useState(0);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [parts, setParts] = useState<Part[]>(() => readParts(chartID));
  const [shown, setShown] = useState(readPartsShown);
  const [marking, setMarking] = useState(false);
  /** Parte a meio: onde começou e onde está o ponteiro. */
  const [draft, setDraft] = useState<{ start: number; end: number } | null>(null);
  const press = useRef<{ x: number; y: number; before: typeof draft } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = box.current!;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight - FOOT }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const time = (row: number) => seconds && formatTime(secondsAt(columnBottom(0, height, { rows: 0 }) - row, seconds));
  const save = (next: Part[]) => {
    setParts(next);
    writeParts(chartID, next, { height, ...(seconds && { times: next.map((p) => `${time(p.from)}-${time(p.to)}`) }) });
  };
  const show = (on: boolean) => { setShown(on); writePartsShown(on); };
  const mark = (on: boolean) => { setMarking(on); setDraft(null); press.current = null; if (on) show(true); };

  const layout = useMemo(() => {
    if (!size || size.height <= 0) return null;
    const fit = fitChart(height, size);
    // Num telemóvel, a chart toda ficava ilegível: aí começa maior e anda-se para o lado.
    if (!zoom && fit.scale >= CHART_MIN_SCALE) return fit;
    return chartAtScale(height, size.height, Math.max(fit.scale, CHART_MIN_SCALE) * CHART_ZOOMS[zoom]!);
  }, [size, height, zoom]);
  const px = (rows: number) => rows * (layout?.scale ?? 1);

  const goTo = (part: Part) => {
    if (!box.current || !layout) return;
    box.current.scrollLeft = (Math.floor(part.from / layout.rows) + 0.5) * px(CROP.width) - box.current.clientWidth / 2;
  };

  /** Linha da chart por baixo do ponteiro, ou null fora das colunas. */
  const rowUnder = (e: PointerEvent): number | null => {
    const lane = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-column]");
    if (!lane || !layout) return null;
    const fromBottom = (lane.getBoundingClientRect().bottom - e.clientY) / layout.scale;
    return Number(lane.dataset.column) * layout.rows + Math.max(0, Math.min(layout.rows - 1, fromBottom));
  };
  const down = (e: PointerEvent) => {
    if (!marking || e.button) return;
    const row = rowUnder(e);
    if (row === null) return;
    press.current = { x: e.clientX, y: e.clientY, before: draft };
    setDraft({ start: draft?.start ?? row, end: row });
  };
  const move = (e: PointerEvent) => {
    if (!draft) return;
    const row = rowUnder(e);
    if (row !== null) setDraft({ start: draft.start, end: row });
  };
  const up = (e: PointerEvent) => {
    const from = press.current;
    press.current = null;
    if (!from || !draft) return;
    const dragged = Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP;
    // Um toque só marca o início: o toque seguinte marca o fim.
    if (!dragged && !from.before) return;
    save(addPart(parts, partBetween(draft.start, rowUnder(e) ?? draft.end)));
    setDraft(null);
  };
  // O dedo começou a andar com a chart para o lado: não era para marcar.
  const cancel = () => { if (press.current) setDraft(press.current.before); press.current = null; };

  const bands = shown ? parts.map((part, i) => ({ part, name: String(i + 1) })) : [];
  if (draft) bands.push({ part: partBetween(draft.start, draft.end), name: "" });
  const pieces = layout ? bands.flatMap(({ part, name }) => {
    const split = piecesOf(part.from, part.to, layout);
    // O número vai no troço maior: num muito pequeno ficava cortado.
    const biggest = split.reduce((a, b) => (b.size > a.size ? b : a), split[0]!);
    return split.map((p) => ({ ...p, name, label: p === biggest }));
  }) : [];

  return (
    <>
      <div className="chart-tools">
        <button type="button" className="ghost" aria-pressed={marking} onClick={() => mark(!marking)}>{marking ? t.chartView.stop : t.chartView.mark}</button>
        <label className="check"><input type="checkbox" checked={shown} disabled={marking} onChange={(e) => show(e.target.checked)} /> {t.chartView.overlay}</label>
        <span role="group" aria-label={t.chartView.size}>
          <button type="button" className="ghost" aria-label={t.chartView.smaller} disabled={!zoom} onClick={() => setZoom(zoom - 1)}>−</button>
          <button type="button" className="ghost" aria-label={t.chartView.larger} disabled={zoom === CHART_ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)}>+</button>
        </span>
      </div>
      {marking && <p className="hint" role="status">{draft && !press.current ? t.chartView.pickEnd : t.chartView.howTo}</p>}
      {(marking || parts.length > 0) && (
        <ol className="chart-parts" aria-label={t.chartView.parts}>
          {parts.map((part, i) => {
            const name = seconds ? `${time(part.from)}–${time(part.to)}` : t.chartView.part(i + 1);
            return (
              <li key={part.from}>
                <button type="button" onClick={() => goTo(part)}><b>{i + 1}</b> {name}</button>
                <button type="button" aria-label={t.chartView.remove(name)} title={t.chartView.remove(name)} onClick={() => save(parts.filter((p) => p !== part))}>×</button>
              </li>
            );
          })}
        </ol>
      )}
      <div className="chart-columns" ref={box} tabIndex={0} role="group" aria-label={t.chartView.strip} data-marking={marking || undefined}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
        {layout && Array.from({ length: layout.columns }, (_, column) => {
          const bottom = columnBottom(column, height, layout);
          return (
            <div key={column} className="chart-column" style={{ width: px(CROP.width) }}>
              <div data-column={column} style={{
                height: px(layout.rows),
                backgroundImage: [...layers].reverse().map((src) => `url("${src}")`).join(","),
                backgroundSize: `${px(IMAGE_WIDTH)}px ${px(height)}px`,
                backgroundPosition: `${-px(CROP.left)}px ${-px(bottom + 1 - layout.rows)}px`,
              }}>
                {pieces.filter((p) => p.column === column).map((p) => (
                  <div key={p.name} className="chart-band" data-draft={!p.name || undefined} style={{ bottom: px(p.bottom), height: px(p.size) }}>
                    {p.label && p.name && <b>{p.name}</b>}
                  </div>
                ))}
              </div>
              {seconds && <small>{time(column * layout.rows)}</small>}
            </div>
          );
        })}
      </div>
    </>
  );
}
