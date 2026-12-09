export interface SummaryPerson {
  id: string;
  name: string;
  color: string;
  photoUrl: string | null;
}
export interface NightSummary {
  date: string;
  isTest: boolean;
  games: { n: number; gameKey: string; gameName: string; stickerUrl: string | null; cancelled: boolean; teamName: string | null; winners: SummaryPerson[] }[];
  champions: SummaryPerson[];
  championWins: number;
  championStickerUrl: string | null;
  /** Server-owned show position (owner 2026-12-09: manual Next only, same on every laptop tab). */
  perPage: number;
  pages: number;
  /** 0…pages-1 = timeline pages, pages = champion step. */
  step: number;
}
export interface PersonalSummary {
  me: SummaryPerson;
  stickers: { gameKey: string; gameName: string; stickerUrl: string | null; count: number }[];
  wins: number;
  champion: boolean;
  championStickerUrl: string | null;
}
