import type { Language } from './content';

export const PRONOUNS = ['he', 'she'] as const;
export type Pronoun = (typeof PRONOUNS)[number];

/** A player's three names. English is required; Arabic and Armenian are optional. */
export type PlayerNames = { en: string } & Partial<Record<Exclude<Language, 'en'>, string>>;

/** What any device may know about a player. */
export interface PublicPlayer {
  id: string;
  /** English name, shown everywhere outside cards. */
  name: string;
  color: string;
  photoUrl: string | null;
  /** Join order tonight, 1-based. */
  joinNumber: number;
  connected: boolean;
}
