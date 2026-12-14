/** What Do You Meme view shapes (server: modules/games/meme/meme.ts projectorView / playerView). */
export type MemeStage = 'intro' | 'choosing' | 'uploading' | 'playing' | 'reading' | 'result' | 'scoreboard';

export interface MemeSettingsView {
  target: number;
  handSize: number;
  showExample: boolean;
  writeMode: 'slot' | 'blanks';
  swapHand: boolean;
  swaps: number;
  options: number;
}
/** A photo the server signed for THIS device (null when it is gone, e.g. a discarded upload). */
export interface MemePhotoView {
  photoUrl: string | null;
}
export interface MemeCaptionView {
  /** Judge-only opaque play id (server games/judge/plays.ts): flip / winner name the caption by it. */
  id?: string;
  flipped: boolean;
  text?: string;
  dir?: 'ltr' | 'rtl';
  translationAr?: string | null;
  author?: string;
  winner?: boolean;
}
export interface MemeWinView {
  id: string;
  round: number;
  caption: { text: string; dir: 'ltr' | 'rtl' };
  /** Library photo (projector only); null for a round whose photo was a temporary upload (never kept). */
  photo?: MemePhotoView | null;
  uploaded?: boolean;
}
export interface MemeProjectorView {
  /** owner 2026-12-15: this result decides the game — the judge's Next shows the winner. */
  final?: boolean;
  /** Intro example photo (a General library photo; MEME-UI-01) */
  example?: MemePhotoView | null;
  scoreCheck?: Record<string, number> | null;
  scoreEvery?: string;
  meme: true;
  stage: MemeStage;
  round: number;
  judge: string;
  starter: string;
  players: string[];
  settings: MemeSettingsView;
  photo: MemePhotoView | null;
  photoLost: boolean;
  uploading: boolean;
  captions: MemeCaptionView[];
  focus: number | null;
  roundWinner: string | null;
  nextJudge: string | null;
  scores: Record<string, number> | null;
  finalScores: Record<string, number>;
  wins: Record<string, MemeWinView[]>;
  exhausted: boolean;
}
export interface MemeHandCard {
  id: string;
  kind: 'card' | 'blank';
  text?: string;
  dir?: 'ltr' | 'rtl';
  language?: string | null;
  namesPending?: boolean;
  translationAr?: string | null;
}
export interface MemePlayerView {
  /** owner 2026-12-15: this result decides the game — the judge's Next shows the winner. */
  final?: boolean;
  canScoreCheck?: boolean;
  scoreCheckOpen?: boolean;
  meme: true;
  stage: MemeStage;
  round: number;
  judge: string;
  isJudge: boolean;
  isStarter: boolean;
  players: string[];
  settings: MemeSettingsView;
  options: { drawId: string; photo: MemePhotoView }[];
  preview: MemePhotoView | null;
  photoLost: boolean;
  hand: MemeHandCard[];
  swapsLeft: number;
  captions: MemeCaptionView[];
  flippedCount: number;
  playCount: number;
  focus: number | null;
  myPlay: { text: string; dir: 'ltr' | 'rtl' } | null;
  roundWinner: string | null;
  nextJudge: string | null;
  myWins: { id: string; round: number; caption: { text: string; dir: 'ltr' | 'rtl' } }[];
  exhausted: boolean;
}
/** One answer entry (same shape as CAH): a hand card or a written caption (optionally on a blank card). */
export type MemeSelection = { card: string } | { write: string; blank?: string };
