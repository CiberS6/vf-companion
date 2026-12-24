/**
 * Temporizador que não abranda quando a página fica atrás do jogo. Os browsers atrasam o setTimeout de uma
 * página escondida até um por minuto, mas não o de um worker.
 */
let worker: Worker | null | undefined;
let last = 0;
const waiting = new Map<number, () => void>();

function clock(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const url = URL.createObjectURL(new Blob(["onmessage = (e) => setTimeout(() => postMessage(e.data[0]), e.data[1])"], { type: "text/javascript" }));
    worker = new Worker(url);
    worker.onmessage = (e: MessageEvent<number>) => { const run = waiting.get(e.data); waiting.delete(e.data); run?.(); };
    // Se o browser não o deixar correr, o que estava à espera segue já e o resto usa o setTimeout normal.
    worker.onerror = () => { worker = null; for (const [id, run] of waiting) { waiting.delete(id); setTimeout(run); } };
  } catch { worker = null; }
  return worker;
}

/** Corre `run` daqui a `ms`. Devolve a função que o cancela. */
export function later(run: () => void, ms: number): () => void {
  const by = clock();
  if (!by) { const id = setTimeout(run, ms); return () => clearTimeout(id); }
  const id = ++last;
  waiting.set(id, run);
  by.postMessage([id, ms]);
  return () => { waiting.delete(id); };
}
