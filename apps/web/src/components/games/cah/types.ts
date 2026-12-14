/** Cards Against Humanity view shapes (server: modules/games/cah/cah.ts projectorView / playerView). */
export type CahStage = 'intro' | 'choosing' | 'writing' | 'playing' | 'reading' | 'result' | 'scoreboard';

export interface CahSettingsView {
  target: number;
  handSize: number;
  showExample: boolean;
  writeMode: 'slot' | 'blanks';
  swapHand: boolean;
  swaps: number;
  options: number;
}
export interface CahBlackView {
  text: string;
  pick: 1 | 2;
  dir: 'ltr' | 'rtl';
  language: string | null;
  translationAr?: string | null;
}
export interface CahPartView {
  text: string;
  dir: 'ltr' | 'rtl';
  translationAr?: string | null;
}
export interface CahPlayView {
  /** Judge-only opaque play id (server games/judge/plays.ts): flip / winner name the play by it. */
  id?: string;
  flipped: boolean;
  parts?: CahPartView[];
  author?: string;
  winner?: boolean;
}
export interface CahSegment {
  kind: 'black' | 'answer';
  text: string;
}
export interface CahWinView {
  id: string;
  round: number;
  black: { text: string; dir: 'ltr' | 'rtl' };
  answers: string[];
  segments: CahSegment[];
}
export interface CahProjectorView {
  /** owner 2026-12-15: this result decides the game — the judge's Next shows the winner. */
  final?: boolean;
  scoreCheck?: Record<string, number> | null;
  scoreEvery?: string;
  cah: true;
  stage: CahStage;
  round: number;
  judge: string;
  starter: string;
  players: string[];
  settings: CahSettingsView;
  black: CahBlackView | null;
  plays: CahPlayView[];
  focus: number | null;
  roundWinner: string | null;
  nextJudge: string | null;
  scores: Record<string, number> | null;
  finalScores: Record<string, number>;
  wins: Record<string, CahWinView[]>;
  exhausted: boolean;
}
export interface CahHandCard {
  id: string;
  kind: 'card' | 'blank';
  text?: string;
  dir?: 'ltr' | 'rtl';
  language?: string | null;
  namesPending?: boolean;
  translationAr?: string | null;
}
export interface CahOption {
  drawId: string;
  text: string;
  pick: 1 | 2;
  dir: 'ltr' | 'rtl';
  language: string | null;
  translationAr: string | null;
}
export interface CahPlayerView {
  /** owner 2026-12-15: this result decides the game — the judge's Next shows the winner. */
  final?: boolean;
  canScoreCheck?: boolean;
  scoreCheckOpen?: boolean;
  cah: true;
  stage: CahStage;
  round: number;
  judge: string;
  isJudge: boolean;
  isStarter: boolean;
  players: string[];
  settings: CahSettingsView;
  black: CahBlackView | null;
  options: CahOption[];
  hand: CahHandCard[];
  swapsLeft: number;
  plays: CahPlayView[];
  flippedCount: number;
  playCount: number;
  focus: number | null;
  myPlay: CahPartView[] | null;
  roundWinner: string | null;
  nextJudge: string | null;
  myWins: CahWinView[];
  exhausted: boolean;
}
/** One white answer the player is building: a hand card, or written text (optionally on a blank card). */
export type CahSelection = { card: string } | { write: string; blank?: string };
