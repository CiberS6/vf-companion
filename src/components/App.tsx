import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { I18nContext, i18nFor, LANG_NAMES, LANGS, readLang, writeLang } from "../i18n/index.tsx";
import type { Lang } from "../i18n/index.tsx";
import { cachedLastPlay, cachedRecap, cachedTries, errorKind, loadPlayer, loadTries, PlayerError } from "../lib/api.ts";
import type { ApiErrorKind } from "../lib/api.ts";
import { latestList } from "../lib/chartList.ts";
import { gameNow, mayHaveCompanion, pushNotice } from "../lib/companion.ts";
import { formatScore, formatVf, LAMP_SHORT } from "../lib/format.ts";
import { buildChartIndex } from "../lib/model.ts";
import type { ChartIndex } from "../lib/model.ts";
import { analyzePlayer } from "../lib/player.ts";
import type { Player } from "../lib/player.ts";
import { mergeGoals } from "../lib/goals.ts";
import type { Goals, Target } from "../lib/goals.ts";
import { findMet, mergeMet, metKey, unseenMet, withRecords } from "../lib/met.ts";
import type { Met } from "../lib/met.ts";
import { takeSnapshot } from "../lib/visits.ts";
import type { Snapshot } from "../lib/visits.ts";
import { companionToken, forgetImports, readGoals, readMarks, readMet, recordVisit, recordVolforce, toggleMark, writeGoals, writeMarks, writeMet } from "../lib/storage.ts";
import type { HistoryPoint, Marks, SavedRecap } from "../lib/storage.ts";
import type { ChartEntry, ChartsFile } from "../lib/types.ts";
import { ChartDialog, OpenChart } from "./ChartDialog.tsx";
import { Rank } from "./Milestone.tsx";
import { B50Table } from "./B50Table.tsx";
import { Calculator } from "./Calculator.tsx";
import { RandomChart } from "./RandomChart.tsx";
import { Compare } from "./Compare.tsx";
import { History } from "./History.tsx";
import { GoalsContext } from "./goals.tsx";
import { MarksContext } from "./marks.tsx";
import { Profile } from "./Profile.tsx";
import { Recommendations } from "./Recommendations.tsx";
import { GameClosed } from "./GameClosed.tsx";
import { GameUpdate } from "./GameUpdate.tsx";
import { NowPlaying } from "./NowPlaying.tsx";
import { PickToast } from "./PickButton.tsx";
import { Session } from "./Session.tsx";
import { BackupData } from "./BackupData.tsx";
import { ImportScores, useImport } from "./ImportScores.tsx";
import { InstallButton } from "./InstallButton.tsx";
import { ThemePicker } from "./ThemePicker.tsx";
import { Today } from "./Today.tsx";
import { Skills } from "./Skills.tsx";
import { ChartsById, Notice } from "./ui.tsx";
import { CHART_INDEX_SITE, JACKETS_URL, LAST_PLAY_MS } from "../config.ts";

const LAST_NAME_KEY = "vf:last-name";
/** O site público (`vite build --mode online`) não tem a importação de scores nem o plugin: só a app do plugin os tem. Fixo em cada versão. */
const ONLINE = import.meta.env.MODE === "online";
const NO_IMPORT: ReturnType<typeof useImport> = {
  over: 0, setup: null, state: { kind: "idle" }, change: () => {}, run: async () => false, background: false, coming: "", last: 0,
};
if (ONLINE) forgetImports();

const TABS = ["today", "recs", "session", "skills", "calc", "goal", "b50", "history", "compare"] as const;
type Tab = (typeof TABS)[number];

const store = {
  get: () => { try { return localStorage.getItem(LAST_NAME_KEY) ?? ""; } catch { return ""; } },
  set: (name: string) => { try { localStorage.setItem(LAST_NAME_KEY, name); } catch { /* modo privado */ } },
};
/** O plugin do jogo abre a app em "/last": o último jogador visto neste browser. */
if (location.pathname.endsWith("/last")) window.history.replaceState(null, "", import.meta.env.BASE_URL + (store.get() && `?user=${encodeURIComponent(store.get())}`));
const nameInUrl = () => new URLSearchParams(location.search).get("user")?.trim() ?? "";

