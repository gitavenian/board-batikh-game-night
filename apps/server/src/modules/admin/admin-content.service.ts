import { CARD_TYPES, FILL_TIMINGS, GAME_KEYS, LANGUAGES, TONES, type GameKey } from '@board-batikh/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Types, type Connection, type Model } from 'mongoose';
import { z } from 'zod';
import { CARD_ID_PATTERN, cahPickFor, fieldsOf, tonesOf, validateCardFields } from '../content/card-rules';
import { CARD_MODEL, type CardDoc } from '../content/schemas/card.schema';
import { PACK_MODEL, type PackDoc } from '../content/schemas/pack.schema';
import { ASKED_MODEL, SEEN_MODEL } from '../content/schemas/seen-asked.schema';
import { parseTemplate } from '../content/templates';
import { arabicProblem, checkCardTranslation, translationSources, type TranslationField } from '../content/translation-check';
import { PhotoProcessingError, acceptValidWebp, processImage } from '../photos/image-processing';
import { isPhotoReferenced } from '../photos/photo-references';
import { PhotoUrlSigner } from '../photos/photo-urls';
import { PHOTO_MODEL } from '../photos/schemas/photo.schema';
import { CARD_NAME_HISTORY_MODEL, CARD_SHOWN_MODEL } from '../selection/schemas/history.schema';
import { RESTRICTION_MODEL } from '../selection/schemas/restriction.schema';
import { cardCheckText } from '../selection/restriction.service';
import { createHash } from 'node:crypto';
import { AdminRefusal, staleEdit } from './admin-common';

type PackLean = PackDoc & { updatedAt?: Date; createdAt?: Date };
type CardLean = CardDoc & { updatedAt?: Date; createdAt?: Date };

const text = (max: number) => z.string().trim().max(max);
const nullableText = (max: number) => text(max).nullable().optional();

export const PackInput = z
  .object({
    game: z.enum(GAME_KEYS),
    kind: z.enum(['cards', 'photos']).default('cards'),
    language: z.enum(LANGUAGES).nullable().default(null),
    style: text(40).min(1, 'Style is required'),
    name: text(80).min(3, 'Pack name is required'),
    credit: nullableText(200),
    license: nullableText(120),
    enabled: z.boolean().default(false),
  })
  .strict();
export const PackPatch = z
  .object({ style: text(40).min(1).optional(), name: text(80).min(3).optional(), credit: nullableText(200), license: nullableText(120), enabled: z.boolean().optional(), expectedUpdatedAt: z.string().min(1) })
  .strict();

const arabicValues = z
  .object({ text: nullableText(600), answer: nullableText(600), leftEnd: nullableText(120), rightEnd: nullableText(120), clue: nullableText(200), safetyQuip1: nullableText(300), safetyQuip2: nullableText(300), safetyQuip3: nullableText(300) })
  .strict();

const cardFields = {
  text: nullableText(600),
  answer: nullableText(600),
  leftEnd: nullableText(120),
  rightEnd: nullableText(120),
  clue: nullableText(200),
  targetPercent: z.number().int().min(0).max(100).nullable().optional(),
  safetyQuips: z.array(text(300).min(1)).max(3).optional(),
  tone: z.enum(TONES).nullable().optional(),
  fillTiming: z.enum(FILL_TIMINGS).nullable().optional(),
  enabled: z.boolean().optional(),
  arabic: arabicValues.optional(),
};
export const CardInput = z.object({ game: z.enum(GAME_KEYS), cardType: z.string().min(1), pack: z.string().regex(/^[0-9a-f]{24}$/i), cardId: z.string().trim().toUpperCase().regex(CARD_ID_PATTERN, 'Card ID must look like EG-B001'), ...cardFields }).strict();
export const CardPatch = z.object({ pack: z.string().regex(/^[0-9a-f]{24}$/i).optional(), ...cardFields, expectedUpdatedAt: z.string().min(1) }).strict();

