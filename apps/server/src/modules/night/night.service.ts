import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { GameKey } from '@board-batikh/shared';
import { Types, type Model } from 'mongoose';
import { pickStarter, usesRotatingStarter } from '../engine/rotation';
import { GAME_MODEL, type GameDoc } from '../content/schemas/game.schema';
import { PLAYER_MODEL } from '../players/schemas/player.schema';
import { DEVICE_SESSION_MODEL, type DeviceSessionDoc } from './schemas/device-session.schema';
import { LIVE_STATE_KEY, LIVE_STATE_MODEL, type LiveStateDoc } from './schemas/live-state.schema';
import { NIGHT_MODEL, type NightDoc } from './schemas/night.schema';

/**
 * Night lifecycle (design.md Topics 1, 4, 9 + decisions.md §4 "Night & session lifecycle", 2026-12-08).
 * Internal service only — no routes or socket actions are exposed (LAN/auth blocker).
 *
 *  - One unfinished night (status "open", possibly with an ending marker) — unique index.
 *  - Members (join order, never removed) vs active participation (departed = left/removed tonight).
 *  - End night is a sequence of idempotent steps (no multi-record transactions on standalone MongoDB):
 *      1 mark ending + capture real/test   2 clear LiveState   3 delete sessions   4 real → ended / test → delete
 *    Startup recovery finishes interrupted endings BEFORE any other action is accepted.
 */

export type NightErrorCode = 'notReady' | 'alreadyOpen' | 'noSuchNight' | 'notOpen' | 'ending' | 'unknownPlayer' | 'notMember' | 'unknownGame' | 'invalid' | 'conflict' | 'playerInUnfinishedNight' | 'approvalRequired' | 'notAuthorized' | 'noSession';

export class NightError extends Error {
  constructor(
    readonly code: NightErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'NightError';
  }
}

export interface GameResultInput {
  /** Idempotency id of this game run; recording the same id twice changes nothing. */
  resultId: string;
  gameKey: GameKey;
  winners: string[];
  cancelled?: boolean;
  /** Wavelength only: the winning team's name (required when won). */
  teamName?: string | null;
}

export type EndStep = 'marked' | 'liveStateCleared' | 'sessionsDeleted' | 'finished';

export interface RecoveryReport {
  endingsFinished: string[];
  orphanLiveStateRemoved: boolean;
  orphanSessionsRemoved: number;
  unfinishedNight: string | null;
  liveStateToResume: boolean;
}

const oid = (id: string | Types.ObjectId) => (typeof id === 'string' ? new Types.ObjectId(id) : id);
type NightLean = NightDoc & { departed: Types.ObjectId[]; kicked?: Types.ObjectId[]; ending: { startedAt: Date; isTest: boolean } | null };

@Injectable()
export class NightService {
  private ready = false;

  constructor(
    @InjectModel(NIGHT_MODEL) private readonly nights: Model<NightDoc>,
    @InjectModel(DEVICE_SESSION_MODEL) private readonly sessions: Model<DeviceSessionDoc>,
    @InjectModel(LIVE_STATE_MODEL) private readonly liveStates: Model<LiveStateDoc>,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<unknown>,
    @InjectModel(GAME_MODEL) private readonly games: Model<GameDoc>,
  ) {}

  /** True once startup recovery has run; every changing action waits for it. */
  get isReady(): boolean {
    return this.ready;
  }

  assertReady(): void {
    if (!this.ready) throw new NightError('notReady', 'Startup recovery has not finished yet');
  }

  // ─────────────────────────────────────────── reading

  async unfinishedNight(): Promise<NightLean | null> {
    return this.nights.findOne({ status: 'open' }).lean<NightLean>();
  }

  private async activeNight(nightId: string | Types.ObjectId): Promise<NightLean> {
    const night = await this.nights.findById(oid(nightId)).lean<NightLean>();
    if (!night) throw new NightError('noSuchNight', 'Night does not exist');
    if (night.status !== 'open') throw new NightError('notOpen', 'The night has ended');
    if (night.ending) throw new NightError('ending', 'The night is ending');
    return night;
  }

  /** Members still taking part tonight, in join order. */
  static activePlayers(night: { players: unknown[]; departed?: unknown[] }): string[] {
    const departed = new Set((night.departed ?? []).map(String));
    return night.players.map(String).filter((p) => !departed.has(p));
  }

