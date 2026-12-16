/** Wavelength view shapes (server: modules/games/wavelength/wavelength.ts). */
export type WaveStage = 'intro' | 'warmup' | 'warmReveal' | 'choosing' | 'writing' | 'spin' | 'clue' | 'dial' | 'leftright' | 'awaitReveal' | 'result' | 'mirrorIntro' | 'mirrorClue' | 'mirrorDial' | 'mirrorReveal';
type Dir = 'ltr' | 'rtl';
export interface WaveTeamView {
  key: 't1' | 't2';
  name: string;
  members: string[];
  score?: number;
}
export interface WaveSpectrum {
  left: string;
  right: string;
  dir: Dir;
  leftAr?: string | null;
  rightAr?: string | null;
  custom?: boolean;
}
export interface WaveLog {
  turn: number;
  team: 0 | 1;
  psychic: string;
  left: string;
  right: string;
  target: number;
  needle: number;
  zone: number;
  side: 'left' | 'right' | null;
  sideBy: string | null;
  sidePoint: number;
}
interface Common {
  wavelength: true;
  stage: WaveStage;
  /** WL-MOTION-02: the psychic tapped Spin and the wheel turns until Stop (no target exists yet) */
  spinning?: boolean;
  turn: number;
  teams: WaveTeamView[];
  active: 0 | 1;
  psychic: string | null;
  holder: string | null;
  players: string[];
  settings: { target: number; bonus: boolean; showExample: boolean; options: number; finalHold?: number };
  spectrum: WaveSpectrum | null;
  needle: number | null;
  target: number | null;
  zone: number | null;
  points: [number, number] | null;
  side: { side: 'left' | 'right'; by: string } | null;
}
export interface WaveProjectorView extends Common {
  spun: boolean;
  warm: { left: string; right: string; dir: Dir; clue: string; locked: string[]; picks: Record<string, number> | null; target: number | null; closest: string | null; starterTeam: 0 | 1 | null; firstPsychics: [string | null, string | null] | null; coin: boolean } | null;
  mirror: { spectrum: WaveSpectrum; psychics: [string | null, string | null]; holders: [string | null, string | null]; locked: [boolean, boolean]; target: number | null; needles: [number, number] | null; clues: [string | null, string | null] | null; winner: 0 | 1 | null; coin: boolean } | null;
  log: WaveLog[];
  scores: Record<string, number>;
  finalScores: Record<string, number>;
}
export interface WavePlayerView extends Common {
  myTeam: 0 | 1 | null;
  isPsychic: boolean;
  isHolder: boolean;
  options: { drawId: string; left: string; right: string; dir: Dir; leftAr: string | null; rightAr: string | null }[];
  warm: { left: string; right: string; dir: Dir; leftAr: string | null; rightAr: string | null; clue: string; clueAr: string | null; myPick: number | null; target: number | null; closest: string | null; starterTeam: 0 | 1 | null; firstPsychics: [string | null, string | null] | null } | null;
  mirror: { spectrum: WaveSpectrum; psychics: [string | null, string | null]; amPsychic: boolean; target: number | null; myClue: string | null; myHolder: string | null; myNeedle: number | null; myLocked: boolean; otherLocked: boolean; needles: [number, number] | null; clues: [string | null, string | null] | null; winner: 0 | 1 | null } | null;
  myTurns: { turn: number; left: string; right: string; zone: number }[];
  mySide: { turn: number; point: number }[];
}
