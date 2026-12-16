/** Herd Mentality view shapes (server: modules/games/herd/herd.ts projectorView / playerView). */
export type HerdStage = 'intro' | 'choosing' | 'writing' | 'answering' | 'merging' | 'reveal' | 'scoreboard';

export interface HerdSettingsView {
  scoring: 'classic' | 'ranked';
  target: number;
  pinkCow: boolean;
  showExample: boolean;
  options: number;
}
export interface HerdGroup {
  id: string;
  answers: string[];
  members: string[];
}
export interface HerdResult {
  groups: (HerdGroup & { points: number; herd: boolean })[];
  awards: Record<string, number>;
  aloneOne: string | null;
  cowFrom: string | null;
  cowTo: string | null;
}
export interface HerdQuestionView {
  text: string;
  dir: 'ltr' | 'rtl';
  language: string | null;
  kind?: 'card' | 'custom';
  translationAr?: string | null;
}
export interface HerdProjectorView {
  herd: true;
  /** Score Check overlay standings (incl. this round) or null */
  scoreCheck?: Record<string, number> | null;
  scoreEvery?: string;
  /** HM-UI-10: eligible leaders tied at/above the target (result incl. this round · Cow Count) */
  tiedLead?: string[];
  stage: HerdStage;
  round: number;
  reader: string;
  starter: string;
  controller: string;
  players: string[];
  settings: HerdSettingsView;
  cow: string | null;
  question: HerdQuestionView | null;
  answers: { playerId: string; text: string }[];
  noAnswer: string[];
  groups: HerdGroup[];
  result: HerdResult | null;
  scores: Record<string, number> | null;
  nextReader: string | null;
  finalScores: Record<string, number>;
  moments: Record<string, HerdMoment[]>;
}
export interface HerdMoment {
  /** Stable round identity (one per completed round). Older saved states may lack it. */
  id?: string;
  round: number;
  dir?: 'ltr' | 'rtl';
  question: string;
  answer: string;
  others: number;
  points: number;
}
export interface HerdPlayerView {
  herd: true;
  /** Score Check (owner 2026-12-13): the reader on a completed result */
  canScoreCheck?: boolean;
  scoreCheckOpen?: boolean;
  stage: HerdStage;
  round: number;
  reader: string;
  isReader: boolean;
  isStarter: boolean;
  controller: string;
  isController: boolean;
  players: string[];
  settings: HerdSettingsView;
  hasCow: boolean;
  cow: string | null;
  question: HerdQuestionView | null;
  options: { drawId: string; text: string; dir: 'ltr' | 'rtl'; language: string | null; translationAr: string | null }[];
  exhausted: boolean;
  noAnswer: boolean;
  myResult: { answered: boolean; answer: string | null; groupSize: number; points: number; herd: boolean; cowToMe: boolean; cowFromMe: boolean } | null;
  merge: { rev: number; groups: HerdGroup[]; merged: string[] } | null;
  moments: HerdMoment[];
}
export interface PackOption {
  id: string;
  name: string;
  language: string | null;
  style: string;
  cards: number;
}
export interface HerdSetupView {
  game: string;
  owner: string;
  ownerConnected: boolean;
  settings: Record<string, unknown>;
  packs: { pack: string }[] | null;
  packOptions: PackOption[];
  allowEdits: boolean;
  justChanged: string | null;
  /** Test Night: practice-only options may be offered (server-enforced). */
  isTest?: boolean;
}
