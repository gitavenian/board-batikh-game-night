import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { FillTiming, GameKey, Language, Pronoun, Tone } from '@board-batikh/shared';
import { Types, type Model } from 'mongoose';
import { templatedFieldsOf } from '../content/card-rules';
import { CARD_MODEL, type CardDoc } from '../content/schemas/card.schema';
import { PACK_MODEL, type PackDoc } from '../content/schemas/pack.schema';
import { ASKED_MODEL, SEEN_MODEL, type AskedDoc, type SeenDoc } from '../content/schemas/seen-asked.schema';
import { parseTemplate } from '../content/templates';
import { PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';
import { GLOBAL_SETTINGS_KEY, SETTINGS_MODEL, type SettingsDoc } from '../settings/schemas/settings.schema';
import { ContentHistoryService } from './content-history.service';
import { cardEligible, validatePackSelection, type PackInfo, type PackSelection, type SelectionIssue } from './eligibility';
import { RestrictionService } from './restriction.service';
import { usableArabicTranslation } from './translation';
import type { CardFields, ContentSnapshot, SnapshotCard } from './types';

const oid = (id: string) => new Types.ObjectId(id);
export const DEFAULT_AVOID_PLAYTHROUGHS = 3;

export interface SnapshotInput {
  game: GameKey;
  night: string;
  playthrough: string;
  /** Players in this game, join order. */
  players: string[];
  packs: PackSelection[];
  /** Crash recovery: cards referenced by the saved deck (looked up even if no longer drawable). */
  pinnedCards?: string[];
}

export type SnapshotResult = { ok: true; snapshot: ContentSnapshot } | { ok: false; issues: (SelectionIssue | 'unknownPlayer')[] };

type LeanCard = CardDoc & { _id: Types.ObjectId };

/**
 * Builds the server-only content snapshot for one playthrough (approved 2026-12-08 architecture):
 * game modules stay pure and draw synchronously from it. Read-only — writes nothing.
 */
@Injectable()
export class ContentSnapshotService {
  constructor(
    @InjectModel(PACK_MODEL) private readonly packs: Model<PackDoc>,
    @InjectModel(CARD_MODEL) private readonly cards: Model<CardDoc>,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<PlayerDoc>,
    @InjectModel(SEEN_MODEL) private readonly seen: Model<SeenDoc>,
    @InjectModel(ASKED_MODEL) private readonly asked: Model<AskedDoc>,
    @InjectModel(SETTINGS_MODEL) private readonly settings: Model<SettingsDoc>,
    private readonly history: ContentHistoryService,
    private readonly restrictions: RestrictionService,
  ) {}

  async build(input: SnapshotInput): Promise<SnapshotResult> {
    const packDocs = await this.packs.find({ game: input.game }).lean();
    const packInfos: PackInfo[] = packDocs.map((p) => ({ id: String(p._id), game: p.game as GameKey, kind: (p.kind ?? 'cards') as 'cards' | 'photos', language: (p.language ?? null) as Language | null, enabled: p.enabled ?? true, style: (p as { style?: string | null }).style ?? null }));
    const issues: (SelectionIssue | 'unknownPlayer')[] = validatePackSelection(input.game, packInfos, input.packs);
    const playerDocs = await this.players.find({ _id: { $in: input.players.map(oid) } }).lean();
    if (playerDocs.length !== new Set(input.players).size) issues.push('unknownPlayer');
    if (issues.length) return { ok: false, issues };

    const packMap = new Map(packInfos.map((p) => [p.id, p]));
    const selection = new Map(input.packs.map((s) => [s.pack, s]));
    const raw = (await this.cards.find({ game: input.game, enabled: true, pack: { $in: input.packs.map((s) => oid(s.pack)) } }).lean()) as LeanCard[];
    const cards = raw
      .filter((c) => cardEligible({ pack: String(c.pack), game: c.game as GameKey, enabled: c.enabled ?? true, tone: (c.tone ?? null) as Tone | null }, input.game, packMap, selection))
      .map((c) => toSnapshotCard(c, packMap))
      .filter((c): c is SnapshotCard => c !== null);
    const eligibleIds = new Set(cards.map((c) => c.id));
    const pinnedIds = (input.pinnedCards ?? []).filter((id) => !eligibleIds.has(id));
    const pinned = pinnedIds.length
      ? ((await this.cards.find({ _id: { $in: pinnedIds.map(oid) } }).lean()) as LeanCard[]).map((c) => toSnapshotCard(c, packMap)).filter((c): c is SnapshotCard => c !== null)
      : [];

    const settings = await this.settings.findOne({ key: GLOBAL_SETTINGS_KEY }).lean();
    const avoid = settings?.repetitionAvoidPlaythroughs ?? DEFAULT_AVOID_PLAYTHROUGHS;
    const order = new Map(input.players.map((id, i) => [id, i]));
    const players = playerDocs
      .map((p) => ({ id: String(p._id), names: { en: p.names.en, ar: p.names.ar ?? null, hy: p.names.hy ?? null }, pronoun: p.pronoun as Pronoun }))
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!);

    const withSlots = cards.filter((c) => c.slots.length).map((c) => c.id);
    const seenBy: Record<string, string[]> = {};
    const askedAbout: Record<string, string[]> = {};
    // Sounds Fishy Seen (strict, everyone) · Quiplash owner-only Test Night Seen (only the admin can have records)
    if (input.game === 'fishy' || input.game === 'quiplash' || input.game === 'wavelength') {
      for (const s of await this.seen.find({ player: { $in: input.players.map(oid) } }, { player: 1, card: 1 }).lean()) (seenBy[String(s.player)] ??= []).push(String(s.card));
    }
    if (input.game === 'eay') {
      for (const a of await this.asked.find({ subject: { $in: input.players.map(oid) } }, { subject: 1, card: 1 }).lean()) (askedAbout[String(a.subject)] ??= []).push(String(a.card));
    }
    const snapshot: ContentSnapshot = {
      game: input.game,
      playthroughId: input.playthrough,
      players,
      cards,
      restrictions: (await this.restrictions.compile()).rules,
      recentShown: await this.history.recentShown(input.game, avoid, input.playthrough),
      shownTonight: await this.history.shownTonight(input.game, input.night, input.playthrough),
      nameHistory: await this.history.nameHistory(withSlots),
      seenBy,
      askedAbout,
      ...(pinned.length ? { pinned } : {}),
    };
    return { ok: true, snapshot };
  }
}

