/** Quiplash view shapes (server: modules/games/quiplash/quiplash.ts projectorView / playerView). */
export type QuipStage = 'intro' | 'writing' | 'vote' | 'reveal' | 'scoreboard' | 'finalWrite' | 'finalVote' | 'finalReveal' | 'tbWrite' | 'tbVote' | 'tbReveal';
export type Dir = 'ltr' | 'rtl';
export interface QuipText {
  text: string;
  dir: Dir;
  textAr?: string | null;
}
export interface QuipSettingsView {
  showExample: boolean;
  bonus: boolean;
  finalVotes: number;
  perPlayer: number;
}
export interface QuipAnswerView {
  id: string;
  text: string;
  dir: Dir;
  n?: number;
  /** reveal only */
  author?: string;
  safety?: boolean;
  voters?: string[];
  pct?: number;
  points?: number;
  votes?: number;
}
export interface WinningLine {
  kind: 'matchup' | 'final';
  round: number;
  prompt: string;
  promptDir: Dir;
  text: string;
  dir: Dir;
  points: number;
  quiplash: boolean;
  votes?: number;
  of?: number;
}
export interface QuipProjectorView {
  quiplash: true;
  stage: QuipStage;
  round: number;
  rounds: number;
  players: string[];
  settings: QuipSettingsView;
  matchupNo: number | null;
  matchupCount: number;
  matchup: { prompt: QuipText; answers: QuipAnswerView[]; quiplash: string | null; skipped: boolean } | null;
  final: { prompt: QuipText; answers: QuipAnswerView[] } | null;
  tied: string[];
  tiebreak: { prompt: QuipText; big: boolean; answers: QuipAnswerView[]; winners: string[] | null } | null;
  roundStart: Record<string, number> | null;
  quiplashes: Record<string, number>;
  bestLines: Record<string, WinningLine | null>;
  exhausted: boolean;
  scores: Record<string, number>;
  finalScores: Record<string, number>;
}
export interface QuipPlayerView {
  quiplash: true;
  stage: QuipStage;
  round: number;
  rounds: number;
  players: string[];
  settings: QuipSettingsView;
  /** my prompts; `quip` = MY reserved Safety Quip (null until reserved on a shared prompt); quipsLeft = one can still be reserved */
  prompts: { id: string; text: string; dir: Dir; textAr: string | null; quip: string | null; quipAr: string | null; quipsLeft: boolean }[];
  matchup: { prompt: QuipText; mine: boolean; answers: QuipAnswerView[]; myPoints: number | null; myQuiplash: boolean } | null;
  final: { prompt: QuipText; answers: (QuipAnswerView & { mine?: boolean })[]; myPoints: number | null } | null;
  tiebreak: { prompt: QuipText; tied: boolean; big: boolean; votesToGive: number; answers: QuipAnswerView[]; winners: string[] | null } | null;
  tied: string[];
  myQuiplashes: number;
  myWins: WinningLine[];
  exhausted: boolean;
}
