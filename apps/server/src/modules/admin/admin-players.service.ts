import { PRONOUNS } from '@board-batikh/shared';
import { BadRequestException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Types, type Connection, type Model } from 'mongoose';
import { z } from 'zod';
import { CARD_MODEL } from '../content/schemas/card.schema';
import { ASKED_MODEL, SEEN_MODEL } from '../content/schemas/seen-asked.schema';
import { HistoryService } from '../night/history.service';
import { DEVICE_SESSION_MODEL } from '../night/schemas/device-session.schema';
import { NIGHT_MODEL, type NightDoc } from '../night/schemas/night.schema';
import { PhotoProcessingError, processImage } from '../photos/image-processing';
import { isPhotoReferenced } from '../photos/photo-references';
import { PhotoUrlSigner } from '../photos/photo-urls';
import { PHOTO_MODEL } from '../photos/schemas/photo.schema';
import { HEX_COLOR, PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';
import { RESTRICTION_MODEL } from '../selection/schemas/restriction.schema';
import { AdminBackupService } from './admin-backup.service';
import { AdminRefusal, fingerprintOf, seenCountsByGame, staleEdit, type SeenGame } from './admin-common';

const { EJSON } = mongoose.mongo.BSON;

const name = (max = 60) => z.string().trim().max(max);
export const PlayerInput = z
  .object({
    names: z.object({ en: name().min(1, 'English name is required'), ar: name().nullable().optional(), hy: name().nullable().optional() }).strict(),
    pronoun: z.enum(PRONOUNS),
    color: z.string().regex(HEX_COLOR, 'Colour must be #RRGGBB'),
    active: z.boolean().default(true),
    isAdmin: z.boolean().default(false),
  })
  .strict();
export const PlayerPatch = PlayerInput.partial().extend({ expectedUpdatedAt: z.string().min(1) }).strict();

export interface AdminPlayerRow {
  id: string;
  names: { en: string; ar: string | null; hy: string | null };
  pronoun: string;
  color: string;
  photoUrl: string | null;
  active: boolean;
  isAdmin: boolean;
  wins: number;
  /** Sounds Fishy questions seen (the per-player Seen reset applies to exactly these). */
  seen: number;
  /** Owner-only Test Night Seen (admin player): Quiplash prompts / Wavelength warm-ups — read-only here. */
  seenQuiplash: number;
  seenWavelength: number;
  asked: number;
  updatedAt: string;
}

type PlayerLean = PlayerDoc & { updatedAt?: Date; createdAt?: Date };
type Counts = { wins: Map<string, number>; seen: Record<SeenGame, Map<string, number>>; asked: Map<string, number> };

/**
 * /admin Players (approved design + decisions 2026-12-05/08/09). Permanent identity = MongoDB _id —
 * names, avatar and colour can change without touching history (nights keep the id). Duplicate
 * English names are allowed. At most one designated admin player (Herd merge check + protected
 * Seen identity) — a player privilege only, never /admin access.
 */
@Injectable()
export class AdminPlayersService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<PlayerDoc>,
    @InjectModel(PHOTO_MODEL) private readonly photos: Model<unknown>,
    @InjectModel(SEEN_MODEL) private readonly seen: Model<unknown>,
    @InjectModel(ASKED_MODEL) private readonly asked: Model<unknown>,
    @InjectModel(CARD_MODEL) private readonly cards: Model<unknown>,
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
    @InjectModel(DEVICE_SESSION_MODEL) private readonly sessions: Model<unknown>,
    @InjectModel(RESTRICTION_MODEL) private readonly restrictions: Model<unknown>,
    private readonly history: HistoryService,
    private readonly signer: PhotoUrlSigner,
    private readonly backups: AdminBackupService,
  ) {}

  private row(p: PlayerLean, counts: Counts): AdminPlayerRow {
    const id = String(p._id);
    return {
      id,
      names: { en: p.names.en, ar: p.names.ar ?? null, hy: p.names.hy ?? null },
      pronoun: p.pronoun,
      color: p.color,
      photoUrl: p.photo ? this.signer.url(String(p.photo)) : null,
      active: p.active !== false,
      isAdmin: p.isAdmin === true,
      wins: counts.wins.get(id) ?? 0,
      seen: counts.seen.fishy.get(id) ?? 0,
      seenQuiplash: counts.seen.quiplash.get(id) ?? 0,
      seenWavelength: counts.seen.wavelength.get(id) ?? 0,
      asked: counts.asked.get(id) ?? 0,
      updatedAt: (p.updatedAt ?? p.createdAt ?? new Date(0)).toISOString(),
    };
  }

  private async counts(): Promise<Counts> {
    const group = async (model: Model<unknown>, field: string) =>
      new Map((await model.aggregate<{ _id: Types.ObjectId; n: number }>([{ $group: { _id: `$${field}`, n: { $sum: 1 } } }])).map((r) => [String(r._id), r.n]));
    const wins = new Map((await this.history.allTimeWins()).map((w) => [w.playerId, w.wins]));
    // `seen` = Sounds Fishy only (same number as Seen & asked); the owner-only categories are separate (ADM-01/05)
    return { wins, seen: await seenCountsByGame(this.seen, this.cards.collection.name), asked: await group(this.asked, 'subject') };
  }

  async list(): Promise<AdminPlayerRow[]> {
    const counts = await this.counts();
    const rows = await this.players.find().sort({ createdAt: 1, _id: 1 }).lean<PlayerLean[]>();
    return rows.map((p) => this.row(p, counts));
  }

  async one(id: string): Promise<AdminPlayerRow> {
    const p = await this.players.findById(id).lean<PlayerLean>();
    if (!p) throw new NotFoundException('Player not found');
    return this.row(p, await this.counts());
  }

  private async assertSingleAdmin(wantAdmin: boolean | undefined, self: string | null): Promise<void> {
    if (!wantAdmin) return;
    const other = await this.players.findOne({ isAdmin: true, ...(self ? { _id: { $ne: new Types.ObjectId(self) } } : {}) }, { 'names.en': 1 }).lean<PlayerLean>();
    if (other) throw new AdminRefusal('adminPlayerExists', `${other.names.en} is already the admin player — turn it off there first (at most one admin player).`);
  }

  async create(input: z.infer<typeof PlayerInput>): Promise<AdminPlayerRow> {
    await this.assertSingleAdmin(input.isAdmin, null);
    const doc = await this.players.create({ names: { en: input.names.en, ar: input.names.ar ?? null, hy: input.names.hy ?? null }, pronoun: input.pronoun, color: input.color.toUpperCase(), active: input.active, isAdmin: input.isAdmin });
    return this.one(String(doc._id));
  }

  /** Optimistic concurrency: the edit applies only if nobody saved this player since it was loaded. */
  async update(id: string, patch: z.infer<typeof PlayerPatch>): Promise<AdminPlayerRow> {
    const current = await this.players.findById(id).lean<PlayerLean>();
    if (!current) throw new NotFoundException('Player not found');
    if ((current.updatedAt ?? current.createdAt)?.toISOString() !== patch.expectedUpdatedAt) throw staleEdit();
    await this.assertSingleAdmin(patch.isAdmin, id);
    const set: Record<string, unknown> = {};
    if (patch.names) {
      set['names.en'] = patch.names.en;
      if (patch.names.ar !== undefined) set['names.ar'] = patch.names.ar;
      if (patch.names.hy !== undefined) set['names.hy'] = patch.names.hy;
    }
    if (patch.pronoun) set.pronoun = patch.pronoun;
    if (patch.color) set.color = patch.color.toUpperCase();
    if (patch.active !== undefined) set.active = patch.active;
    if (patch.isAdmin !== undefined) set.isAdmin = patch.isAdmin;
    const res = await this.players.updateOne({ _id: current._id, updatedAt: current.updatedAt }, { $set: set }, { runValidators: true });
    if (!res.matchedCount) throw staleEdit();
    return this.one(id);
  }

  /** New avatar → validated 512px WebP Photo (existing Photo service); the old Photo is kept (no automatic deletion). */
  async setAvatar(id: string, bytes: Buffer, expectedUpdatedAt: string | undefined): Promise<AdminPlayerRow> {
    const current = await this.players.findById(id).lean<PlayerLean>();
    if (!current) throw new NotFoundException('Player not found');
    if (expectedUpdatedAt && (current.updatedAt ?? current.createdAt)?.toISOString() !== expectedUpdatedAt) throw staleEdit();
    let processed;
    try {
      processed = await processImage(bytes, 'avatar');
    } catch (error) {
      if (error instanceof PhotoProcessingError) throw new BadRequestException({ code: error.code, message: error.message });
      throw error;
    }
    const photo = (await this.photos.create(processed)) as unknown as { _id: Types.ObjectId };
    await this.players.updateOne({ _id: current._id }, { $set: { photo: photo._id } });
    return this.one(id);
  }

  /** READ-ONLY deletion preview: what goes, what stays, what blocks. */
  async deletePreview(id: string) {
    const p = await this.players.findById(id).lean<PlayerLean>();
    if (!p) throw new NotFoundException('Player not found');
    const oid = p._id;
    const blockers: { code: string; message: string }[] = [];
    // decisions.md 2026-12-08: refused while the player belongs to an unfinished night (open / ending).
    if (await this.nights.exists({ status: 'open', players: oid })) blockers.push({ code: 'unfinishedNight', message: "This player is in tonight's unfinished night — end the night first." });
    if (p.isAdmin) blockers.push({ code: 'adminPlayer', message: 'This is the admin player — turn Admin player off first.' });
    const restrictions = await this.restrictions.countDocuments({ players: oid });
    if (restrictions) blockers.push({ code: 'restrictions', message: `This player is part of ${restrictions} private content restriction(s). They are never removed or reassigned silently — update the private restrictions first.` });
    const counts = {
      seen: await this.seen.countDocuments({ player: oid }),
      asked: await this.asked.countDocuments({ subject: oid }),
      sessions: await this.sessions.countDocuments({ player: oid }),
      photo: p.photo ? 1 : 0,
      nightsKept: await this.nights.countDocuments({ players: oid }),
      winsKept: (await this.history.allTimeWins()).find((w) => w.playerId === id)?.wins ?? 0,
    };
    return { player: { id, name: p.names.en }, ok: blockers.length === 0, blockers, counts, database: this.backups.database, fingerprint: fingerprintOf([id, p.updatedAt, counts]) };
  }

  /**
   * Permanent deletion (decisions.md 2026-12-08): profile, avatar (if nothing else uses it), Seen and
   * Asked go. Completed nights keep the original id → shown as "Deleted player"; results never change.
   */
  async remove(id: string, opts: { fingerprint: string; backupId?: string; confirmDatabase: string; confirmName: string }) {
    const preview = await this.deletePreview(id);
    if (!preview.ok) throw new AdminRefusal(preview.blockers[0]!.code, preview.blockers[0]!.message);
    if (opts.confirmDatabase !== this.backups.database) throw new AdminRefusal('wrongDatabase', 'The confirmation does not name the connected database');
    if (opts.confirmName.trim() !== preview.player.name) throw new AdminRefusal('confirmName', 'Type the player\'s English name exactly to confirm');
    if (opts.fingerprint !== preview.fingerprint) throw new AdminRefusal('stalePreview', 'Something changed since the preview — check again');
    await this.backups.requireCurrent(opts.backupId, ['players', 'seens', 'askeds', 'devicesessions', 'photos', 'nights', 'restrictions']);
    const oid = new Types.ObjectId(id);
    const p = await this.players.findById(oid).lean<PlayerLean>();
    if (!p) throw new NotFoundException('Player not found');
    const seen = await this.seen.deleteMany({ player: oid });
    const asked = await this.asked.deleteMany({ subject: oid });
    const sessions = await this.sessions.deleteMany({ player: oid });
    await this.players.deleteOne({ _id: oid });
    let photoRemoved = false;
    if (p.photo && !(await isPhotoReferenced(this.connection, p.photo))) {
      await this.connection.db!.collection('photos').deleteOne({ _id: p.photo });
      photoRemoved = true;
    }
    // post-operation verification
    const left = (await this.players.exists({ _id: oid })) || (await this.seen.exists({ player: oid })) || (await this.asked.exists({ subject: oid }));
    if (left) throw new AdminRefusal('verifyFailed', 'Deletion could not be verified — restore from the backup', HttpStatus.INTERNAL_SERVER_ERROR);
    return { deleted: true, removed: { seen: seen.deletedCount, asked: asked.deletedCount, sessions: sessions.deletedCount, photo: photoRemoved ? 1 : 0 }, kept: { nights: preview.counts.nightsKept, wins: preview.counts.winsKept } };
  }

  /** Backups that contain this database's players (for the name comparison). */
  nameBackups() {
    return this.backups.listWithPlayers();
  }

  /** READ-ONLY: names now vs a verified backup, matched by permanent id. Only differing fields are listed. */
  async compareNames(backupId: string) {
    const backup = EJSON.parse(this.backups.readPlayers(backupId)) as { _id: Types.ObjectId; names?: Record<string, string | null> }[];
    const now = new Map((await this.players.find({}, { names: 1 }).lean<PlayerLean[]>()).map((p) => [String(p._id), p]));
    const diffs: { playerId: string; current: string; field: 'en' | 'ar' | 'hy'; backup: string | null; now: string | null }[] = [];
    for (const b of backup) {
      const cur = now.get(String(b._id));
      if (!cur) continue;
      for (const field of ['en', 'ar', 'hy'] as const) {
        const was = b.names?.[field] ?? null;
        const is = (cur.names as Record<string, string | null>)[field] ?? null;
        if (was !== is) diffs.push({ playerId: String(b._id), current: cur.names.en, field, backup: was, now: is });
      }
    }
    return { backupId, diffs, fingerprint: fingerprintOf(diffs) };
  }

  /** Restores ONLY the explicitly selected name fields (each must still differ exactly as previewed). */
  async restoreNames(backupId: string, fields: { playerId: string; field: 'en' | 'ar' | 'hy' }[], fingerprint: string) {
    const cmp = await this.compareNames(backupId);
    if (cmp.fingerprint !== fingerprint) throw new AdminRefusal('stalePreview', 'Names changed since the comparison — compare again');
    let restored = 0;
    for (const f of fields) {
      const d = cmp.diffs.find((x) => x.playerId === f.playerId && x.field === f.field);
      if (!d) throw new AdminRefusal('notADifference', 'A selected field is not a difference any more');
      if (f.field === 'en' && !d.backup) throw new AdminRefusal('englishRequired', 'The English name cannot be empty');
      const r = await this.players.updateOne({ _id: new Types.ObjectId(f.playerId), [`names.${f.field}`]: d.now }, { $set: { [`names.${f.field}`]: d.backup } }, { runValidators: true });
      if (!r.modifiedCount) throw staleEdit();
      restored += 1;
    }
    return { restored };
  }
}