  /** Permanent deletion is blocked while the player belongs to an unfinished night (open, recovering or ending). */
  async assertPlayerDeletable(playerId: string | Types.ObjectId): Promise<void> {
    if (await this.nights.exists({ status: 'open', players: oid(playerId) })) {
      throw new NightError('playerInUnfinishedNight', 'The player belongs to an unfinished night — end the night first');
    }
  }

  // ─────────────────────────────────────────── opening, joining, leaving

  async openNight(options: { isTest: boolean }): Promise<NightLean> {
    this.assertReady();
    try {
      const created = await this.nights.create({ isTest: options.isTest });
      return created.toObject() as NightLean;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new NightError('alreadyOpen', 'A night is already open (or still ending)');
      throw error;
    }
  }

  /**
   * What a (re)join needs (decided 2026-12-08): a NEW member (first claim tonight) or a member KICKED
   * FROM TONIGHT needs authenticated host approval; a voluntary leaver may return freely.
   */
  async joinRequirement(nightId: string | Types.ObjectId, playerId: string | Types.ObjectId): Promise<'firstClaim' | 'kickedTonight' | 'none'> {
    const night = await this.activeNight(nightId);
    const p = String(playerId);
    if (!night.players.map(String).includes(p)) return 'firstClaim';
    if ((night.kicked ?? []).map(String).includes(p)) return 'kickedTonight';
    return 'none';
  }

  /**
   * Join (append to join order) or rejoin (reactivate in the ORIGINAL position). Idempotent.
   * `hostApproved` must come from a verified host approval (SessionService does this); without it a
   * new member or a player kicked from tonight is refused. A rejoining player takes part from the
   * NEXT game — adding them to a running game is the engine's decision, never done here.
   */
  async join(nightId: string | Types.ObjectId, playerId: string | Types.ObjectId, options: { hostApproved: boolean }): Promise<{ status: 'joined' | 'rejoined' | 'alreadyActive'; joinIndex: number }> {
    this.assertReady();
    const id = oid(nightId);
    const p = oid(playerId);
    if (!(await this.players.exists({ _id: p }))) throw new NightError('unknownPlayer', 'Player does not exist');
    const requirement = await this.joinRequirement(id, p);
    if (requirement !== 'none' && !options.hostApproved) {
      throw new NightError('approvalRequired', requirement === 'firstClaim' ? 'The first claim of a player tonight needs host approval' : 'A player kicked from tonight needs host approval to return');
    }
    const active = { _id: id, status: 'open' as const, ending: null };
    let status: 'joined' | 'rejoined' | 'alreadyActive' = 'alreadyActive';
    if (options.hostApproved && (await this.nights.updateOne({ ...active, players: { $ne: p } }, { $push: { players: p } })).modifiedCount === 1) status = 'joined';
    else if ((await this.nights.updateOne({ ...active, players: p, departed: p, kicked: { $ne: p } }, { $pull: { departed: p } })).modifiedCount === 1) status = 'rejoined';
    else if (options.hostApproved && (await this.nights.updateOne({ ...active, players: p, kicked: p }, { $pull: { departed: p, kicked: p } })).modifiedCount === 1) status = 'rejoined';
    const night = await this.activeNight(id); // also reports ended/ending/missing nights
    if ((night.departed ?? []).map(String).includes(String(p))) throw new NightError('approvalRequired', 'The player could not be reactivated');
    const joinIndex = night.players.map(String).indexOf(String(p));
    if (joinIndex < 0) throw new NightError('conflict', 'Could not join the night');
    return { status, joinIndex };
  }

  /**
   * "Leave tonight" (voluntary; may return freely) or "Kick → From tonight" (`kickedTonight`; may only
   * return with host approval): no longer active, session revoked; membership, join order and earned
   * wins are kept. Idempotent. "Kick → From this game" is engine-level and does not come here.
   */
  async leave(nightId: string | Types.ObjectId, playerId: string | Types.ObjectId, options: { kickedTonight?: boolean } = {}): Promise<{ sessionRevoked: boolean; returnCredentialKept: boolean }> {
    this.assertReady();
    const id = oid(nightId);
    const p = oid(playerId);
    const night = await this.activeNight(id);
    if (!night.players.map(String).includes(String(p))) throw new NightError('notMember', 'The player is not a member of this night');
    await this.nights.updateOne({ _id: id, status: 'open', ending: null, players: p }, { $addToSet: options.kickedTonight ? { departed: p, kicked: p } : { departed: p } });
    if (options.kickedTonight) {
      const revoked = await this.sessions.deleteMany({ night: id, player: p });
      return { sessionRevoked: revoked.deletedCount > 0, returnCredentialKept: false };
    }
    // Voluntary leave: the original device's session becomes a return-only credential (2-A).
    const kept = await this.sessions.updateMany({ night: id, player: p }, { $set: { returnOnly: true } });
    return { sessionRevoked: false, returnCredentialKept: kept.matchedCount > 0 };
  }