const CARD_FILTERS = ['all', 'off', 'hasPlayer', 'translationPending', 'translationMissing', 'translationPartial', 'translationInvalid', 'translationComplete'] as const;
export const CardQuery = z.object({
  game: z.enum(GAME_KEYS),
  pack: z.string().regex(/^[0-9a-f]{24}$/i).optional(),
  type: z.string().max(20).optional(),
  q: z.string().trim().max(80).optional(),
  filter: z.enum(CARD_FILTERS).default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(5).max(200).default(50),
});

const isoOf = (d: { updatedAt?: Date; createdAt?: Date }) => (d.updatedAt ?? d.createdAt ?? new Date(0)).toISOString();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MEME_PACK_NAMES = { general: 'What Do You Meme - Photos - General', personal: 'What Do You Meme - Photos - Personal' } as const;
const MEME_PREFIX = { general: 'WM-PG', personal: 'WM-PP' } as const;

/**
 * /admin Packs & cards + Meme photos (approved design; decisions 2026-12-07/08/09).
 * Identity: Pack = unique name (game + language + style) · Card = (game, cardId), independent of the
 * pack. Import never deletes; /admin deletes only unreferenced records (owner 2026-12-09: a card with
 * Seen/Asked, play history or a private restriction can't be deleted — turn it Off; a pack only when
 * empty). Restrictions are never removed or rewritten here; a text change on a restricted card is
 * reported as "review needed" (the rule keeps applying — never relaxed).
 */
