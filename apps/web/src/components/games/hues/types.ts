/** Hues and Cues view shapes (server: modules/games/hues/hues.ts projectorView / playerView). */
export type HuesStage = 'intro' | 'picking' | 'cue1' | 'place1' | 'cue2' | 'place2' | 'reveal' | 'scoreboard' | 'tbPicking' | 'tbCue' | 'tbPlace' | 'tbReveal';
export interface HuesMarker {
  player: string;
  coord: string;
  round: 1 | 2;
}
interface Common {
  hues: true;
  stage: HuesStage;
  round: number;
  rounds: number;
  order: string[];
  giver: string;
  players: string[];
  settings: { showExample: boolean; allowSkip: boolean; rotations: number };
  /** hex per coordinate (row-major A1…P30) */
  board: string[];
  /** true = the clearly labelled synthetic test board (never the original) */
  synthetic: boolean;
  markers: HuesMarker[];
  placer: string | null;
  target: string | null;
  roundPoints: Record<string, number> | null;
  tied: string[];
}
export interface HuesProjectorView extends Common {
  placeOrder: string[];
  scoreCheck: Record<string, number> | null;
  scoreEvery: string;
  tiebreak: { giver: string; locked: string[]; target: string | null; picks: Record<string, string> | null; winners: string[] | null } | null;
  log: { turn: number; giver: string; target: string; points: Record<string, number> }[];
  scores: Record<string, number>;
  finalScores: Record<string, number>;
}
export interface HuesPlayerView extends Common {
  isGiver: boolean;
  isPlacer: boolean;
  options: string[];
  myHighlight: string | null;
  myPoints: number | null;
  canScoreCheck: boolean;
  scoreCheckOpen: boolean;
  tiebreak: { giver: string; amTied: boolean; myPick: string | null; picks: Record<string, string> | null; winners: string[] | null } | null;
  myRounds: { turn: number; giver: string; points: number }[];
}
