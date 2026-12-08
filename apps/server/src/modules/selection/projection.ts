import { RTL_LANGUAGES } from '@board-batikh/shared';
import { fillTemplate, type TemplatePlayer } from '../content/templates';
import type { DisplayCard, DrawRole, DrawSecrets, NameAssignment, SnapshotCard, SnapshotPlayer } from './types';

/**
 * Safe content projections (design.md "Views": secrets are never sent to a device that shouldn't
 * see them). WHITELIST per card type: only the listed fields ever leave the server, filled with the
 * assigned names. Never projected: card ID, pack, tone, credits, restrictions or the reason a card
 * or name was skipped, Wavelength stored clue/target/rationale in regular play, Sounds Fishy answers,
 * Quiplash Safety Quips (those are DrawSecrets the game module hands only to the right role).
 */

type Visible = 'text' | 'pick' | 'leftEnd' | 'rightEnd' | 'clue' | 'photo';

const VISIBLE: Record<string, readonly Visible[]> = {
  'cah:black': ['text', 'pick'],
  'cah:white': ['text'],
  'meme:caption': ['text'],
  'meme:photo': ['photo'],
  'quiplash:prompt': ['text'],
  'herd:question': ['text'],
  'fishy:question': ['text'],
  'wavelength:spectrum': ['leftEnd', 'rightEnd'],
  // Opening warm-up: the clue is public on the projector; the target stays a secret until reveal.
  'wavelength:warmup:warmup': ['leftEnd', 'rightEnd', 'clue'],
  // A warm-up card played as a regular spectrum: endpoints ONLY (approved 2026-12-08).
  'wavelength:warmup:regular': ['leftEnd', 'rightEnd'],
  'eay:question': ['text'],
  'eay:helpTopic': ['text'],
};

function visibleFields(card: SnapshotCard, role: DrawRole): readonly Visible[] {
  if (card.game === 'wavelength' && card.cardType === 'warmup') return VISIBLE[`wavelength:warmup:${role === 'warmup' ? 'warmup' : 'regular'}`]!;
  return VISIBLE[`${card.game}:${card.cardType}`] ?? [];
}

const toTemplatePlayers = (names: NameAssignment, players: ReadonlyMap<string, SnapshotPlayer>): Record<number, TemplatePlayer> =>
  Object.fromEntries(Object.entries(names).map(([slot, id]) => [Number(slot), players.get(id)!]));

export function projectCard(
  card: SnapshotCard,
  drawId: string,
  role: DrawRole,
  names: NameAssignment | null,
  players: ReadonlyMap<string, SnapshotPlayer>,
): { display: DisplayCard; secrets: DrawSecrets } {
  const language = card.language;
  const pending = names === null && card.slots.length > 0;
  const fill = (text: string, lang: 'en' | 'ar' | 'hy') => (pending ? text : fillTemplate(text, toTemplatePlayers(names ?? {}, players), lang));
  const lang = language ?? 'en';
  const display: DisplayCard = { drawId, kind: role === 'regular' && card.game === 'wavelength' ? 'spectrum' : card.cardType, language, dir: language && RTL_LANGUAGES.includes(language) ? 'rtl' : 'ltr' };
  const f = card.fields;
  for (const field of visibleFields(card, role)) {
    if (field === 'pick') {
      if (f.pick != null) display.pick = f.pick;
    } else if (field === 'photo') {
      if (f.photo) display.photo = f.photo;
    } else if (typeof f[field] === 'string' && f[field]) {
      display[field] = fill(f[field], lang);
    }
  }
  if (pending) display.namesPending = true;

  const ar = card.translationAr;
  if (ar) {
    const t: NonNullable<DisplayCard['translationAr']> = { dir: 'rtl' };
    for (const field of visibleFields(card, role)) {
      if ((field === 'text' || field === 'leftEnd' || field === 'rightEnd' || field === 'clue') && ar[field]) t[field] = fill(ar[field], 'ar');
    }
    if (Object.keys(t).length > 1) display.translationAr = t;
  }

  const secrets: DrawSecrets = {};
  if (card.game === 'fishy' && f.answer) {
    secrets.answer = f.answer;
    if (ar?.answer) secrets.answerAr = ar.answer;
  }
  if (card.game === 'quiplash' && f.safetyQuips?.length) {
    secrets.safetyQuips = [...f.safetyQuips];
    if (ar?.safetyQuips) secrets.safetyQuipsAr = [...ar.safetyQuips];
  }
  if (card.game === 'wavelength' && card.cardType === 'warmup' && role === 'warmup' && f.targetPercent != null) secrets.targetPercent = f.targetPercent;
  return { display, secrets };
}
