/** Enough About You view shapes (server: modules/games/eay/eay.ts projectorView / playerView). */
export type EayStage = 'intro' | 'writing' | 'voting' | 'reveal' | 'scoreboard' | 'finaleWrite' | 'finalePresent' | 'finaleVote' | 'finaleReveal' | 'discussion' | 'tbWrite' | 'tbStory' | 'tbVote' | 'tbReveal';
export type Dir = 'ltr' | 'rtl';

export interface EaySettingsView {
  showExample: boolean;
  finaleStyle: 'quick' | 'discussion' | 'presenting';
  revealTiming: 'afterEach' | 'afterEveryone';
}
export interface EayAnswerView {
  id: string;
  text: string;
  dir: Dir;
  /** Phones only: this is your own answer (can't be picked). */
  mine?: boolean;
  /** Reveal only. */
  author?: string;
  truth?: boolean;
  voters?: string[];
}
export interface StatementView {
  id: string;
  text: string;
  dir: Dir;
  lie?: boolean;
  voters?: string[];
}
export interface DiscussionView {
  author: string;
  page: number;
  pages: number;
  statements: (StatementView & { lie: boolean; voters: string[] })[];
}
export interface FinaleView {
  setIndex: number;
  sets: number;
  author: string | null;
  isAuthor?: boolean;
  mine?: (StatementView & { lie: boolean })[] | null;
  ballot?: StatementView[] | null;
  statements: StatementView[] | null;
  myVote?: string | null;
  points: Record<string, number> | null;
  deferred: boolean;
  page: number | null;
  discussion: DiscussionView | null;
}
export interface TbRevealView {
  stories: { player: string; topic: string; text: string; isTrue: boolean; fooled: string[]; count: number }[];
  winners: string[];
}
export interface TiebreakView {
  tied: string[];
  isTied?: boolean;
  teller: string | null;
  myStory?: { topic: string; text: string; isTrue: boolean } | null;
  topics: Record<string, { text: string; dir: Dir }> | null;
  reveal: TbRevealView | null;
}
interface Common {
  eay: true;
  stage: EayStage;
  round: number;
  rounds: number;
  order: string[];
  subject: string | null;
  players: string[];
  settings: EaySettingsView;
  exhausted: boolean;
  answers: EayAnswerView[];
  roundPoints: Record<string, number> | null;
  nextSubject: string | null;
  finale: FinaleView | null;
  tiebreak: TiebreakView | null;
  winners: string[] | null;
}
export interface EayProjectorView extends Common {
  scoreCheck?: Record<string, number> | null;
  scoreEvery?: string;
  turn: number;
  question: { text: string; dir: Dir } | null;
  scores: Record<string, number>;
  finalScores: Record<string, number>;
}
export interface EayRoundSummary {
  id: string;
  round: number;
  subject: string;
  question: { text: string; dir: Dir };
  points: number;
  wasSubject: boolean;
  found: boolean;
  fooled: number;
}
export interface EayPlayerView extends Common {
  canScoreCheck?: boolean;
  scoreCheckOpen?: boolean;
  isSubject: boolean;
  question: { text: string; dir: Dir; textAr: string | null } | null;
  myAnswerId: string | null;
  help: { text: string; dir: Dir; textAr: string | null } | null;
  myRounds: EayRoundSummary[];
}
