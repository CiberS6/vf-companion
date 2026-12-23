export type Difficulty =
  | "NOV" | "ADV" | "EXH" | "MXM" | "INF" | "GRV" | "HVN" | "VVD" | "XCD" | "NBL" | "ULT";

export type Lamp =
  | "FAILED" | "CLEAR" | "EXCESSIVE CLEAR" | "MAXXIVE CLEAR"
  | "ULTIMATE CHAIN" | "PERFECT ULTIMATE CHAIN";

export interface Tier {
  text: string;
  value: number;
  individualDifference: boolean;
}

export interface Radar {
  notes: number;
  peak: number;
  tsumami: number;
  tricky: number;
  handtrip: number;
  onehand: number;
}

export const RADAR_KEYS = ["notes", "peak", "tsumami", "tricky", "handtrip", "onehand"] as const;

// --- API do Kamaitachi ---

/** O que o jogo mostra no fim de uma play. O `miss` do Kamaitachi é o ERROR do jogo. */
export interface ScoreDetail {
  judgements?: { critical?: number | null; near?: number | null; miss?: number | null };
  optional?: { exScore?: number | null; maxCombo?: number | null };
}

export interface PB {
  chartID: string;
  songID: string;
  timeAchieved: number | null;
  scoreData: { score: number; lamp: Lamp; grade: string } & ScoreDetail;
  calculatedData: { VF6?: number | null; VF7?: number | null };
}

export interface ApiChart {
  chartID: string;
  legacyChartID: string;
  level: string;
  levelNum: number;
  difficulty: Difficulty;
  versions: string[];
  data: { inGameID: number; clearTier?: Tier; sTier?: Tier; pucTier?: Tier };
}

export interface ApiSong {
  id: string;
  title: string;
  artist: string;
}

export interface PbsBody {
  pbs: PB[];
  charts: ApiChart[];
  songs: ApiSong[];
}

export interface ApiUser {
  id: number;
  username: string;
  customPfpLocation: string | null;
}

/** Um dia do histórico do Kamaitachi. Os primeiros dias podem não ter VF7. */
export interface ApiSnapshot {
  timestamp: number;
  ratings: { VF7?: number | null };
}

export interface ApiSessionEvent {
  sessionID: string;
  timeStarted: number;
  timeEnded: number;
}

export interface ApiScore {
  scoreID: string;
  chartID: string;
  songID: string;
  timeAchieved: number | null;
  scoreData: { score: number; lamp: Lamp } & ScoreDetail;
}

export interface PlaySession {
  session: ApiSessionEvent;
  scores: ApiScore[];
  /** `previousPB` é o recorde antes do início da sessão; falta se o mapa nunca tinha sido jogado. */
  scoreInfo: { scoreID: string; isNewScore: boolean; previousPB?: { scoreData: { score: number; lamp: Lamp } } }[];
  charts: ApiChart[];
  songs: ApiSong[];
}

export type ApiResponse<T> =
  | { success: true; description: string; body: T }
  | { success: false; description: string };

// --- public/charts.json ---

/** Como se portam os clears num mapa face aos outros, medido com os recordes de muitos jogadores. 0 = normal. */
export interface ClearTraits {
  /** ERROR a mais (positivo) ou a menos do que o score faz supor, em logaritmo. */
  errors: number;
  /** EXCESSIVE mais fácil (positivo) ou mais difícil do que o score faz supor, em logaritmo de p / (1 - p). */
  excessive: number;
}

/** Versões do jogo, da mais antiga para a mais recente, com os nomes que o Tachi usa. */
export const GAME_VERSIONS = ["booth", "inf", "gw", "heaven", "vivid", "exceed", "v7"] as const;
export type GameVersion = (typeof GAME_VERSIONS)[number];

export interface ChartEntry {
  chartID: string;
  /** Número da música no jogo, usado no link para o site das charts. */
  gameID: number;
  title: string;
  artist: string;
  /** Outros nomes para a pesquisa, muitos em romaji. */
  aliases: string[];
  difficulty: Difficulty;
  levelNum: number;
  sTier: number | null;
  radar: Radar | null;
  /** EX score máximo, para o radar do jogador. */
  maxEx: number | null;
  /** Número máximo de notas seguidas, também para o radar do jogador. */
  maxChain: number | null;
  /** Capa no site das charts, como "nome_da_musica/1" (ver jacketUrl). */
  jacket: string | null;
  /** Dia em que a música saiu no jogo, "2012-01-18". Os mapas acrescentados depois ficam com a data da música. */
  date?: string | null;
  /** Versão em que a música saiu. */
  version?: GameVersion | null;
  /** Falta nos mapas que poucos jogaram. */
  clears?: ClearTraits | null;
}

export interface ChartsFile {
  generatedAt: string;
  /** Quando foi lido o radar; pode ser mais antigo do que generatedAt. */
  radarFetchedAt: string;
  charts: ChartEntry[];
}
