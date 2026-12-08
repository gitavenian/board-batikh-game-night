import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { REJECTION_CODES, type GameKey, type PublicPlayer, type RejectionCode, type ViewMessage } from '@board-batikh/shared';
import { Types, type Model } from 'mongoose';
import type { GameModule } from '../engine/contract';
import type { EngineCommand } from '../engine/engine';
import { checkSetting, defaultSettings, type SettingsValues } from '../engine/settings';
import { GameRunner, GameplayError } from '../gameplay/game-runner';
import { GAME_MODULES } from '../gameplay/gameplay.module';
import { lobbyStatus } from '../gameplay/lobby';
import { PresenceService } from '../gameplay/presence.service';
import { HistoryService } from '../night/history.service';
import { NightService } from '../night/night.service';
import { PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';
import type { PackSelection } from '../selection/eligibility';
import type { HostBridge, HostGameEvent, PlayBridge, Refusal } from './bridge';
import { GAMEPLAY_SCHEMAS, PACKS_SETTING } from './command-schemas';
import { HostGateway } from './host.gateway';
import { PlayGateway } from './play.gateway';

/**
 * Connects authenticated devices to the shared gameplay engine (2026-12-08). The server is the only
 * brain: phones and the laptop send small commands; this bridge validates their shape, routes them to
 * the GameRunner (which applies the rules) or to the setup flow, and publishes one `view` per device
 * after every change — the projector view only to live host sockets, each player's view only to that
 * player's ACTIVE device(s) (PlayGateway re-checks the session per device before sending).
 *
 * Setup flow (design.md Topic 8): `pickGame` (first tap wins → setup owner) · `changeSetting` (owner;
 * shown live) · `takeOverSetup` (only while the owner is disconnected; first tap wins; settings kept) ·
 * `backFromSetup` (owner) · `start` / `startNow` (owner). Setup lives in memory (a restart returns to
 * the menu; a running game resumes from its saved state).
 */

interface SetupState {
  game: GameKey;
  owner: string;
  settings: SettingsValues;
  packs?: PackSelection[];
  allowEdits?: boolean;
  justChanged: string | null;
}

const isRejection = (code: string): code is RejectionCode => (REJECTION_CODES as readonly string[]).includes(code);
const refusal = (code: string, message?: string): Refusal => (isRejection(code) ? { code, ...(message ? { message } : {}) } : { code: 'notAllowed', message: code });

@Injectable()
export class GameplayBridge implements PlayBridge, HostBridge, OnApplicationBootstrap {
  private readonly logger = new Logger('GameplayBridge');
  private setup: SetupState | null = null;
  private nightAllowEdits = false;
  private scoreboard: 'tonight' | 'allTime' | null = null;
  private seq = 0;
  private publishing: Promise<void> | null = null;
  private again = false;
  private readonly modules: Map<string, GameModule<unknown>>;

  constructor(
    private readonly play: PlayGateway,
    private readonly host: HostGateway,
    private readonly runner: GameRunner,
    private readonly presenceService: PresenceService,
    private readonly night: NightService,
    private readonly history: HistoryService,
    @InjectModel(PLAYER_MODEL) private readonly players: Model<PlayerDoc>,
    @Inject(GAME_MODULES) modules: GameModule<unknown>[],
  ) {
    this.modules = new Map(modules.map((m) => [m.key, m]));
    play.bridge = this;
    host.bridge = this;
    runner.onChange(() => this.changed());
  }

  /** After startup recovery: an open night's saved game comes back paused. */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const resumed = await this.runner.resumeAfterRestart();
      if (resumed) this.logger.log('A saved game was restored (paused)');
    } catch (error) {
      this.logger.warn(`Saved game not restored (${error instanceof GameplayError ? error.code : (error as Error).name})`);
    }
  }

  // ───────────────────────────── phones

  presence(playerId: string, online: boolean): void {
    if (online) this.presenceService.connected(playerId);
    else this.presenceService.disconnected(playerId);
    this.changed();
  }

  async gameplay(playerId: string, event: string, body: unknown): Promise<Refusal> {
    const schema = GAMEPLAY_SCHEMAS[event as keyof typeof GAMEPLAY_SCHEMAS];
    if (!schema) return { code: 'notAllowed' };
    const parsed = schema.safeParse(body ?? {});
    if (!parsed.success) return { code: 'invalidPayload' };
    const cmd = parsed.data as Record<string, unknown>;
    const phase = typeof cmd.phaseId === 'string' ? { phaseId: cmd.phaseId } : {};
    const player = { kind: 'player' as const, playerId };
    try {
      switch (event) {
        case 'begin':
          return this.engine(player, { type: 'next', ...phase });
        case 'resume':
          return this.engine(player, { type: 'resume' });
        case 'disconnectChoice':
          return this.engine(player, { type: 'disconnectChoice', choice: cmd.choice as never });
        case 'addTime':
        case 'edit':
        case 'next':
          return this.engine(player, { type: event, ...phase });
        case 'draft':
        case 'submit':
          return this.engine(player, { type: event, payload: cmd.payload, ...phase });
        case 'gameAction':
          return this.engine(player, { type: 'gameAction', action: cmd.action, ...phase });
        case 'backToMenu':
          await this.runner.backToMenu(player);
          return null;
        default:
          return await this.lobby(playerId, event, cmd);
      }
    } catch (error) {
      if (error instanceof GameplayError) return refusal(error.code, error.code);
      throw error;
    }
  }

  private async engine(actor: { kind: 'player'; playerId: string } | { kind: 'host' }, command: EngineCommand): Promise<Refusal> {
    const result = await this.runner.handle(actor, command);
    return result.ok ? null : { code: result.code };
  }

  private async lobby(playerId: string, event: string, cmd: Record<string, unknown>): Promise<Refusal> {
    const live = this.runner.live;
    switch (event) {
      case 'pickGame': {
        if (live) return { code: 'wrongPhase' };
        if (this.setup) return { code: 'alreadyTaken' };
        const module = this.modules.get(cmd.game as string);
        if (!module) return { code: 'notAllowed', message: 'unknownGame' };
        this.setup = { game: module.key as GameKey, owner: playerId, settings: defaultSettings(module.settingsSpec), justChanged: null };
        break;
      }
      case 'changeSetting': {
        if (!this.setup) return { code: 'wrongPhase' };
        if (this.setup.owner !== playerId) return { code: 'notYourTurn' };
        const module = this.modules.get(this.setup.game)!;
        const key = cmd.key as string;
        if (key === 'packs') {
          const packs = PACKS_SETTING.safeParse(cmd.value);
          if (!packs.success) return { code: 'invalidPayload' };
          this.setup.packs = packs.data;
        } else if (key === 'allowEdits') {
          if (typeof cmd.value !== 'boolean') return { code: 'invalidPayload' };
          this.setup.allowEdits = cmd.value;
        } else {
          const check = checkSetting(module.settingsSpec, key, cmd.value);
          if (!check.ok) return { code: 'invalidPayload' };
          this.setup.settings = { ...this.setup.settings, [key]: check.value };
        }
        this.setup.justChanged = key;
        break;
      }
      case 'takeOverSetup': {
        if (!this.setup) return { code: 'wrongPhase' };
        if (this.setup.owner === playerId || this.presenceService.isOnline(this.setup.owner)) return { code: 'notAllowed' };
        this.setup.owner = playerId; // settings kept
        break;
      }
      case 'backFromSetup': {
        if (!this.setup) return { code: 'wrongPhase' };
        if (this.setup.owner !== playerId) return { code: 'notYourTurn' };
        this.setup = null;
        break;
      }
      case 'start':
      case 'startNow': {
        if (!this.setup) return { code: 'wrongPhase' };
        if (this.setup.owner !== playerId) return { code: 'notYourTurn' };
        const night = await this.night.unfinishedNight();
        if (!night || night.ending) return { code: 'notAllowed', message: 'noOpenNight' };
        const s = this.setup;
        await this.runner.start({
          night: String(night._id),
          game: s.game,
          settings: s.settings,
          engine: { allowEdits: s.allowEdits ?? this.nightAllowEdits },
          ...(s.packs ? { packs: s.packs } : {}),
          startNow: event === 'startNow',
        });
        if (this.setup === s) this.setup = null;
        this.scoreboard = null;
        break;
      }
      case 'showScoreboard':
        this.scoreboard = cmd.tab as 'tonight' | 'allTime';
        break;
      case 'hideScoreboard':
        this.scoreboard = null;
        break;
      default:
        return { code: 'notAllowed' };
    }
    this.changed();
    return null;
  }

  async leaveNight(playerId: string): Promise<boolean> {
    if (!this.runner.isPlaying(playerId)) return false;
    const r = await this.runner.handle({ kind: 'player', playerId }, { type: 'leave' });
    return r.ok;
  }

  // ───────────────────────────── laptop

  async hostCommand(event: HostGameEvent, body: Record<string, unknown>): Promise<Refusal> {
    const host = { kind: 'host' as const };
    switch (event) {
      case 'pause':
        return this.engine(host, { type: 'pause', reason: body.reason as 'host' | 'settingsOpen' });
      case 'skipRound':
        return this.engine(host, { type: 'skipRound' });
      case 'editScore':
        return this.engine(host, { type: 'editScore', scoreKey: body.scoreKey as string, delta: body.delta as number });
      case 'endGame':
        return this.engine(host, { type: 'endGame', mode: body.mode as 'leaderWins' | 'cancel' });
      case 'kickGame':
        return this.engine(host, { type: 'kick', playerId: body.playerId as string, scope: 'game' });
    }
  }

  async kickTonight(playerId: string): Promise<boolean> {
    if (!this.runner.isPlaying(playerId)) return false;
    const r = await this.runner.handle({ kind: 'host' }, { type: 'kick', playerId, scope: 'night' });
    return r.ok;
  }

  nightSettings(settings: { allowEdits?: boolean }): void {
    if (settings.allowEdits !== undefined) this.nightAllowEdits = settings.allowEdits;
  }

  nightEnded(): void {
    this.setup = null;
    this.scoreboard = null;
    void this.runner.abandon();
  }

  // ───────────────────────────── views

  /** Republish every device's view (coalesced: bursts of changes cause one extra pass at most). */
  changed(): void {
    if (this.publishing) {
      this.again = true;
      return;
    }
    this.publishing = (async () => {
      do {
        this.again = false;
        try {
          await this.publish();
        } catch (error) {
          this.logger.warn(`publish failed (${(error as Error).name})`);
        }
      } while (this.again);
      this.publishing = null;
    })();
  }

  /** Resolves when the current publishing pass (if any) has finished (tests). */
  async settled(): Promise<void> {
    while (this.publishing) await this.publishing;
  }

  private async publish(): Promise<void> {
    const night = await this.night.unfinishedNight();
    if (!night || night.ending) return;
    const members = NightService.activePlayers(night);
    const order = night.players.map(String);
    const docs = await this.players.find({ _id: { $in: members.map((m) => new Types.ObjectId(m)) } }, { names: 1, color: 1, isAdmin: 1 }).lean();
    const byId = new Map(docs.map((d) => [String(d._id), d]));
    const online = this.presenceService.online();
    const publicPlayers: PublicPlayer[] = members
      .filter((id) => byId.has(id))
      .map((id) => ({ id, name: byId.get(id)!.names.en, color: byId.get(id)!.color, photoUrl: null, joinNumber: order.indexOf(id) + 1, connected: online.has(id) }));
    const admins = docs.filter((d) => d.isAdmin).map((d) => String(d._id));
    const seq = ++this.seq;

    const views = this.runner.views(publicPlayers, admins);
    if (views) {
      this.host.sendProjectorView({ ...views.projector, seq });
      for (const [playerId, view] of Object.entries(views.players)) await this.play.sendPlayerView(playerId, { ...view, seq });
      return;
    }

    // Menu / setup (no game running): public lobby state only — never secrets.
    const status = lobbyStatus(members, online);
    const setup = this.setup
      ? {
          game: this.setup.game,
          owner: this.setup.owner,
          ownerConnected: online.has(this.setup.owner),
          settings: this.setup.settings,
          packs: this.setup.packs ?? null,
          allowEdits: this.setup.allowEdits ?? this.nightAllowEdits,
          justChanged: this.setup.justChanged,
        }
      : null;
    const scoreboard = this.scoreboard ? await this.scoreboardView(String(night._id)) : null;
    const base = { seq, screen: setup ? 'setup' : 'menu', players: publicPlayers, timer: { kind: 'none' }, overlay: { kind: 'none' } } as const;
    const lobby = { ready: status.ready, missing: status.missing, games: [...this.modules.keys()] };
    this.host.sendProjectorView({ audience: 'projector', ...base, game: { lobby, setup, scoreboard } } satisfies ViewMessage);
    for (const p of publicPlayers) {
      const isOwner = setup?.owner === p.id;
      await this.play.sendPlayerView(p.id, {
        audience: 'player',
        ...base,
        you: { playerId: p.id, isAdmin: admins.includes(p.id) },
        game: { lobby, setup, scoreboard, isSetupOwner: isOwner, canTakeOverSetup: !!setup && !isOwner && !setup.ownerConnected, canStart: isOwner, canStartNow: isOwner && !status.ready },
      } satisfies ViewMessage);
    }
  }

  private async scoreboardView(nightId: string): Promise<{ tab: string; rows: unknown }> {
    if (this.scoreboard === 'allTime') return { tab: 'allTime', rows: (await this.history.allTimeWins()).map((r) => ({ playerId: r.playerId, name: r.name, wins: r.wins })) };
    const summary = await this.history.nightSummary(nightId);
    return { tab: 'tonight', rows: summary ? { games: summary.games.length, champions: summary.champions, championWins: summary.championWins } : null };
  }
}