  // ─────────────────────────────────────────── rotation, results, test mode

  /**
   * Rotating starter (decisions.md §4): the next ELIGIBLE player in join order (eligible = active
   * and taking part in this game) starts; Quiplash and Wavelength don't advance the rotation.
   * The rotation position is advanced with a conditional write (no lost updates).
   */
  async pickStarter(nightId: string | Types.ObjectId, game: GameKey, inGame: string[]): Promise<string | null> {
    this.assertReady();
    const night = await this.activeNight(nightId);
    const active = new Set(NightService.activePlayers(night));
    const eligible = inGame.map(String).filter((p) => active.has(p));
    const pick = pickStarter(game, night.players.map(String), night.rotationIndex ?? 0, eligible);
    if (!usesRotatingStarter(game) || pick.starter === null) return pick.starter;
    const r = await this.nights.updateOne({ _id: night._id, status: 'open', ending: null, rotationIndex: night.rotationIndex ?? 0 }, { $set: { rotationIndex: pick.nextRotationIndex } });
    if (r.matchedCount !== 1) throw new NightError('conflict', 'The rotation changed at the same time — try again');
    return pick.starter;
  }

  /** Records a finished or cancelled game. Validated as a whole night; idempotent per resultId. */
  async recordGame(nightId: string | Types.ObjectId, input: GameResultInput): Promise<{ recorded: boolean }> {
    this.assertReady();
    if (!input.resultId) throw new NightError('invalid', 'resultId is required');
    const night = await this.activeNight(nightId);
    if ((night.gamesPlayed ?? []).some((g) => g.resultId === input.resultId)) return { recorded: false };
    const game = await this.games.findOne({ key: input.gameKey }).lean<{ _id: Types.ObjectId }>();
    if (!game) throw new NightError('unknownGame', `No Game row for "${input.gameKey}"`);
    const entry = {
      game: game._id,
      gameKey: input.gameKey,
      winners: input.winners.map(oid),
      cancelled: !!input.cancelled,
      teamName: input.teamName ?? null,
      endedAt: new Date(),
      resultId: input.resultId,
    };
    // Validate the night exactly as it will look (schema rules + reference checks).
    const candidate = this.nights.hydrate(night);
    candidate.gamesPlayed.push(entry);
    try {
      await candidate.validate();
    } catch (error) {
      throw new NightError('invalid', (error as Error).message);
    }
    const r = await this.nights.updateOne({ _id: night._id, status: 'open', ending: null, 'gamesPlayed.resultId': { $ne: input.resultId } }, { $push: { gamesPlayed: entry } });
    if (r.modifiedCount === 1) return { recorded: true };
    const again = await this.nights.findById(night._id).lean<NightLean>();
    if (again?.gamesPlayed.some((g) => g.resultId === input.resultId)) return { recorded: false };
    throw new NightError('conflict', 'The night changed while recording the result');
  }

  /** The Test night switch: may change during the night; the value at End night decides. */
  async setTestMode(nightId: string | Types.ObjectId, isTest: boolean): Promise<void> {
    this.assertReady();
    const r = await this.nights.updateOne({ _id: oid(nightId), status: 'open', ending: null }, { $set: { isTest } });
    if (r.matchedCount !== 1) await this.activeNight(nightId); // throws the precise reason
  }

  /**
   * "Back" on the laptop right after Start night (owner decision 2026-12-08): cancel tonight while
   * NOTHING has happened yet — no game played or recorded and no live game. The night (real or test)
   * is removed completely with its device sessions; nothing is saved. Refused once a game exists.
   * The delete itself re-checks the conditions atomically (a result recorded at the same moment wins).
   */
  async cancelNight(nightId: string | Types.ObjectId): Promise<void> {
    this.assertReady();
    const id = oid(nightId);
    const night = await this.activeNight(id); // open and not ending, else the precise reason
    if ((night.gamesPlayed ?? []).length > 0) throw new NightError('conflict', 'A game was already played tonight — use End night');
    if (await this.liveStates.exists({ key: LIVE_STATE_KEY, night: id })) throw new NightError('conflict', 'A game is running — end it first');
    const removed = await this.nights.deleteOne({ _id: id, status: 'open', ending: null, gamesPlayed: { $size: 0 } });
    if (removed.deletedCount !== 1) throw new NightError('conflict', 'The night changed at the same time — try again');
    await this.sessions.deleteMany({ night: id });
  }

