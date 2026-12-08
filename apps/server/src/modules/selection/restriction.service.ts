import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { GAME_KEYS, type GameKey } from '@board-batikh/shared';
import { Types, type Model } from 'mongoose';
import { z } from 'zod';
import { CARD_MODEL, type CardDoc } from '../content/schemas/card.schema';
import { PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';
import { pairKey } from './names';
import { RESTRICTION_MODEL, type RestrictionDoc, type RestrictionKind } from './schemas/restriction.schema';
import type { CompiledRestrictions } from './types';

/**
 * Private restriction management (approved 2026-12-08, decision 6): MongoDB storage, protected admin
 * management, preview → apply imports. Callers are the protected admin surfaces only (laptop CLI now,
 * /admin later). Results contain IDs and counts for the admin; nothing here is ever logged by the
 * service or placed in a client view.
 *
 * Import file = Board Batikh's own neutral format (players by permanent key; cards by game + card ID
 * + EXACT text). Converting the owner's private configuration into it is a separate, approved step.
 */

const SLUG = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const PLAYER_KEY = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);

export const RestrictionImportSchema = z
  .object({
    format: z.literal('board-batikh-restrictions'),
    version: z.literal(1),
    topics: z.array(z.object({ topic: SLUG, players: z.array(PLAYER_KEY).min(1) }).strict()).default([]),
    cards: z
      .array(
        z
          .object({
            game: z.enum(GAME_KEYS),
            cardId: z.string().min(1),
            /** Exact current card text (Wavelength: "left ↔ right") — verified before anything is written. */
            text: z.string().min(1),
            topics: z.array(SLUG).default([]),
            notNamed: z.array(PLAYER_KEY).default([]),
            notOnTurnOf: z.array(PLAYER_KEY).default([]),
            onlyRecipients: z.array(PLAYER_KEY).default([]),
          })
          .strict(),
      )
      .default([]),
    pairs: z.array(z.tuple([PLAYER_KEY, PLAYER_KEY])).default([]),
  })
  .strict();
export type RestrictionImport = z.infer<typeof RestrictionImportSchema>;