/** Maps a stored card to its snapshot form; cards with invalid templates are never drawable (null). */
export function toSnapshotCard(c: LeanCard, packs: ReadonlyMap<string, PackInfo>): SnapshotCard | null {
  const fields: CardFields = {
    text: c.text ?? null,
    safetyQuips: c.safetyQuips ?? null,
    answer: c.answer ?? null,
    leftEnd: c.leftEnd ?? null,
    rightEnd: c.rightEnd ?? null,
    clue: c.clue ?? null,
    targetPercent: c.targetPercent ?? null,
    photo: c.photo ? String(c.photo) : null,
    pick: c.pick ?? null,
  };
  const game = c.game as GameKey;
  const slots = new Set<number>();
  for (const field of templatedFieldsOf(game, c.cardType)) {
    const value = fields[field as keyof CardFields];
    if (typeof value !== 'string') continue;
    const parsed = parseTemplate(value);
    if (parsed.issues.length) return null;
    parsed.slots.forEach((s) => slots.add(s));
  }
  return {
    id: String(c._id),
    cardId: c.cardId,
    game,
    cardType: c.cardType,
    language: packs.get(String(c.pack))?.language ?? null,
    tone: (c.tone ?? null) as Tone | null,
    fields,
    fillTiming: (c.fillTiming ?? null) as FillTiming | null,
    translationAr: usableArabicTranslation(game, c.cardType, fields, c.translationAr),
    slots: [...slots].sort((a, b) => a - b),
    packStyle: packs.get(String(c.pack))?.style ?? null,
  };
}