@Injectable()
export class AdminContentService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(PACK_MODEL) private readonly packs: Model<PackDoc>,
    @InjectModel(CARD_MODEL) private readonly cards: Model<CardDoc>,
    @InjectModel(PHOTO_MODEL) private readonly photos: Model<unknown>,
    @InjectModel(SEEN_MODEL) private readonly seen: Model<unknown>,
    @InjectModel(ASKED_MODEL) private readonly asked: Model<unknown>,
    @InjectModel(CARD_SHOWN_MODEL) private readonly shown: Model<unknown>,
    @InjectModel(CARD_NAME_HISTORY_MODEL) private readonly nameHistory: Model<unknown>,
    @InjectModel(RESTRICTION_MODEL) private readonly restrictions: Model<{ card?: Types.ObjectId | null; cardTextSha256?: string | null }>,
    private readonly signer: PhotoUrlSigner,
  ) {}

  // ───────────── packs ─────────────

  async summary(): Promise<{ game: GameKey; packs: number; cards: number }[]> {
    const packs = new Map((await this.packs.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$game', n: { $sum: 1 } } }])).map((r) => [r._id, r.n]));
    const cards = new Map((await this.cards.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$game', n: { $sum: 1 } } }])).map((r) => [r._id, r.n]));
    return GAME_KEYS.map((g) => ({ game: g, packs: packs.get(g) ?? 0, cards: cards.get(g) ?? 0 }));
  }

  async listPacks(game: GameKey) {
    const packs = await this.packs.find({ game }).sort({ kind: 1, language: 1, name: 1 }).lean<PackLean[]>();
    const stats = await this.cards.aggregate<{ _id: Types.ObjectId; n: number; on: number; tones: (string | null)[]; types: string[] }>([
      { $match: { game } },
      { $group: { _id: '$pack', n: { $sum: 1 }, on: { $sum: { $cond: ['$enabled', 1, 0] } }, tones: { $addToSet: '$tone' }, types: { $addToSet: '$cardType' } } },
    ]);
    const byPack = new Map(stats.map((s) => [String(s._id), s]));
    return packs.map((p) => {
      const s = byPack.get(String(p._id));
      return {
        id: String(p._id),
        game: p.game,
        kind: p.kind,
        language: p.language ?? null,
        style: p.style,
        name: p.name,
        credit: p.credit ?? null,
        license: p.license ?? null,
        enabled: p.enabled !== false,
        cards: s?.n ?? 0,
        cardsOn: s?.on ?? 0,
        tones: TONES.filter((t) => s?.tones.includes(t)),
        types: s?.types ?? [],
        updatedAt: isoOf(p),
      };
    });
  }

  async createPack(input: z.infer<typeof PackInput>) {
    if (input.game === 'hues') throw new AdminRefusal('huesHasNoPacks', 'Hues and Cues uses the colour board — it has no card packs');
    if (input.kind === 'photos' && input.enabled) throw new AdminRefusal('emptyPhotoPack', 'A photo pack stays off until it has photos');
    if (await this.packs.exists({ name: input.name })) throw new AdminRefusal('duplicatePack', 'A pack with this name already exists');
    const doc = await this.packs.create({ ...input, language: input.kind === 'photos' ? null : input.language, credit: input.credit || null, license: input.license || null });
    return (await this.listPacks(input.game)).find((p) => p.id === String(doc._id))!;
  }

  async updatePack(id: string, patch: z.infer<typeof PackPatch>) {
    const pack = await this.packs.findById(id).lean<PackLean>();
    if (!pack) throw new NotFoundException('Pack not found');
    if (isoOf(pack) !== patch.expectedUpdatedAt) throw staleEdit();
    if (patch.name && patch.name !== pack.name && (await this.packs.exists({ name: patch.name }))) throw new AdminRefusal('duplicatePack', 'A pack with this name already exists');
    if (patch.enabled && pack.kind === 'photos' && !(await this.cards.exists({ pack: pack._id }))) throw new AdminRefusal('emptyPhotoPack', 'An empty photo pack can\'t be turned on — add photos first');
    const set: Record<string, unknown> = {};
    for (const k of ['style', 'name', 'enabled'] as const) if (patch[k] !== undefined) set[k] = patch[k];
    if (patch.credit !== undefined) set.credit = patch.credit || null;
    if (patch.license !== undefined) set.license = patch.license || null;
    const r = await this.packs.updateOne({ _id: pack._id, updatedAt: pack.updatedAt }, { $set: set }, { runValidators: true });
    if (!r.matchedCount) throw staleEdit();
    return (await this.listPacks(pack.game as GameKey)).find((p) => p.id === id)!;
  }

  async deletePack(id: string) {
    const pack = await this.packs.findById(id).lean<PackLean>();
    if (!pack) throw new NotFoundException('Pack not found');
    const n = await this.cards.countDocuments({ pack: pack._id });
    if (n) throw new AdminRefusal('packNotEmpty', `This pack still has ${n} card(s). Move or delete them first — or turn the pack Off.`);
    await this.packs.deleteOne({ _id: pack._id, updatedAt: pack.updatedAt });
    return { deleted: true };
  }

  // ───────────── cards ─────────────

  private cardRow(c: CardLean, packName: string | undefined, language: string | null, restricted: Set<string>) {
    const english = language === 'en' && c.cardType !== 'photo';
    const tr = english ? checkCardTranslation(c as never, c.translationAr as never) : null;
    const templated = [c.text, c.leftEnd, c.rightEnd].some((v) => typeof v === 'string' && parseTemplate(v).slots.length > 0);
    return {
      id: String(c._id),
      cardId: c.cardId,
      game: c.game,
      cardType: c.cardType,
      pack: { id: String(c.pack), name: packName ?? '?' },
      language,
      text: c.text ?? null,
      pick: c.pick ?? null,
      safetyQuips: c.safetyQuips ?? [],
      answer: c.answer ?? null,
      leftEnd: c.leftEnd ?? null,
      rightEnd: c.rightEnd ?? null,
      clue: c.clue ?? null,
      targetPercent: c.targetPercent ?? null,
      photoUrl: c.photo ? this.signer.url(String(c.photo)) : null,
      tone: c.tone ?? null,
      fillTiming: c.fillTiming ?? null,
      enabled: c.enabled !== false,
      hasPlayer: templated,
      restricted: restricted.has(String(c._id)),
      translation: tr ? { status: c.translationAr?.status ?? null, state: tr.state, fields: tr.fields } : null,
      updatedAt: isoOf(c),
    };
  }

  private async restrictedCards(ids: Types.ObjectId[]): Promise<Set<string>> {
    return new Set((await this.restrictions.find({ card: { $in: ids } }, { card: 1 }).lean()).map((r) => String(r.card)));
  }

  async listCards(query: z.infer<typeof CardQuery>) {
    const packs = await this.packs.find({ game: query.game }, { name: 1, language: 1 }).lean<PackLean[]>();
    const packInfo = new Map(packs.map((p) => [String(p._id), p]));
    const filter: Record<string, unknown> = { game: query.game };
    const and: Record<string, unknown>[] = [];
    if (query.pack) filter.pack = new Types.ObjectId(query.pack);
    if (query.type) filter.cardType = query.type;
    if (query.q) {
      const re = new RegExp(escapeRe(query.q), 'i');
      and.push({ $or: ['cardId', 'text', 'answer', 'leftEnd', 'rightEnd', 'clue', 'safetyQuips'].map((f) => ({ [f]: re })) });
    }
    if (query.filter === 'off') filter.enabled = false;
    if (query.filter === 'hasPlayer') and.push({ $or: ['text', 'leftEnd', 'rightEnd'].map((f) => ({ [f]: /\{player/ })) });
    const translationFilter = query.filter.startsWith('translation') && query.filter !== 'translationPending';
    if (query.filter.startsWith('translation')) {
      const english = packs.filter((p) => p.language === 'en').map((p) => p._id);
      filter.pack = query.pack ? (english.some((e) => String(e) === query.pack) ? new Types.ObjectId(query.pack) : { $in: [] }) : { $in: english };
      filter.cardType = query.type ?? { $ne: 'photo' };
      if (query.filter === 'translationPending') and.push({ $or: [{ translationAr: null }, { 'translationAr.status': 'pending' }] });
    }
    if (and.length) filter.$and = and;
    const projection = { photo: 1, cardId: 1, game: 1, cardType: 1, pack: 1, text: 1, pick: 1, safetyQuips: 1, answer: 1, leftEnd: 1, rightEnd: 1, clue: 1, targetPercent: 1, tone: 1, fillTiming: 1, translationAr: 1, enabled: 1, createdAt: 1, updatedAt: 1 };
    const sort = { cardId: 1 } as const;
    let rows: CardLean[];
    let total: number;
    if (translationFilter) {
      // state is computed (not stored): filter the game's English cards in memory — at most a few thousand small rows.
      const want = { translationMissing: 'none', translationPartial: 'partial', translationInvalid: 'invalid', translationComplete: 'complete' }[query.filter as string];
      const all = (await this.cards.find(filter, projection).sort(sort).lean<CardLean[]>()).filter((c) => checkCardTranslation(c as never, c.translationAr as never).state === want);
      total = all.length;
      rows = all.slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
    } else {
      total = await this.cards.countDocuments(filter);
      rows = await this.cards.find(filter, projection).sort(sort).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean<CardLean[]>();
    }
    const restricted = await this.restrictedCards(rows.map((r) => r._id));
    const counts = await this.cardCounts(query.game, query.pack);
    return { total, page: query.page, pageSize: query.pageSize, counts, rows: rows.map((c) => this.cardRow(c, packInfo.get(String(c.pack))?.name, packInfo.get(String(c.pack))?.language ?? null, restricted)) };
  }

  /** Filter-chip counts for the card list (whole game or one pack). */
  private async cardCounts(game: GameKey, pack?: string) {
    const base: Record<string, unknown> = { game, ...(pack ? { pack: new Types.ObjectId(pack) } : {}) };
    const byType = new Map((await this.cards.aggregate<{ _id: string; n: number }>([{ $match: base }, { $group: { _id: '$cardType', n: { $sum: 1 } } }])).map((r) => [r._id, r.n]));
    const english = (await this.packs.find({ game, language: 'en' }, { _id: 1 }).lean()).map((p) => p._id);
    const en = await this.cards.find({ ...base, pack: pack ? new Types.ObjectId(pack) : { $in: english }, cardType: { $ne: 'photo' } }, { game: 1, cardType: 1, pack: 1, text: 1, answer: 1, leftEnd: 1, rightEnd: 1, clue: 1, safetyQuips: 1, translationAr: 1 }).lean<CardLean[]>();
    const englishRows = pack && !english.some((e) => String(e) === pack) ? [] : en;
    const states = { none: 0, partial: 0, invalid: 0, complete: 0 } as Record<string, number>;
    let pending = 0;
    for (const c of englishRows) {
      states[checkCardTranslation(c as never, c.translationAr as never).state]! += 1;
      if (!c.translationAr || c.translationAr.status === 'pending') pending += 1;
    }
    return {
      total: [...byType.values()].reduce((a, b) => a + b, 0),
      byType: Object.fromEntries(byType),
      off: await this.cards.countDocuments({ ...base, enabled: false }),
      hasPlayer: await this.cards.countDocuments({ ...base, $or: ['text', 'leftEnd', 'rightEnd'].map((f) => ({ [f]: /\{player/ })) }),
      translation: { english: englishRows.length, pending, ...states },
    };
  }

  /** Next unused card ID in the same series as the pack's existing cards of that type (e.g. EG-B053). */
  async nextCardId(game: GameKey, packId: string, cardType: string): Promise<string | null> {
    const ids = (await this.cards.find({ game, pack: new Types.ObjectId(packId), cardType }, { cardId: 1 }).lean()).map((c) => c.cardId);
    // the series used most in this pack (e.g. EG-B…), continuing after its highest number
    const series = new Map<string, { count: number; n: number; width: number }>();
    for (const id of ids) {
      const m = /^(.*?)(\d+)$/.exec(id);
      if (!m) continue;
      const s = series.get(m[1]!) ?? { count: 0, n: 0, width: m[2]!.length };
      series.set(m[1]!, { count: s.count + 1, n: Math.max(s.n, Number(m[2])), width: Math.max(s.width, m[2]!.length) });
    }
    const top = [...series].sort((a, b) => b[1].count - a[1].count)[0];
    const best = top ? { prefix: top[0], n: top[1].n, width: top[1].width } : null;
    if (!best) return null;
    for (let n = best.n + 1; n < best.n + 1000; n++) {
      const candidate = `${best.prefix}${String(n).padStart(best.width, '0')}`;
      if (!(await this.cards.exists({ game, cardId: candidate }))) return candidate;
    }
    return null;
  }

  private validateArabic(card: { game: GameKey; cardType: string } & Record<string, unknown>, values: z.infer<typeof arabicValues>): { stored: Record<string, unknown> | null; problems: string[] } {
    const sources = translationSources(card as never);
    const problems: string[] = [];
    const stored: Record<string, unknown> = {};
    const quips: (string | null)[] = [];
    for (const { field, english } of sources) {
      const v = values[field as TranslationField];
      const ar = typeof v === 'string' && v.trim() ? v.trim() : null;
      if (ar) {
        const p = arabicProblem(card as never, field, english, ar);
        if (p) problems.push(`${field}: ${p}`);
      }
      if (field.startsWith('safetyQuip')) quips.push(ar);
      else stored[field] = ar;
    }
    if (quips.length) stored.safetyQuips = quips;
    const any = Object.values(stored).some((v) => (Array.isArray(v) ? v.some(Boolean) : v));
    return { stored: any ? { ...stored, status: 'edited' } : null, problems };
  }

  private async packFor(id: string, game: GameKey): Promise<PackLean> {
    const pack = await this.packs.findById(id).lean<PackLean>();
    if (!pack || pack.game !== game) throw new BadRequestException('Pack not found for this game');
    return pack;
  }

  private checkTypeAndFields(game: GameKey, cardType: string, fields: Record<string, unknown>): void {
    if (!(CARD_TYPES[game] as readonly string[]).includes(cardType)) throw new BadRequestException(`Unknown card type for this game: ${cardType}`);
    const issues = validateCardFields(game, cardType, fields as never);
    if (issues.length) throw new BadRequestException({ code: 'invalidCard', message: issues.map((i) => `${i.field}: ${i.message}`).join(' · '), issues });
  }

  /** Content fields this card type uses (others are cleared to null). */
  private pickFields(game: GameKey, cardType: string, src: Record<string, unknown>, base: Record<string, unknown> = {}): Record<string, unknown> {
    const used = new Set<string>(fieldsOf(game, cardType));
    const out: Record<string, unknown> = {};
    for (const f of ['text', 'answer', 'leftEnd', 'rightEnd', 'clue', 'targetPercent', 'safetyQuips'] as const) {
      const v = src[f] !== undefined ? src[f] : base[f];
      out[f] = used.has(f) ? (f === 'safetyQuips' ? (v as string[] | undefined) ?? [] : (v ?? null)) : f === 'safetyQuips' ? undefined : null;
    }
    out.tone = tonesOf(game, cardType) ? (src.tone !== undefined ? src.tone : (base.tone ?? null)) : null;
    out.fillTiming = src.fillTiming !== undefined ? src.fillTiming : (base.fillTiming ?? null);
    return out;
  }

  async createCard(input: z.infer<typeof CardInput>) {
    if (input.cardType === 'photo') throw new BadRequestException('Add Meme photos on the Meme photos page');
    const pack = await this.packFor(input.pack, input.game);
    if (pack.kind !== 'cards') throw new BadRequestException('Choose a card pack');
    if (await this.cards.exists({ game: input.game, cardId: input.cardId })) throw new AdminRefusal('duplicateCardId', `Card ID ${input.cardId} already exists in this game`);
    const fields = this.pickFields(input.game, input.cardType, input);
    this.checkTypeAndFields(input.game, input.cardType, fields);
    const card: Record<string, unknown> = { cardId: input.cardId, pack: pack._id, game: input.game, cardType: input.cardType, ...fields, enabled: input.enabled ?? true };
    if (pack.language === 'en') {
      // English cards: Arabic is entered/edited here; no provider yet → stays "pending" until filled.
      const ar = input.arabic ? this.validateArabic(card as never, input.arabic) : { stored: null, problems: [] };
      if (ar.problems.length) throw new BadRequestException({ code: 'invalidTranslation', message: ar.problems.join(' · ') });
      card.translationAr = ar.stored ?? { status: 'pending' };
    }
    const doc = await this.cards.create(card);
    return this.getCard(String(doc._id));
  }

  async getCard(id: string) {
    const c = await this.cards.findById(id).lean<CardLean>();
    if (!c) throw new NotFoundException('Card not found');
    const pack = await this.packs.findById(c.pack, { name: 1, language: 1 }).lean<PackLean>();
    return this.cardRow(c, pack?.name, pack?.language ?? null, await this.restrictedCards([c._id]));
  }

  async updateCard(id: string, patch: z.infer<typeof CardPatch>) {
    const current = await this.cards.findById(id).lean<CardLean>();
    if (!current) throw new NotFoundException('Card not found');
    if (isoOf(current) !== patch.expectedUpdatedAt) throw staleEdit();
    const game = current.game as GameKey;
    let pack = await this.packs.findById(current.pack).lean<PackLean>();
    if (patch.pack && patch.pack !== String(current.pack)) {
      const target = await this.packFor(patch.pack, game);
      if (target.kind !== pack?.kind || target.language !== pack?.language) throw new AdminRefusal('packMismatch', 'A card can only move to a pack of the same game, kind and language');
      pack = target;
    }
    const set: Record<string, unknown> = {};
    if (current.cardType !== 'photo') {
      Object.assign(set, this.pickFields(game, current.cardType, patch as Record<string, unknown>, current as unknown as Record<string, unknown>));
      if (game === 'cah' && current.cardType === 'black') set.pick = null; // recomputed from the blanks below
      this.checkTypeAndFields(game, current.cardType, set);
      if (game === 'cah' && current.cardType === 'black') set.pick = cahPickFor(String(set.text ?? ''));
    }
    if (patch.enabled !== undefined) set.enabled = patch.enabled;
    if (pack) set.pack = pack._id;
    const merged = { ...current, ...set, game, cardType: current.cardType } as Record<string, unknown>;
    let englishChanged = false;
    if (pack?.language === 'en' && current.cardType !== 'photo') {
      englishChanged = translationSources(current as never).map((s) => s.english).join('\u0000') !== translationSources(merged as never).map((s) => s.english).join('\u0000');
      if (patch.arabic) {
        const ar = this.validateArabic(merged as never, patch.arabic);
        if (ar.problems.length) throw new BadRequestException({ code: 'invalidTranslation', message: ar.problems.join(' · ') });
        set.translationAr = ar.stored ?? { status: 'pending' };
      }
    }
    if (set.safetyQuips === undefined) delete set.safetyQuips;
    const r = await this.cards.updateOne({ _id: current._id, updatedAt: current.updatedAt }, { $set: set }, { runValidators: true });
    if (!r.matchedCount) throw staleEdit();
    // Restriction drift: the rule keeps applying (never relaxed) but needs the owner's review.
    const restriction = await this.restrictions.findOne({ card: current._id }, { cardTextSha256: 1 }).lean();
    let restrictionReview = false;
    if (restriction?.cardTextSha256) {
      const now = await this.cards.findById(current._id).lean<CardLean>();
      restrictionReview = createHash('sha256').update(cardCheckText(now as never)).digest('hex') !== restriction.cardTextSha256;
    }
    return { card: await this.getCard(id), warnings: [...(englishChanged && current.translationAr ? ['The English text changed — check the Arabic translation.'] : []), ...(restrictionReview ? ['This card has a private restriction that now needs review (it keeps applying).'] : [])] };
  }

  /** READ-ONLY: what would stop deleting this card (owner 2026-12-09: block if referenced). */
  async cardReferences(id: string) {
    const c = await this.cards.findById(id, { _id: 1, photo: 1 }).lean<CardLean>();
    if (!c) throw new NotFoundException('Card not found');
    const refs = {
      seen: await this.seen.countDocuments({ card: c._id }),
      asked: await this.asked.countDocuments({ card: c._id }),
      playHistory: (await this.shown.countDocuments({ card: c._id })) + (await this.nameHistory.countDocuments({ card: c._id })),
      restrictions: await this.restrictions.countDocuments({ card: c._id }),
    };
    return { deletable: Object.values(refs).every((n) => n === 0), refs };
  }

  async deleteCard(id: string, expectedUpdatedAt: string) {
    const c = await this.cards.findById(id).lean<CardLean>();
    if (!c) throw new NotFoundException('Card not found');
    if (isoOf(c) !== expectedUpdatedAt) throw staleEdit();
    const { deletable, refs } = await this.cardReferences(id);
    if (!deletable) throw new AdminRefusal('cardReferenced', 'This card has history or a private restriction — turn it Off instead.', undefined, { refs });
    const r = await this.cards.deleteOne({ _id: c._id, updatedAt: c.updatedAt });
    if (!r.deletedCount) throw staleEdit();
    let photoRemoved = false;
    if (c.photo && !(await isPhotoReferenced(this.connection, c.photo))) {
      await this.connection.db!.collection('photos').deleteOne({ _id: c.photo });
      photoRemoved = true;
    }
    return { deleted: true, photoRemoved };
  }

  // ───────────── Meme photos ─────────────

  private async memePack(which: 'general' | 'personal'): Promise<PackLean> {
    const pack = await this.packs.findOne({ game: 'meme', kind: 'photos', name: MEME_PACK_NAMES[which] }).lean<PackLean>();
    if (!pack) throw new NotFoundException('Meme photo pack not found');
    return pack;
  }

  async listMemePhotos(which: 'general' | 'personal') {
    const pack = await this.memePack(which);
    const cards = await this.cards.find({ pack: pack._id, cardType: 'photo' }, { cardId: 1, photo: 1, enabled: 1, updatedAt: 1, createdAt: 1 }).sort({ cardId: 1 }).lean<CardLean[]>();
    const meta = new Map((await this.photos.find({ _id: { $in: cards.map((c) => c.photo).filter(Boolean) } }, { width: 1, height: 1, size: 1 }).lean<{ _id: Types.ObjectId; width: number; height: number; size: number }[]>()).map((p) => [String(p._id), p]));
    const counts = { general: 0, personal: 0 };
    for (const w of ['general', 'personal'] as const) {
      const p = await this.packs.findOne({ name: MEME_PACK_NAMES[w] }, { _id: 1 }).lean();
      counts[w] = p ? await this.cards.countDocuments({ pack: p._id, cardType: 'photo' }) : 0;
    }
    return {
      pack: { id: String(pack._id), name: pack.name, enabled: pack.enabled !== false, updatedAt: isoOf(pack) },
      counts,
      photos: cards.map((c) => ({ id: String(c._id), cardId: c.cardId, enabled: c.enabled !== false, photoUrl: c.photo ? this.signer.url(String(c.photo)) : null, ...(c.photo ? { width: meta.get(String(c.photo))?.width, height: meta.get(String(c.photo))?.height, size: meta.get(String(c.photo))?.size } : {}), updatedAt: isoOf(c) })),
    };
  }

  private async storeMeme(bytes: Buffer): Promise<Types.ObjectId> {
    let processed;
    try {
      processed = await acceptValidWebp(bytes, 'meme').catch(() => processImage(bytes, 'meme'));
    } catch (error) {
      if (error instanceof PhotoProcessingError) throw new BadRequestException({ code: error.code, message: error.message });
      throw error;
    }
    return ((await this.photos.create(processed)) as unknown as { _id: Types.ObjectId })._id;
  }

  /** New permanent Meme photo (never a live-game upload — those stay in memory only). New cards start enabled; an Off pack stays Off. */
  async addMemePhoto(which: 'general' | 'personal', bytes: Buffer) {
    const pack = await this.memePack(which);
    const photo = await this.storeMeme(bytes);
    const prefix = MEME_PREFIX[which];
    const max = (await this.cards.find({ game: 'meme', cardId: new RegExp(`^${prefix}-\\d+$`) }, { cardId: 1 }).lean()).reduce((m, c) => Math.max(m, Number(c.cardId.split('-').pop())), 0);
    const cardId = `${prefix}-${String(max + 1).padStart(3, '0')}`;
    const doc = await this.cards.create({ cardId, pack: pack._id, game: 'meme', cardType: 'photo', photo, enabled: true });
    return { id: String(doc._id), cardId };
  }

  /** Approved replacement: same card ID, new image; the previous Photo is kept (no automatic deletion). */
  async replaceMemePhoto(id: string, bytes: Buffer, expectedUpdatedAt: string | undefined) {
    const c = await this.cards.findById(id).lean<CardLean>();
    if (!c || c.cardType !== 'photo') throw new NotFoundException('Photo card not found');
    if (expectedUpdatedAt && isoOf(c) !== expectedUpdatedAt) throw staleEdit();
    const photo = await this.storeMeme(bytes);
    await this.cards.updateOne({ _id: c._id }, { $set: { photo } });
    return { id, cardId: c.cardId };
  }
}