export function App() {
  const [lang, setLang] = useState<Lang>(readLang);
  const i18n = i18nFor(lang);
  const { t, dates } = i18n;
  useEffect(() => { document.documentElement.lang = lang === "pt" ? "pt-PT" : lang === "zh" ? "zh-Hans" : lang; document.title = t.app.title; }, [lang, t]);
  const [chartsAt, setChartsAt] = useState<string | null>(null);
  const [index, setIndex] = useState<ChartIndex | null>(null);
  const chartsById = useMemo(() => new Map(index?.charts.map((c) => [c.chartID, c])), [index]);
  const [chartsFailed, setChartsFailed] = useState(false);
  const [name, setName] = useState(() => nameInUrl() || store.get());
  const [player, setPlayer] = useState<Player | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ kind: ApiErrorKind; name: string } | null>(null);
  const [tab, setTab] = useState<Tab>("calc");
  const [picked, setPicked] = useState<ChartEntry | null>(null);
  const [detail, setDetail] = useState<ChartEntry | null>(null);
  const [marks, setMarks] = useState<Marks>(readMarks);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [lastVisit, setLastVisit] = useState<Snapshot | null>(null);
  const [recap, setRecap] = useState<SavedRecap | null>(null);
  const request = useRef(0);
  const playerKey = player && `${player.data.user.id}|${player.data.fetchedAt}`;
  const [historyKey, setHistoryKey] = useState<string | null>(null);
  useEffect(() => { if (tab === "history") setHistoryKey(playerKey); }, [tab, playerKey]);

  const loadCharts = useCallback(async () => {
    setChartsFailed(false);
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}charts.json`);
      if (!res.ok) throw new Error(String(res.status));
      const own = (await res.json()) as ChartsFile;
      // No site online e em desenvolvimento a lista já é a do dia.
      const file = !ONLINE && import.meta.env.PROD && mayHaveCompanion(location.hostname) ? await latestList(own) : own;
      setIndex(buildChartIndex(file.charts));
      setChartsAt(file.generatedAt);
    } catch {
      setChartsFailed(true);
    }
  }, []);
  useEffect(() => { void loadCharts(); }, [loadCharts]);

  const load = useCallback(async (wanted: string, charts: ChartIndex, options: { force?: boolean; push?: boolean; quiet?: boolean } = {}) => {
    const id = ++request.current;
    setBusy(true);
    setError(null);
    try {
      const data = await loadPlayer(wanted, options.force);
      if (id !== request.current) return;
      const known = cachedTries(data.user.id);
      const knownLast = cachedLastPlay(data.user.id);
      const loaded = analyzePlayer(data, charts, known, knownLast);
      setPlayer(loaded);
      setRecap(cachedRecap(data.user.id));
      setHistory(recordVolforce(data.user.id, { at: data.fetchedAt, total: loaded.summary.total }));
      setLastVisit(recordVisit(data.user.id, takeSnapshot(loaded.summary, data.fetchedAt)));
      // Ao atualizar em segundo plano, não apaga o nome que se esteja a escrever.
      if (!options.force && !options.quiet) { setName(data.user.username); setTab("today"); }
      store.set(data.user.username);
      const url = `?user=${encodeURIComponent(data.user.username)}`;
      if (options.push && location.search !== url) window.history.pushState(null, "", url);
      // Em segundo plano: a página já se usa, e as hipóteses dos mapas novos acertam-se quando chegar.
      void loadTries(data).then((tries) => {
        const last = cachedLastPlay(data.user.id);
        if (id === request.current) setRecap(cachedRecap(data.user.id));
        // Uma play pior do que as outras da sessão não muda as contas, mas é a última na mesma.
        if (id === request.current && (last?.scoreID !== knownLast?.scoreID || JSON.stringify(tries) !== JSON.stringify(known))) setPlayer(analyzePlayer(data, charts, tries, last));
      });
    } catch (e) {
      if (id !== request.current) return;
      if (!(e instanceof PlayerError)) console.error(e);
      // Um link que falha não pode deixar no ecrã o jogador anterior.
      if (!options.push && !options.force && !options.quiet) { setPlayer(null); setTab("calc"); }
      scrollTo({ top: 0 });
      setError({ kind: errorKind(e), name: wanted });
    } finally {
      if (id === request.current) setBusy(false);
    }
  }, []);

  // Link partilhado (?user=nome) e botões andar para trás e para a frente.
  useEffect(() => {
    if (!index) return;
    const open = () => {
      const shared = nameInUrl();
      if (shared) { setName(shared); void load(shared, index); }
      else { request.current++; setBusy(false); setPlayer(null); setTab("calc"); }
    };
    open();
    addEventListener("popstate", open);
    return () => removeEventListener("popstate", open);
  }, [index, load]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim() && index) void load(name.trim(), index, { push: true });
  };
  // Charts que já saíram do jogo não estão na lista e por isso não têm detalhe.
  const openChart = useCallback((chartID: string) => {
    setDetail(index?.charts.find((c) => c.chartID === chartID) ?? null);
  }, [index]);

  const toggle = useCallback((list: keyof Marks, chartID: string) => setMarks((m) => toggleMark(m, list, chartID)), []);
  useEffect(() => writeMarks(marks), [marks]);
  const marksValue = useMemo(() => ({ ...marks, toggle }), [marks, toggle]);
  const userId = player?.data.user.id ?? 0;
  const [chosen, setChosen] = useState<{ userId: number; goals: Goals; met: Met[] }>({ userId: 0, goals: {}, met: [] });
  // Outro jogador: troca já os objetivos, antes de desenhar.
  if (chosen.userId !== userId) setChosen({ userId, goals: userId ? readGoals(userId) : {}, met: userId ? readMet(userId) : [] });
  useEffect(() => { if (chosen.userId) { writeGoals(chosen.userId, chosen.goals); writeMet(chosen.userId, chosen.met); } }, [chosen]);
  const addGoals = useCallback((goals: Goals, met: Met[] = []) => setChosen((c) => {
    const next = { ...c, goals: mergeGoals(c.goals, goals), met: mergeMet(c.met, met) };
    return next.goals === c.goals && next.met === c.met ? c : next;
  }), []);
  // Com scores novos, a ligação ao jogo recomeça: os avisos esperam por ela.
  const notices = useRef(new Map<string, [string, string, string, string]>());
  const tellGame = useCallback(() => {
    if (!gameNow.get()) return;
    for (const [id, text] of notices.current) void pushNotice(id, text, companionToken);
    notices.current.clear();
  }, []);
  // Scores novos ou objetivos novos: vê quais já estão cumpridos e guarda o recorde de partida dos outros.
  useEffect(() => {
    if (!player || chosen.userId !== player.data.user.id) return;
    const found = findMet(chosen.goals, player.summary, player.data.fetchedAt);
    addGoals(withRecords(chosen.goals, player.summary), found);
    for (const m of unseenMet(found, chosen.met)) {
      const chart = chartsById.get(m.chartID);
      if (!chart || Date.now() - m.at > LAST_PLAY_MS) continue;
      notices.current.set(metKey(m), [chart.title, `${chart.difficulty} ${chart.levelNum}`, `${formatScore(m.target.score)} ${LAMP_SHORT[m.target.lamp]}`, m.gain ? `+${formatVf(m.gain)} VF` : ""]);
    }
    tellGame();
  }, [player, chosen, addGoals, chartsById, tellGame]);
  useEffect(() => gameNow.subscribe(tellGame), [tellGame]);
  const goalsValue = useMemo(() => ({
    goals: chosen.goals,
    met: chosen.met,
    choose: (chartID: string, target: Target | null) => addGoals({ [chartID]: { target, at: Math.max(Date.now(), (chosen.goals[chartID]?.at ?? 0) + 1) } }),
  }), [chosen, addGoals]);
  const reload = useCallback(async (cached = false) => {
    if (player && index && !busy) await load(player.data.user.username, index, { force: !cached, quiet: true });
  }, [player, index, busy, load]);
  const follow = useCallback(() => void reload(), [reload]);
  const importer = ONLINE ? NO_IMPORT : useImport(player, reload, i18n);
  // Ao fechar o jogo, com tudo importado, abre o resumo da sessão. Uma vez por cada vez que o jogo abriu.
  const shownFor = useRef(0);
  const { over } = importer;
  useEffect(() => {
    if (!over || shownFor.current === over || !recap || recap.ended < over) return;
    shownFor.current = over;
    setTab("today");
    const timer = setTimeout(() => document.getElementById("last-session")?.scrollIntoView({ block: "start" }), 300);
    return () => clearTimeout(timer);
  }, [over, recap]);
  // Os mapas escondidos saem de todas as sugestões, mas continuam no B50 e na pesquisa.
  const visible = useMemo(() => player && {
    ...player,
    recommendations: player.recommendations.filter((r) => !marks.hidden.has(r.chart.chartID)),
    ucs: player.ucs.filter((u) => !marks.hidden.has(u.current.pb.chartID)),
  }, [player, marks.hidden]);

  return (
    <I18nContext value={i18n}>
    <MarksContext value={marksValue}>
    <GoalsContext value={goalsValue}>
    <OpenChart value={openChart}>
    <ChartsById value={chartsById}>
      <header className="top-bar">
        <a href={import.meta.env.BASE_URL} className="brand"><span aria-hidden="true">∇</span> {import.meta.env.VITE_APP_NAME}</a>
        <form onSubmit={submit} role="search">
          <label htmlFor="player" className="sr-only">{t.app.name}</label>
          <input id="player" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.app.name} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <button type="submit" disabled={busy || !index || !name.trim()}>{busy ? t.app.reading : t.app.view}</button>
        </form>
        <ThemePicker />
        {/* O select nativo fica por cima, invisível: abre bem em qualquer telemóvel. */}
        <label className="lang" title={t.app.language}>
          <span aria-hidden="true">🌐 {lang.toUpperCase()}</span>
          <select aria-label={t.app.language} value={lang} onChange={(e) => { const next = e.target.value as Lang; setLang(next); writeLang(next); }}>
            {LANGS.map((l) => <option key={l} value={l} lang={l}>{LANG_NAMES[l]}</option>)}
          </select>
        </label>
      </header>
      <main>
        {!ONLINE && <GameClosed />}
        {error && <Notice tone="error">{t.errors[error.kind](error.name)}</Notice>}
        {chartsFailed && (
          <Notice tone="error">{t.app.chartsFailed} <button type="button" className="link" onClick={() => void loadCharts()}>{t.common.retry}</button></Notice>
        )}
        {player ? (
          <Profile player={player} history={history} busy={busy} onRefresh={() => index && void load(player.data.user.username, index, { force: true })} />
        ) : (
          <div className="intro">
            <h1>{t.app.introTitle}</h1>
            <p>{t.app.introText}</p>
          </div>
        )}
        {index && (
          <>
            {!ONLINE && player && <ImportScores key={`import|${player.data.user.id}`} player={player} link={importer} />}
            {!ONLINE && <GameUpdate />}
            {!ONLINE && player && <NowPlaying player={player} index={index} background={importer.background} busy={busy || importer.state.kind === "busy"} onNewer={follow} onGoals={addGoals} onMarks={setMarks} />}
            {!ONLINE && <PickToast />}
            {player && (
              <nav className="tabs" aria-label={t.app.sections}>
                {TABS.map((id) => (
                  <button type="button" key={id} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>{t.app.tabs[id]}</button>
                ))}
              </nav>
            )}
            {visible && tab === "today" && <Today key={`today|${visible.data.user.id}`} player={visible} index={index} last={lastVisit} recap={recap} onGo={setTab} />}
            {/* As recomendações ficam montadas, para não perder filtros nem objetivos abertos. */}
            {visible && <div hidden={tab !== "recs"}><Recommendations key={visible.data.user.id} player={visible} index={index} /></div>}
            {visible && tab === "session" && <Session key={`session|${visible.data.user.id}`} player={visible} index={index} importing={!!importer.setup} onRefresh={async () => { if (!importer.setup || !(await importer.run(true))) await reload(); }} />}
            {player && <div hidden={tab !== "compare"}><Compare key={player.data.user.id} player={player} index={index} /></div>}
            {visible && <div hidden={tab !== "goal"}><Rank key={`${visible.data.user.id}|${visible.data.fetchedAt}`} player={visible} index={index} /></div>}
            {/* Só pede o histórico quando se abre o separador; depois fica montado, para não repetir pedidos. */}
            {player && historyKey === playerKey && <div hidden={tab !== "history"}><History key={playerKey} player={player} local={history} /></div>}
            {(!player || tab === "calc") && <Calculator index={index} player={player} chart={picked} onChart={setPicked} random={<RandomChart index={index} player={visible} />} />}
            {player && tab === "skills" && <Skills player={player} index={index} />}
            {player && tab === "b50" && <B50Table player={player} index={index} />}
          </>
        )}
        {!index && !chartsFailed && <p className="hint" role="status">{t.app.loadingCharts}</p>}
      </main>
      <footer>
        {t.app.footer} <a href="https://kamai.tachi.ac" target="_blank" rel="noreferrer">Kamaitachi / Tachi</a>,{" "}
        <a href={CHART_INDEX_SITE} target="_blank" rel="noreferrer">{t.app.chartSite}</a>
        {chartsAt && <p>{t.app.chartsDate(dates.date(new Date(chartsAt)))}</p>}
        <InstallButton />
        <BackupData />
        {JACKETS_URL && <p>{t.app.jackets}</p>}
      </footer>
      {detail && index && <ChartDialog key={detail.chartID} chart={detail} index={index} player={player} onClose={() => setDetail(null)} />}
    </ChartsById>
    </OpenChart>
    </GoalsContext>
    </MarksContext>
    </I18nContext>
  );
}
