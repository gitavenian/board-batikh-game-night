/** Sounds Fishy view shapes (server: modules/games/fishy/fishy.ts projectorView / playerView). */
export type FishyStage = 'intro' | 'choosing' | 'writing' | 'thinking' | 'answers' | 'removing' | 'result' | 'scoreboard' | 'picking' | 'tiebreakResult';
export type FishRole = 'kipper' | 'herring';
export type RoundOutcome = 'stopped' | 'allHerrings' | 'kipperCaught';

export interface FishView {
  id: string;
  spoken: boolean;
  removed: boolean;
  /** Only once popped (removed) or at the reveal. */
  role: FishRole | null;
}
export interface FishyQuestionView {
  text: string;
  dir: 'ltr' | 'rtl';
  personal: boolean;
  /** One of the three synthetic practice questions (Test Night practice mode). */
  practice?: boolean;
  textAr?: string | null;
}
export interface FishyProjectorView {
  scoreCheck?: Record<string, number> | null;
  scoreEvery?: string;
  rotations?: number;
  extraRotation?: boolean;
  /** owner 2026-12-13: extra complete rotations played because everyone stayed tied (or the target was not reached) */
  extraRotations?: number;
  lengthMode?: 'rotations' | 'target';
  target?: number;
  /** SF-3 special tiebreak: the tied players competing (null otherwise) */
  special?: string[] | null;
  fishy: true;
  stage: FishyStage;
  round: number;
  rounds: number;
  order: string[];
  turn: number;
  guessers: string[];
  writer: string | null;
  players: string[];
  tiebreak: boolean;
  settings: { showExample: boolean; options: number; practice?: boolean };
  question: FishyQuestionView | null;
  fish: FishView[];
  speaker: string | null;
  runningPoints: number | null;
  answer: string | null;
  outcome: RoundOutcome | null;
  roundPoints: Record<string, number> | null;
  picks: Record<string, string> | null;
  nextGuesser: string | null;
  scores: Record<string, number>;
  finalScores: Record<string, number>;
}
export interface FishyRoundSummary {
  id: string;
  round: number;
  role: 'guesser' | 'kipper' | 'herring';
  outcome: RoundOutcome | 'tiebreak';
  caught: boolean;
  points: number;
  question: { text: string; dir: 'ltr' | 'rtl'; personal: boolean };
  answer: string;
}
export interface FishyPlayerView {
  canScoreCheck?: boolean;
  scoreCheckOpen?: boolean;
  special?: string[] | null;
  lengthMode?: 'rotations' | 'target';
  target?: number;
  fishy: true;
  stage: FishyStage;
  round: number;
  rounds: number;
  order: string[];
  guessers: string[];
  isGuesser: boolean;
  isLead: boolean;
  isWriter: boolean;
  writer: string | null;
  players: string[];
  tiebreak: boolean;
  settings: { showExample: boolean; options: number; practice?: boolean };
  options: { drawId: string; text: string; dir: 'ltr' | 'rtl'; textAr: string | null }[];
  question: FishyQuestionView | null;
  role: FishRole | null;
  answer: string | null;
  answerAr: string | null;
  fish: FishView[];
  speaker: string | null;
  myStatus: 'caught' | 'swimming' | null;
  runningPoints: number | null;
  myPick: string | null;
  picks: Record<string, string> | null;
  outcome: RoundOutcome | null;
  roundPoints: Record<string, number> | null;
  nextGuesser: string | null;
  myRounds: FishyRoundSummary[];
}
