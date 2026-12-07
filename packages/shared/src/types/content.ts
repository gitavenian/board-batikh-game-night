/** Content languages. Interface language is English only (ux-ui.md). */
export const LANGUAGES = ['en', 'ar', 'hy'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Right-to-left content languages (Arabic is RTL inside the English LTR interface). */
export const RTL_LANGUAGES: readonly Language[] = ['ar'];

/** Card types per game (design.md "Card fields per game"). Hues and Cues has no content. */
export const CARD_TYPES = {
  cah: ['black', 'white'],
  meme: ['caption', 'photo'],
  quiplash: ['prompt'],
  herd: ['question'],
  fishy: ['question'],
  wavelength: ['spectrum', 'warmup'],
  eay: ['question', 'helpTopic'],
  hues: [],
} as const;

export type CardTypeOf<G extends keyof typeof CARD_TYPES> = (typeof CARD_TYPES)[G][number];
export type CardType = CardTypeOf<keyof typeof CARD_TYPES>;

/**
 * Tone marks — data only, never displayed on a card; used only for approved pack filtering in settings
 * and in /admin. Which card types need one (and which subset) is a server rule (card-rules.ts).
 */
export const TONES = ['family', 'general', 'dark', 'personal'] as const;
export type Tone = (typeof TONES)[number];

/** When `{player}` names on hand cards are filled (design.md `{player}` templates). */
export const FILL_TIMINGS = ['dealt', 'reveal'] as const;
export type FillTiming = (typeof FILL_TIMINGS)[number];

export const PACK_KINDS = ['cards', 'photos'] as const;
export type PackKind = (typeof PACK_KINDS)[number];