  // ─────────────────────────────────────────── ending + recovery

  /**
   * End night. Step 1 atomically marks the night as ending and captures the final real/test choice;
   * the remaining steps are idempotent and also run from startup recovery. `afterStep` is a test hook
   * (an exception thrown there simulates a crash at that point).
   */
  async endNight(nightId: string | Types.ObjectId, options: { afterStep?: (step: EndStep) => void | Promise<void> } = {}): Promise<{ kept: boolean; alreadyEnded: boolean }> {
    this.assertReady();
    const id = oid(nightId);
    const marked = await this.nights.updateOne({ _id: id, status: 'open', ending: null }, [{ $set: { ending: { startedAt: '$NOW', isTest: '$isTest' } } }], { updatePipeline: true });
    if (marked.matchedCount === 0) {
      const night = await this.nights.findById(id).lean<NightLean>();
      if (!night) return { kept: false, alreadyEnded: true }; // a test night already deleted
      if (night.status === 'ended') return { kept: true, alreadyEnded: true };
      // already ending → continue below (retry)
    }
    await options.afterStep?.('marked');
    return this.finishEnding(id, options.afterStep);
  }

  private async finishEnding(id: Types.ObjectId, afterStep?: (step: EndStep) => void | Promise<void>): Promise<{ kept: boolean; alreadyEnded: boolean }> {
    const night = await this.nights.findById(id).lean<NightLean>();
    if (!night) return { kept: false, alreadyEnded: true };
    if (night.status === 'ended') return { kept: true, alreadyEnded: true };
    if (!night.ending) throw new NightError('conflict', 'The night is not marked as ending');
    const isTest = night.ending.isTest;

    await this.liveStates.deleteOne({ key: LIVE_STATE_KEY, night: id });
    await afterStep?.('liveStateCleared');
    await this.sessions.deleteMany({ night: id });
    await afterStep?.('sessionsDeleted');
    // Late writers re-check the night after creating anything, but clear once more before finishing.
    await this.liveStates.deleteOne({ key: LIVE_STATE_KEY, night: id });
    await this.sessions.deleteMany({ night: id });

    if (isTest) {
      // Test nights keep no game history or earned stickers (Seen/Asked are separate and kept).
      await this.nights.deleteOne({ _id: id, status: 'open', ending: { $ne: null } });
    } else {
      await this.nights.updateOne({ _id: id, status: 'open', ending: { $ne: null } }, { $set: { status: 'ended', endedAt: night.ending.startedAt, isTest: false, ending: null } });
    }
    await afterStep?.('finished');
    return { kept: !isTest, alreadyEnded: false };
  }

  /**
   * Startup recovery — must run before any other action (the service refuses everything until then):
   * finishes interrupted endings, removes a LiveState or sessions that belong to no unfinished night,
   * and reports whether an open night has a game to resume (it resumes PAUSED, engine rules).
   */
  async recoverOnStartup(): Promise<RecoveryReport> {
    const report: RecoveryReport = { endingsFinished: [], orphanLiveStateRemoved: false, orphanSessionsRemoved: 0, unfinishedNight: null, liveStateToResume: false };
    for (const night of await this.nights.find({ status: 'open', ending: { $ne: null } }).lean<NightLean[]>()) {
      await this.finishEnding(night._id);
      report.endingsFinished.push(String(night._id));
    }
    const open = await this.nights.findOne({ status: 'open', ending: null }).lean<NightLean>();
    report.unfinishedNight = open ? String(open._id) : null;
    const live = await this.liveStates.findOne({ key: LIVE_STATE_KEY }, { night: 1 }).lean<{ night: Types.ObjectId }>();
    if (live && (!open || String(live.night) !== String(open._id))) {
      await this.liveStates.deleteOne({ key: LIVE_STATE_KEY, night: live.night });
      report.orphanLiveStateRemoved = true;
    } else if (live) report.liveStateToResume = true;
    const orphanSessions = await this.sessions.deleteMany(open ? { night: { $ne: open._id } } : {});
    report.orphanSessionsRemoved = orphanSessions.deletedCount;
    this.ready = true;
    return report;
  }
}
