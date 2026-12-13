import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { join } from 'node:path';
import { Types, type Connection, type Model } from 'mongoose';
import { CARD_MODEL, type CardDoc } from '../content/schemas/card.schema';
import { ASKED_MODEL, SEEN_MODEL } from '../content/schemas/seen-asked.schema';
import { NIGHT_MODEL, type NightDoc } from '../night/schemas/night.schema';
import { PhotoUrlSigner } from '../photos/photo-urls';
import { PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';
import { SeenAdminService } from '../selection/seen-admin.service';
import { AdminBackupService } from './admin-backup.service';
import { AdminRefusal, fingerprintOf, seenCountsByGame } from './admin-common';

/** Per-player history reset kinds (owner D5 2026-12-14): each game's Seen separately, and EAY Asked. */
export type ResetKind = 'seen' | 'seen-quiplash' | 'seen-wavelength' | 'asked';
export const RESET_KINDS: readonly ResetKind[] = ['seen', 'seen-quiplash', 'seen-wavelength', 'asked'];
const SEEN_KIND_GAME: Record<Exclude<ResetKind, 'asked'>, 'fishy' | 'quiplash' | 'wavelength'> = { seen: 'fishy', 'seen-quiplash': 'quiplash', 'seen-wavelength': 'wavelength' };
const SEEN_KIND_LABEL: Record<Exclude<ResetKind, 'asked'>, string> = { seen: 'Sounds Fishy Seen', 'seen-quiplash': 'Quiplash Seen', 'seen-wavelength': 'Wavelength Seen' };

/**
 * /admin Seen & asked (decisions.md §3/§9 + 2026-12-08 safeguards; owner 2026-12-09):
 *  - per-player reset of Sounds Fishy Seen or EAY Asked — never the designated admin player's Seen;
 *  - "reset others' Seen" (keeps the admin player's) and "mark known for the admin player" — the
 *    existing protected SeenAdminService;
 *  - FULL gameplay reset (approved scope 2026-12-08): nights (results, wins, stickers earned), live
 *    state, device sessions, Asked, repetition history (playthroughs, cards shown, name history) and
 *    every Seen EXCEPT the admin player's. Keeps players, avatars, games + stickers, settings, packs,
 *    cards, photos and private restrictions.
 * Every destructive operation: read-only preview with exact counts → verified CURRENT backup (also
 * stale-preview protection) → explicit confirmation naming the database → no unfinished night →
 * post-operation verification. Nothing here ever runs automatically.
 */
const FULL_RESET_CLEARS = ['nights', 'livestates', 'devicesessions', 'askeds', 'playthroughs', 'cardshowns', 'cardnamehistories'] as const;

@Injectable()
export class AdminHistoryService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<PlayerDoc>,
    @InjectModel(SEEN_MODEL) private readonly seen: Model<unknown>,
    @InjectModel(ASKED_MODEL) private readonly asked: Model<unknown>,
    @InjectModel(CARD_MODEL) private readonly cards: Model<CardDoc>,
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
    private readonly seenAdmin: SeenAdminService,
    private readonly backups: AdminBackupService,
    private readonly signer: PhotoUrlSigner,
  ) {}

  private async openNight(): Promise<boolean> {
    return !!(await this.nights.exists({ status: 'open' }));
  }

  async overview() {
    const group = async (model: Model<unknown>, field: string) => new Map((await model.aggregate<{ _id: Types.ObjectId; n: number }>([{ $group: { _id: `$${field}`, n: { $sum: 1 } } }])).map((r) => [String(r._id), r.n]));
    // Seen holds Sounds Fishy questions (everyone) and the owner-only Quiplash prompts / Wavelength warm-ups → split by card game
    const { fishy: seen, quiplash: seenQuiplash, wavelength: seenWavelength } = await seenCountsByGame(this.seen, this.cards.collection.name);
    const asked = await group(this.asked, 'subject');
    const identity = await this.seenAdmin.protectedIdentity();
    const players = await this.players.find({}, { names: 1, color: 1, photo: 1, isAdmin: 1, active: 1 }).sort({ createdAt: 1, _id: 1 }).lean<PlayerDoc[]>();
    return {
      totals: { fishyQuestions: await this.cards.countDocuments({ game: 'fishy', cardType: 'question' }), eayQuestions: await this.cards.countDocuments({ game: 'eay', cardType: 'question' }), quiplashPrompts: await this.cards.countDocuments({ game: 'quiplash', cardType: 'prompt' }), wavelengthWarmups: await this.cards.countDocuments({ game: 'wavelength', cardType: 'warmup' }) },
      nightOpen: await this.openNight(),
      protectedPlayer: 'id' in identity ? identity.id : null,
      protectedProblem: 'blocker' in identity ? identity.blocker : null,
      database: this.backups.database,
      backupLocation: this.backups.location,
      players: players.map((p) => ({ id: String(p._id), name: p.names.en, color: p.color, photoUrl: p.photo ? this.signer.url(String(p.photo)) : null, isAdmin: p.isAdmin === true, active: p.active !== false, seen: seen.get(String(p._id)) ?? 0, seenQuiplash: seenQuiplash.get(String(p._id)) ?? 0, seenWavelength: seenWavelength.get(String(p._id)) ?? 0, asked: asked.get(String(p._id)) ?? 0 })),
    };
  }

  // ── per-player reset (owner 2026-12-09: kept, with safeguards) ──
  /**
   * The records a per-player reset applies to (ADM-01, 2026-12-14): "seen" = the player's SOUNDS FISHY
   * Seen only — what the dialog and the counters name; the owner-only Quiplash / Wavelength Seen is never
   * touched here — and "asked" = every Enough About You Asked record about the player.
   */
  private async resetFilter(playerId: Types.ObjectId, kind: ResetKind): Promise<Record<string, unknown>> {
    if (kind === 'asked') return { subject: playerId };
    // owner D5 2026-12-14: one game's Seen at a time (Sounds Fishy · Quiplash · Wavelength)
    const game = SEEN_KIND_GAME[kind];
    const cards = await this.cards.distinct('_id', { game });
    return { player: playerId, card: { $in: cards } };
  }

  async playerResetPreview(playerId: string, kind: ResetKind) {
    const p = await this.players.findById(playerId, { names: 1, isAdmin: 1 }).lean<PlayerDoc>();
    if (!p) throw new NotFoundException('Player not found');
    const blockers: { code: string; message: string }[] = [];
    if (await this.openNight()) blockers.push({ code: 'unfinishedNight', message: 'A night is open — end it before resetting history.' });
    if (kind !== 'asked' && p.isAdmin) blockers.push({ code: 'protectedSeen', message: `The admin player's ${SEEN_KIND_LABEL[kind]} history is protected and is never reset.` });
    const filter = await this.resetFilter(new Types.ObjectId(playerId), kind);
    const ids = (await (kind === 'asked' ? this.asked.find(filter, { _id: 1 }) : this.seen.find(filter, { _id: 1 })).sort({ _id: 1 }).lean()).map((r) => String((r as { _id: unknown })._id));
    return { player: { id: playerId, name: p.names.en }, kind, ok: blockers.length === 0, blockers, remove: ids.length, database: this.backups.database, fingerprint: fingerprintOf([playerId, kind, ids]) };
  }

  async playerReset(playerId: string, kind: ResetKind, opts: { fingerprint: string; backupId?: string; confirmDatabase: string }) {
    const preview = await this.playerResetPreview(playerId, kind);
    if (!preview.ok) throw new AdminRefusal(preview.blockers[0]!.code, preview.blockers[0]!.message);
    if (opts.confirmDatabase !== this.backups.database) throw new AdminRefusal('wrongDatabase', 'The confirmation does not name the connected database');
    if (opts.fingerprint !== preview.fingerprint) throw new AdminRefusal('stalePreview', 'The history changed since the preview — check again');
    await this.backups.requireCurrent(opts.backupId, [kind === 'asked' ? 'askeds' : 'seens', 'players']);
    const filter = await this.resetFilter(new Types.ObjectId(playerId), kind);
    const r = kind === 'asked' ? await this.asked.deleteMany(filter) : await this.seen.deleteMany(filter);
    const left = kind === 'asked' ? await this.asked.countDocuments(filter) : await this.seen.countDocuments(filter);
    if (left) throw new AdminRefusal('verifyFailed', 'Reset could not be verified — restore from the backup', 500);
    // `remaining` = the verified count after the reset (always 0 here) — the page re-reads its counters from the server
    return { removed: r.deletedCount, remaining: left };
  }

  // ── protected Seen operations (existing SeenAdminService) ──
  async selectiveResetPreview() {
    return { ...(await this.seenAdmin.previewSelectiveReset()), database: this.backups.database };
  }

  async selectiveReset(opts: { fingerprint: string; expectedProtectedPlayer: string; backupId?: string; confirmDatabase: string }) {
    await this.backups.requireCurrent(opts.backupId, ['seens', 'players']);
    try {
      return await this.seenAdmin.applySelectiveReset({ expectedProtectedPlayer: opts.expectedProtectedPlayer, fingerprint: opts.fingerprint, confirmDatabase: opts.confirmDatabase, backupDir: join(this.backups.location!, opts.backupId!) });
    } catch (error) {
      throw new AdminRefusal('refused', error instanceof Error ? error.message : String(error));
    }
  }

  async markKnownPreview() {
    return { ...(await this.seenAdmin.previewMarkKnown()), database: this.backups.database };
  }

  async markKnown(opts: { fingerprint: string; expectedProtectedPlayer: string; confirmDatabase: string }) {
    try {
      return await this.seenAdmin.applyMarkKnown(opts);
    } catch (error) {
      throw new AdminRefusal('refused', error instanceof Error ? error.message : String(error));
    }
  }

  // ── full gameplay reset (approved scope 2026-12-08) ──
  async fullResetPreview() {
    const blockers: { code: string; message: string }[] = [];
    if (await this.openNight()) blockers.push({ code: 'unfinishedNight', message: 'A night is open — end it first.' });
    const identity = await this.seenAdmin.protectedIdentity();
    if ('blocker' in identity) blockers.push({ code: identity.blocker, message: identity.blocker === 'noAdminPlayer' ? "No admin player is set — the admin player's Seen can't be protected." : 'More than one admin player — fix that first.' });
    const db = this.connection.db!;
    const counts: Record<string, number> = {};
    for (const c of FULL_RESET_CLEARS) counts[c] = await db.collection(c).countDocuments();
    const keeper = 'id' in identity ? new Types.ObjectId(identity.id) : null;
    counts.seensRemoved = keeper ? await this.seen.countDocuments({ player: { $ne: keeper } }) : 0;
    const keptAdminSeen = keeper ? await this.seen.countDocuments({ player: keeper }) : 0;
    const kept: Record<string, number> = {};
    for (const c of ['players', 'photos', 'games', 'settings', 'packs', 'cards', 'restrictions']) kept[c] = await db.collection(c).countDocuments();
    return { ok: blockers.length === 0, blockers, protectedPlayer: keeper ? String(keeper) : null, clears: counts, keeps: { ...kept, adminSeen: keptAdminSeen }, database: this.backups.database, fingerprint: fingerprintOf([String(keeper), counts, keptAdminSeen]) };
  }

  async fullReset(opts: { fingerprint: string; backupId?: string; confirmDatabase: string; confirmPhrase: string }) {
    const preview = await this.fullResetPreview();
    if (!preview.ok) throw new AdminRefusal(preview.blockers[0]!.code, preview.blockers[0]!.message);
    if (opts.confirmDatabase !== this.backups.database) throw new AdminRefusal('wrongDatabase', 'The confirmation does not name the connected database');
    if (opts.confirmPhrase !== 'RESET GAMEPLAY') throw new AdminRefusal('confirmPhrase', 'Type RESET GAMEPLAY to confirm');
    if (opts.fingerprint !== preview.fingerprint) throw new AdminRefusal('stalePreview', 'Something changed since the preview — check again');
    await this.backups.requireCurrent(opts.backupId, [...FULL_RESET_CLEARS, 'seens', 'players']);
    const db = this.connection.db!;
    const keeper = new Types.ObjectId(preview.protectedPlayer!);
    const removed: Record<string, number> = {};
    for (const c of FULL_RESET_CLEARS) removed[c] = (await db.collection(c).deleteMany({})).deletedCount;
    removed.seens = (await this.seen.deleteMany({ player: { $ne: keeper } })).deletedCount;
    // post-operation verification
    for (const c of FULL_RESET_CLEARS) if (await db.collection(c).countDocuments()) throw new AdminRefusal('verifyFailed', `Reset could not be verified (${c}) — restore from the backup`, 500);
    if ((await this.seen.countDocuments({ player: keeper })) !== preview.keeps.adminSeen || (await this.seen.countDocuments({ player: { $ne: keeper } }))) throw new AdminRefusal('verifyFailed', "The admin player's Seen changed during the reset — restore from the backup", 500);
    return { removed, keptAdminSeen: preview.keeps.adminSeen };
  }
}