/** The text a restriction is verified against. */
export function cardCheckText(card: { text?: string | null; leftEnd?: string | null; rightEnd?: string | null }): string {
  if (card.text) return card.text;
  if (card.leftEnd || card.rightEnd) return `${card.leftEnd ?? ''} ↔ ${card.rightEnd ?? ''}`;
  return '';
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

interface PlannedDoc {
  key: string;
  kind: RestrictionKind;
  topic: string | null;
  topics?: string[];
  card: string | null;
  game: GameKey | null;
  cardId: string | null;
  cardTextSha256: string | null;
  players: string[];
}

export interface RestrictionPreview {
  ok: boolean;
  /** Problems block the apply. Admin-only; no card text or player names in them. */
  issues: string[];
  warnings: string[];
  counts: { new: number; changed: number; unchanged: number; untouchedExisting: number; byKind: Record<string, number> };
  /** Binds an apply to exactly this preview (fails if the file or the database changed). */
  fingerprint: string;
  planned: PlannedDoc[];
}

const comparable = (d: Pick<PlannedDoc, 'kind' | 'topic' | 'topics' | 'card' | 'players'>) =>
  JSON.stringify([d.kind, d.topic ?? null, [...(d.topics ?? [])].sort(), d.card ?? null, [...d.players].sort()]);

@Injectable()
export class RestrictionService {
  constructor(
    @InjectModel(RESTRICTION_MODEL) private readonly restrictions: Model<RestrictionDoc>,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<PlayerDoc>,
    @InjectModel(CARD_MODEL) private readonly cards: Model<CardDoc>,
  ) {}

  /** READ-ONLY. */
  async previewImport(input: unknown): Promise<RestrictionPreview> {
    const parsed = RestrictionImportSchema.safeParse(input);
    const empty = { new: 0, changed: 0, unchanged: 0, untouchedExisting: 0, byKind: {} };
    if (!parsed.success) return { ok: false, issues: parsed.error.issues.map((i) => `format: ${i.path.join('.')} ${i.message}`), warnings: [], counts: empty, fingerprint: '', planned: [] };
    const doc = parsed.data;
    const issues: string[] = [];
    const warnings: string[] = [];

    const keys = [...new Set([...doc.topics.flatMap((t) => t.players), ...doc.cards.flatMap((c) => [...c.notNamed, ...c.notOnTurnOf, ...c.onlyRecipients]), ...doc.pairs.flat()])];
    const found = await this.players.find({ key: { $in: keys } }, { key: 1 }).lean();
    const idOf = new Map(found.map((p) => [p.key!, String(p._id)]));
    const missingKeys = keys.filter((k) => !idOf.has(k));
    if (missingKeys.length) issues.push(`${missingKeys.length} player key(s) not found`);
    const ids = (list: string[]) => list.map((k) => idOf.get(k)).filter((x): x is string => !!x);

    const planned: PlannedDoc[] = [];
    const topicSet = new Set<string>();
    for (const t of doc.topics) {
      if (topicSet.has(t.topic)) issues.push(`topic listed twice: ${t.topic}`);
      topicSet.add(t.topic);
      planned.push({ key: `topic:${t.topic}`, kind: 'topic', topic: t.topic, card: null, game: null, cardId: null, cardTextSha256: null, players: [...new Set(ids(t.players))].sort() });
    }

    const seenCards = new Set<string>();
    for (const [i, c] of doc.cards.entries()) {
      const ident = `${c.game}:${c.cardId}`;
      if (seenCards.has(ident)) issues.push(`card entry ${i + 1}: listed twice`);
      seenCards.add(ident);
      const card = await this.cards.findOne({ game: c.game, cardId: c.cardId }, { text: 1, leftEnd: 1, rightEnd: 1 }).lean();
      if (!card) {
        issues.push(`card entry ${i + 1}: card not found (game + card ID)`);
        continue;
      }
      const text = cardCheckText(card);
      if (text !== c.text) {
        issues.push(`card entry ${i + 1}: text does not match the stored card exactly`);
        continue;
      }
      for (const t of c.topics) if (!topicSet.has(t)) warnings.push(`card entry ${i + 1}: topic without players in this file`);
      const base = { topic: null, card: String(card._id), game: c.game, cardId: c.cardId, cardTextSha256: sha(text) };
      if (c.topics.length) planned.push({ ...base, key: `cardTopic:${ident}`, kind: 'cardTopic', topics: [...new Set(c.topics)].sort(), players: [] });
      if (c.notNamed.length) planned.push({ ...base, key: `notNamed:${ident}`, kind: 'notNamed', players: [...new Set(ids(c.notNamed))].sort() });
      if (c.notOnTurnOf.length) planned.push({ ...base, key: `notOnTurnOf:${ident}`, kind: 'notOnTurnOf', players: [...new Set(ids(c.notOnTurnOf))].sort() });
      if (c.onlyRecipients.length) planned.push({ ...base, key: `onlyRecipients:${ident}`, kind: 'onlyRecipients', players: [...new Set(ids(c.onlyRecipients))].sort() });
      if (!c.topics.length && !c.notNamed.length && !c.notOnTurnOf.length && !c.onlyRecipients.length) warnings.push(`card entry ${i + 1}: no rule`);
    }

    const pairKeys = new Set<string>();
    for (const [i, [a, b]] of doc.pairs.entries()) {
      const ia = idOf.get(a);
      const ib = idOf.get(b);
      if (a === b) {
        issues.push(`pair ${i + 1}: same player twice`);
        continue;
      }
      if (!ia || !ib) continue;
      const k = pairKey(ia, ib);
      if (pairKeys.has(k)) warnings.push(`pair ${i + 1}: listed twice`);
      pairKeys.add(k);
      const [x, y] = k.split('|') as [string, string];
      planned.push({ key: `pair:${x}:${y}`, kind: 'pair', topic: null, card: null, game: null, cardId: null, cardTextSha256: null, players: [x, y] });
    }
    const unique = [...new Map(planned.map((p) => [p.key, p])).values()];

    const existing = await this.restrictions.find().lean();
    const byKey = new Map(existing.map((e) => [e.key, e]));
    const counts = { new: 0, changed: 0, unchanged: 0, untouchedExisting: 0, byKind: {} as Record<string, number> };
    for (const p of unique) {
      counts.byKind[p.kind] = (counts.byKind[p.kind] ?? 0) + 1;
      const e = byKey.get(p.key);
      if (!e) counts.new++;
      else if (comparable({ kind: e.kind as RestrictionKind, topic: e.topic ?? null, topics: e.topics ?? [], card: e.card ? String(e.card) : null, players: e.players.map(String) }) === comparable(p)) counts.unchanged++;
      else counts.changed++;
    }
    const plannedKeys = new Set(unique.map((p) => p.key));
    counts.untouchedExisting = existing.filter((e) => !plannedKeys.has(e.key)).length;
    const fingerprint = sha(JSON.stringify([unique, existing.map((e) => [e.key, String(e.updatedAt?.valueOf() ?? '')]).sort()]));
    return { ok: issues.length === 0, issues, warnings, counts, fingerprint, planned: unique };
  }

  /**
   * Applies exactly the previewed plan. Refuses when the preview had issues, the fingerprint no longer
   * matches (file or database changed), or existing restrictions would change without allowUpdates.
   * Never deletes restrictions missing from the file.
   */
  async applyImport(input: unknown, opts: { fingerprint: string; allowUpdates?: boolean }): Promise<{ created: number; updated: number; unchanged: number }> {
    const preview = await this.previewImport(input);
    if (!preview.ok) throw new Error('Restriction import refused: the preview has issues');
    if (preview.fingerprint !== opts.fingerprint) throw new Error('Restriction import refused: the file or the stored restrictions changed since the preview');
    if (preview.counts.changed && !opts.allowUpdates) throw new Error('Restriction import refused: it would change existing restrictions (allow updates explicitly)');
    let created = 0;
    let updated = 0;
    for (const p of preview.planned) {
      const exists = await this.restrictions.exists({ key: p.key });
      const doc = { ...p, card: p.card ? new Types.ObjectId(p.card) : null, players: p.players.map((id) => new Types.ObjectId(id)) };
      if (!exists) {
        await this.restrictions.create(doc);
        created++;
      } else {
        const current = await this.restrictions.findOne({ key: p.key });
        if (current && comparable({ kind: current.kind as RestrictionKind, topic: current.topic ?? null, topics: current.topics ?? [], card: current.card ? String(current.card) : null, players: current.players.map(String) }) !== comparable(p)) {
          current.set(doc);
          await current.save();
          updated++;
        }
      }
    }
    return { created, updated, unchanged: preview.planned.length - created - updated };
  }

  /** Admin listing (protected surfaces only). */
  async list(): Promise<{ key: string; kind: string; players: number; hasCard: boolean }[]> {
    return (await this.restrictions.find().sort({ key: 1 }).lean()).map((r) => ({ key: r.key, kind: r.kind, players: r.players.length, hasCard: !!r.card }));
  }

  /** Admin: remove one restriction by key (explicit; imports never delete). */
  async remove(key: string): Promise<boolean> {
    return (await this.restrictions.deleteOne({ key })).deletedCount === 1;
  }

  /**
   * Compiled rules for the selection. A restriction whose card text changed since the import is
   * STILL applied (never relaxed) and counted in `drift` for admin review.
   */
  async compile(): Promise<{ rules: CompiledRestrictions; drift: number }> {
    const all = await this.restrictions.find().lean();
    const rules: CompiledRestrictions = { notNamed: {}, notOnTurnOf: {}, cardTopics: {}, topicPlayers: {}, onlyRecipients: {}, pairs: [] };
    const cardIds = [...new Set(all.filter((r) => r.card).map((r) => String(r.card)))];
    const cards = new Map((await this.cards.find({ _id: { $in: cardIds } }, { text: 1, leftEnd: 1, rightEnd: 1 }).lean()).map((c) => [String(c._id), c]));
    let drift = 0;
    for (const r of all) {
      const players = r.players.map(String);
      const card = r.card ? String(r.card) : null;
      if (card) {
        const stored = cards.get(card);
        if (!stored || sha(cardCheckText(stored)) !== r.cardTextSha256) drift++;
      }
      switch (r.kind as RestrictionKind) {
        case 'topic':
          rules.topicPlayers[r.topic!] = [...new Set([...(rules.topicPlayers[r.topic!] ?? []), ...players])];
          break;
        case 'cardTopic':
          rules.cardTopics[card!] = [...new Set([...(rules.cardTopics[card!] ?? []), ...(r.topics ?? [])])];
          break;
        case 'notNamed':
          rules.notNamed[card!] = [...new Set([...(rules.notNamed[card!] ?? []), ...players])];
          break;
        case 'notOnTurnOf':
          rules.notOnTurnOf[card!] = [...new Set([...(rules.notOnTurnOf[card!] ?? []), ...players])];
          break;
        case 'onlyRecipients':
          rules.onlyRecipients[card!] = [...new Set([...(rules.onlyRecipients[card!] ?? []), ...players])];
          break;
        case 'pair':
          rules.pairs.push(pairKey(players[0]!, players[1]!));
          break;
      }
    }
    return { rules, drift };
  }
}
