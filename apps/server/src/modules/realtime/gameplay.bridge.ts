import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { REJECTION_CODES, type GameKey, type PublicPlayer, type RejectionCode, type ViewMessage } from '@board-batikh/shared';
import type { Model } from 'mongoose';
import type { GameModule } from '../engine/contract';
import { activePlayers, type EngineCommand } from '../engine/engine';
import { manageView, type ManageView } from '../engine/views';
import { checkSetting, defaultSettings, testOnlySettingsOn, type SettingsValues } from '../engine/settings';
import { GameRunner, GameplayError } from '../gameplay/game-runner';
import { GAME_MODULES } from '../gameplay/gameplay.module';
import { lobbyStatus } from '../gameplay/lobby';
import { PresenceService } from '../gameplay/presence.service';
import { HistoryService } from '../night/history.service';
import { NightService } from '../night/night.service';
import { PhotoUrlSigner } from '../photos/photo-urls';
import { TempPhotoStore } from '../photos/temp-photo-store';
import { PLAYER_MODEL, type PlayerDoc } from '../players/schemas/player.schema';
import { CARD_MODEL } from '../content/schemas/card.schema';
import { PACK_MODEL } from '../content/schemas/pack.schema';
import type { PackSelection } from '../selection/eligibility';
import { cryptoRng } from '../engine/random';
import { randomTeams, reconcileTeams, teamChange, teamsIssue } from '../games/wavelength/wavelength';
import type { HostBridge, HostGameEvent, PlayBridge, Refusal } from './bridge';
import { GAMEPLAY_SCHEMAS, PACKS_SETTING } from './command-schemas';
import { HostGateway } from './host.gateway';
import { buildScoreRows, tallyWins, type ScorePlayer } from './scoreboard';
import { syntheticTestGame } from '../gameplay/synthetic-test-game';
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
  /** Content games: the game's enabled card packs (public names + sizes only). */
  packOptions?: PackOption[];
  allowEdits?: boolean;
  justChanged: string | null;
  /** Settings the owner changed on purpose (adaptive defaults leave them alone). */
  touched?: string[];
  /** Wavelength: the two teams made on the setup phone (names typed by the owner; members kept in line with the lobby). */
  teams?: { name: string; members: string[] }[];
}

interface PackOption {
  id: string;
  /** 'photos' = What Do You Meme photo pack (no language). */
  kind: 'cards' | 'photos';
  name: string;
  language: string | null;
  style: string;
  cards: number;
}

/** Laptop-only notice after a failed crash recovery (plain words; no error text, ids or content). */
export interface RecoveryNotice {
  code: 'gameDiscarded' | 'gameNotRestored';
  message: string;
}
export const RECOVERY_NOTICES: Record<RecoveryNotice['code'], RecoveryNotice> = {
  gameDiscarded: {
    code: 'gameDiscarded',
    message: 'The game that was running could not be restored after the restart, so it was closed. Tonight is still open and earlier results are kept — pick a new game on any phone.',
  },
  gameNotRestored: {
    code: 'gameNotRestored',
    message: 'The game that was running could not be restored after the restart. Restart the game server; if this happens again, use End night.',
  },
};

const isRejection = (code: string): code is RejectionCode => (REJECTION_CODES as readonly string[]).includes(code);
const refusal = (code: string, message?: string): Refusal => (isRejection(code) ? { code, ...(message ? { message } : {}) } : { code: 'notAllowed', message: code });

@Injectable()
export class GameplayBridge implements PlayBridge, HostBridge, OnApplicationBootstrap {
  private readonly logger = new Logger('GameplayBridge');
  private setup: SetupState | null = null;
  private nightAllowEdits = false;
  /** Shared game menu open (owner 2026-12-08: the first "Pick a game" switches projector + phones). */
  private menuOpen = false;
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
    @InjectModel(PACK_MODEL) private readonly packModel: Model<{ _id: unknown; game: string; kind: string; language: string | null; style: string; name: string; enabled: boolean }>,
    @InjectModel(CARD_MODEL) private readonly cardModel: Model<{ pack: unknown; enabled: boolean }>,
    @Inject(GAME_MODULES) modules: GameModule<unknown>[],
    private readonly photos: PhotoUrlSigner,
    private readonly tempPhotos: TempPhotoStore,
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
      // technical detail stays in the server log (no messages: they may contain identifiers or content)
      const issues = error instanceof GameplayError && error.issues.length ? `; issues: ${error.issues.join(', ')}` : '';
      this.logger.warn(`Saved game not restored (${error instanceof GameplayError ? error.code : (error as Error).name}${issues})`);
      await this.recoveryFailed();
    }
  }

  /**
   * P2-5 (2026-12-13): restoring the saved game failed. The server keeps running and the night stays
   * open; the unrecoverable save is removed so the menu can start a new game, and the laptop host (only)
   * gets a short notice with the next step. Never part of any phone or projector `view`.
   */
  private recovery: RecoveryNotice | null = null;

  private async recoveryFailed(): Promise<void> {
    const cleared = await this.runner.discardUnrecoverableSave().catch(() => false);
    if (!cleared) this.logger.warn('The unrecoverable saved game could not be removed (End night clears it)');
    this.recovery = cleared ? RECOVERY_NOTICES.gameDiscarded : RECOVERY_NOTICES.gameNotRestored;
    await this.host.broadcastHostView().catch(() => undefined);
    this.changed();
  }

  /** Laptop host only (hostView). */
  get recoveryNotice(): RecoveryNotice | null {
    return this.recovery;
  }

  dismissRecoveryNotice(): void {
    if (!this.recovery) return;
    this.recovery = null;
    void this.host.broadcastHostView().catch(() => undefined);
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
        case 'gameAction': {
          // "server:" actions come only from the server itself (e.g. a processed Meme upload) — never a phone
          const type = (cmd.action as { type?: unknown } | null)?.type;
          if (typeof type === 'string' && type.startsWith('server:')) return { code: 'notAllowed' };
          return this.engine(player, { type: 'gameAction', action: cmd.action, ...phase });
        }
        case 'backToMenu':
          await this.runner.backToMenu(player);
          return null;
        case 'pauseGame':
          return this.engine(player, { type: 'pause' });
        case 'manageSkip':
        case 'manageEnd':
        case 'manageTimer':
        case 'manageAddTime': {
          // Owner 2026-12-14: game management from the DESIGNATED ADMIN phone. Verified here from the
          // database (Player.isAdmin + a member of tonight's night) — never from anything the phone sends.
          if (!(await this.isAdminMember(playerId))) return { code: 'notAllowed' };
          const host = { kind: 'host' as const };
          if (event === 'manageSkip') return this.engine(host, { type: 'skipRound', phaseId: cmd.phaseId as string });
          if (event === 'manageEnd') return this.engine(host, { type: 'endGame', mode: cmd.mode as 'leaderWins' | 'cancel', phaseId: cmd.phaseId as string });
          if (event === 'manageTimer') return this.engine(host, { type: 'setTimer', key: cmd.key as string, value: cmd.value as number | 'noLimit' });
          return this.engine(host, { type: 'manageAddTime', requestId: `p:${cmd.requestId as string}`, phaseId: cmd.phaseId as string });
        }
        default:
          return await this.lobby(playerId, event, cmd);
      }
    } catch (error) {
      if (error instanceof GameplayError) return refusal(error.code, error.code);
      throw error;
    }
  }

  /** The designated admin player (database flag), a member of tonight's open night AND a player in the running game. */
  private async isAdminMember(playerId: string): Promise<boolean> {
    const live = this.runner.live;
    if (!live || !activePlayers(live).includes(playerId)) return false;
    const night = await this.night.unfinishedNight();
    if (!night || !night.players.some((p) => String(p) === playerId)) return false;
    return !!(await this.players.exists({ _id: playerId, isAdmin: true }));
  }

  private async engine(actor: { kind: 'player'; playerId: string } | { kind: 'host' }, command: EngineCommand): Promise<Refusal> {
    const result = await this.runner.handle(actor, command);
    return result.ok ? null : { code: result.code };
  }

  private async lobby(playerId: string, event: string, cmd: Record<string, unknown>): Promise<Refusal> {
    const live = this.runner.live;
    switch (event) {
      case 'openMenu':
        if (live && !live.finished) return { code: 'wrongPhase' };
        this.menuOpen = true;
        break;
      case 'pickGame': {
        if (live) return { code: 'wrongPhase' };
        if (this.setup) return { code: 'alreadyTaken' };
        const module = this.modules.get(cmd.game as string);
        if (!module) return { code: 'notAllowed', message: 'gameNotAvailable' }; // its game milestone isn't built yet
        this.setup = { game: module.key as GameKey, owner: playerId, settings: defaultSettings(module.settingsSpec), justChanged: null };
        // content games: the game's enabled card packs (public: name, language, size); default = the English packs
        const packOptions = await this.packOptions(module.key as GameKey);
        if (packOptions.length) {
          this.setup.packOptions = packOptions;
          // default: the English caption/card packs (+ every enabled photo pack — photo packs have no language)
          const cards = packOptions.filter((p) => p.kind === 'cards');
          const english = cards.filter((p) => p.language === 'en');
          this.setup.packs = [...(english.length ? english : cards), ...packOptions.filter((p) => p.kind === 'photos')].map((p) => ({ pack: p.id }));
        }
        this.menuOpen = true; // Back from setup returns to the shared menu
        break;
      }
      case 'changeSetting': {
        if (!this.setup) return { code: 'wrongPhase' };
        if (this.setup.owner !== playerId) return { code: 'notYourTurn' };
        const module = this.modules.get(this.setup.game)!;
        const key = cmd.key as string;
        if (key === 'teamName' || key === 'teamMove' || key === 'teamSwap' || key === 'teamShuffle') {
          // Wavelength team setup (decisions.md §10, changed 2026-12-05; WL-TEAMS-01 2026-12-16): names typed by the
          // setup controller, drag (or the accessible move/swap buttons) only while the teams stay balanced (±1), Shuffle
          if (this.setup.game !== 'wavelength') return { code: 'notAllowed' };
          const teams = (this.setup.teams ?? [{ name: '', members: [] }, { name: '', members: [] }]).map((x) => ({ name: x.name, members: [...x.members] }));
          const v = cmd.value as { index?: unknown; name?: unknown; player?: unknown; a?: unknown; b?: unknown } | undefined;
          if (key === 'teamName') {
            if (!v || (v.index !== 0 && v.index !== 1) || typeof v.name !== 'string' || v.name.length > 24) return { code: 'invalidPayload' };
            teams[v.index as 0 | 1]!.name = v.name.replace(/\p{Extended_Pictographic}/gu, '');
          } else if (key === 'teamMove' || key === 'teamSwap') {
            const change =
              key === 'teamMove'
                ? typeof v?.player === 'string' ? ({ kind: 'move', player: v.player } as const) : null
                : typeof v?.a === 'string' && typeof v?.b === 'string' ? ({ kind: 'swap', a: v.a, b: v.b } as const) : null;
            if (!change) return { code: 'invalidPayload' };
            const r = teamChange(teams, change);
            if ('error' in r) return r.error === 'teamsUnbalanced' ? { code: 'notAllowed', message: 'teamsUnbalanced' } : { code: 'invalidPayload' };
            teams[0]!.members = r.teams[0]!.members;
            teams[1]!.members = r.teams[1]!.members;
          } else {
            const all = teams.flatMap((x) => x.members);
            const fresh = randomTeams(all, [teams[0]!.name, teams[1]!.name], cryptoRng);
            teams[0]!.members = fresh[0]!.members;
            teams[1]!.members = fresh[1]!.members;
          }
          this.setup.teams = teams;
        } else if (key === 'packs') {
          const packs = PACKS_SETTING.safeParse(cmd.value);
          if (!packs.success) return { code: 'invalidPayload' };
          this.setup.packs = packs.data;
        } else if (key === 'allowEdits') {
          if (typeof cmd.value !== 'boolean') return { code: 'invalidPayload' };
          this.setup.allowEdits = cmd.value;
        } else {
          const check = checkSetting(module.settingsSpec, key, cmd.value);
          if (!check.ok) return { code: 'invalidPayload' };
          if (check.value === true && testOnlySettingsOn(module.settingsSpec, { [key]: true }).length) {
            const night = await this.night.unfinishedNight();
            if (!night?.isTest) return { code: 'notAllowed', message: 'testNightOnly' }; // e.g. Sounds Fishy practice: Test Nights only
          }
          this.setup.settings = { ...this.setup.settings, [key]: check.value };
        }
        this.setup.justChanged = key;
        this.setup.touched = [...new Set([...(this.setup.touched ?? []), key])];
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
        const adminPlayers = (await this.players.find({ isAdmin: true }, { _id: 1 }).lean()).map((p) => String(p._id));
        await this.runner.start({
          adminPlayers,
          night: String(night._id),
          game: s.game,
          settings: s.settings,
          engine: { allowEdits: s.allowEdits ?? this.nightAllowEdits },
          ...(s.packs ? { packs: s.packs } : {}),
          startNow: event === 'startNow',
          touched: s.touched ?? [],
          ...(s.teams ? { teams: s.teams } : {}),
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

  isInGame(playerId: string): boolean {
    const live = this.runner.live;
    return !!live && !live.finished && this.runner.isPlaying(playerId);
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
      case 'setTimer':
        return this.engine(host, { type: 'setTimer', key: body.key as string, value: body.value as number | 'noLimit' });
      case 'hostAddTime':
        return this.engine(host, { type: 'manageAddTime', requestId: `host:${body.requestId as string}`, phaseId: body.phaseId as string });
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

  /**
   * Laptop-only live game facts for the ⚙️ drawer (Game + Players tabs): scores per score key with its
   * members, the target (when the game has one), the leaders, pause / finished state. Never secrets.
   */
  hostGameInfo(): { gameKey: string; test: boolean; paused: string | null; disconnected: boolean; finished: boolean; target: number | null; scores: { scoreKey: string; members: string[]; score: number }[]; leaders: string[]; phaseId: string; manage: ManageView | null } | null {
    const live = this.runner.live;
    if (!live) return null;
    const module = this.modules.get(live.gameKey);
    if (!module) return null;
    const scores = Object.entries(live.scores).map(([scoreKey, score]) => ({ scoreKey, members: module.membersOf(live.state, scoreKey), score }));
    const best = scores.length ? Math.max(...scores.map((r) => r.score)) : 0;
    const target = typeof live.settings.target === 'number' ? live.settings.target : null;
    return {
      gameKey: live.gameKey,
      test: module === syntheticTestGame,
      paused: live.paused?.reason ?? null,
      disconnected: live.disconnects.length > 0,
      finished: !!live.finished,
      target,
      scores,
      leaders: best > 0 ? scores.filter((r) => r.score === best).flatMap((r) => r.members) : [],
      phaseId: live.phaseId,
      // live timer editing on the laptop ⚙️ (2026-12-14): same data as the admin phone
      manage: live.finished ? null : manageView(module, live, Date.now()),
    };
  }

/**
   * End-of-night summary (ux-ui.md "End of night"), built BEFORE the night is closed (a test night is
   * deleted at the end): the games in order with sticker + winners (team name for team wins), the
   * champion(s) (most wins; ties crowned together), and each member's personal summary (stickers won
   * tonight, champion or not — no rank). Public data only (names, avatars, stickers).
   */
  async nightEndSummary(nightId: string): Promise<{ projector: unknown; personal: Map<string, unknown> } | null> {
    const night = await this.night.unfinishedNight();
    if (!night || String(night._id) !== nightId) return null;
    const summary = await this.history.nightSummary(nightId);
    if (!summary) return null;
    const games = await this.history.gameInfo();
    const stickerOf = new Map(games.map((g) => [g.key, this.photoUrl(g.sticker)]));
    const settings = await this.players.db.collection('settings').findOne({}, { projection: { championSticker: 1 } });
    const championStickerUrl = this.photoUrl(settings?.championSticker ?? null);
    const ids = [...new Set([...night.players.map(String), ...summary.games.flatMap((g) => g.winners.map((w) => w.playerId))])];
    const docs = new Map((await this.players.find({ _id: { $in: ids } }, { names: 1, color: 1, photo: 1 }).lean()).map((d) => [String(d._id), d]));
    const person = (id: string, fallback: string) => {
      const d = docs.get(id);
      return d ? { id, name: d.names.en, color: d.color, photoUrl: this.photoUrl(d.photo) } : { id, name: fallback, color: '#B9C2D9', photoUrl: null };
    };
    const projector = {
      date: night.date,
      isTest: night.isTest,
      games: summary.games.map((g, i) => ({ n: i + 1, gameKey: g.gameKey, gameName: g.gameName, stickerUrl: stickerOf.get(g.gameKey) ?? null, cancelled: g.cancelled, teamName: g.teamName, winners: g.winners.map((w) => person(w.playerId, w.name)) })),
      champions: summary.champions.map((c) => person(c.playerId, c.name)),
      championWins: summary.championWins,
      championStickerUrl,
    };
    const championIds = new Set(summary.champions.map((c) => c.playerId));
    const personal = new Map<string, unknown>();
    for (const id of night.players.map(String)) {
      const won = new Map<string, number>();
      for (const g of summary.games) if (!g.cancelled && g.winners.some((w) => w.playerId === id)) won.set(g.gameKey, (won.get(g.gameKey) ?? 0) + 1);
      personal.set(id, {
        me: person(id, 'Player'),
        stickers: [...won].map(([gameKey, count]) => ({ gameKey, gameName: summary.games.find((g) => g.gameKey === gameKey)?.gameName ?? gameKey, stickerUrl: stickerOf.get(gameKey as never) ?? null, count })),
        wins: [...won.values()].reduce((a, b) => a + b, 0),
        champion: championIds.has(id),
        championStickerUrl: championIds.has(id) ? championStickerUrl : null,
      });
    }
    return { projector, personal };
  }

  /** The night-wide "allow edits after submit" default (⚙️ Night tab). */
  get allowEditsDefault(): boolean {
    return this.nightAllowEdits;
  }

  nightEnded(): void {
    this.setup = null;
    this.scoreboard = null;
    this.menuOpen = false;
    this.nightAllowEdits = false;
    this.recovery = null;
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

  private photoUrl(photo: unknown): string | null {
    return photo ? this.photos.url(String(photo)) : null;
  }

  /**
   * Game modules reference photos as `{ photoRef: 'p:<Photo id>' | 't:<temporary upload id>' }`; only here,
   * for the device the view is built for, do they become short-lived signed links (`photoUrl`). A
   * temporary upload that is no longer in memory resolves to null. Modules decide WHO gets a photoRef.
   */
  private resolvePhotos<T>(value: T, depth = 0): T {
    if (depth > 8 || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v) => this.resolvePhotos(v, depth + 1)) as T;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === 'photoRef') {
        const ref = typeof v === 'string' ? v : '';
        out.photoUrl = ref.startsWith('p:') ? this.photoUrl(ref.slice(2)) : ref.startsWith('t:') && this.tempPhotos.has(ref.slice(2)) ? this.photos.tempUrl(ref.slice(2)) : null;
      } else out[k] = this.resolvePhotos(v, depth + 1);
    }
    return out as T;
  }

  /**
   * Drops every temporary upload the game no longer uses. Owner 2026-12-10: confirmed uploads stay through the
   * winner screen and its recap; everything goes when the game is left (Back to menu / End night) or cancelled.
   */
  private collectTempPhotos(): void {
    const live = this.runner.live;
    const module = live ? this.modules.get(live.gameKey) : undefined;
    this.tempPhotos.retainOnly(live && !live.finished?.cancelled && module?.tempPhotos ? module.tempPhotos(live.state) : []);
  }

  /**
   * What Do You Meme judge upload (HTTP — the socket only announces it): the bytes are already validated
   * and processed (metadata-free WebP). Kept in memory and handed to the game as an opaque reference;
   * if the game refuses it (not the judge, wrong phase…) it is dropped at once.
   */
  /** Cheap pre-check before any image work: only the judge, only while uploading (or re-uploading a lost photo). */
  memeUploadAllowed(playerId: string): Refusal {
    const live = this.runner.live;
    if (!live || live.finished || live.gameKey !== 'meme') return { code: 'wrongPhase' };
    const st = live.state as { judge?: string; stage?: string; photoLost?: boolean };
    if (st.judge !== playerId) return { code: 'notYourTurn' };
    if (!(st.stage === 'uploading' || (st.photoLost && (st.stage === 'playing' || st.stage === 'reading')))) return { code: 'wrongPhase' };
    return null;
  }

  async memeUpload(playerId: string, data: Buffer): Promise<Refusal> {
    const live = this.runner.live;
    if (!live || live.finished || live.gameKey !== 'meme') return { code: 'wrongPhase' };
    let temp: string;
    try {
      temp = this.tempPhotos.put(data);
    } catch {
      return { code: 'notAllowed', message: 'photoMemoryFull' }; // never evict a photo the game still needs
    }
    const refusal = await this.engine({ kind: 'player', playerId }, { type: 'gameAction', action: { type: 'server:uploaded', temp } });
    if (refusal) this.tempPhotos.delete(temp);
    this.collectTempPhotos();
    return refusal;
  }

  private async publish(): Promise<void> {
    this.collectTempPhotos();
    const night = await this.night.unfinishedNight();
    const seq = ++this.seq;
    if (!night || night.ending) {
      // No night yet: not-yet-joined phones learn that the laptop hasn't started tonight.
      await this.play.sendJoinView(() => ({ audience: 'player', seq, screen: 'connecting', players: [], timer: { kind: 'none' }, overlay: { kind: 'none' }, game: { join: { nightOpen: false } } }));
      return;
    }
    const members = NightService.activePlayers(night);
    const order = night.players.map(String);
    const memberSet = new Set(members);
    // Active roster + everyone who belongs to tonight (members, leavers, hidden players who joined).
    const docs = await this.players.find({ $or: [{ active: true }, { _id: { $in: night.players } }] }, { names: 1, color: 1, isAdmin: 1, photo: 1, active: 1, pronoun: 1 }).lean();
    const byId = new Map(docs.map((d) => [String(d._id), d]));
    const online = this.presenceService.online();
    const publicPlayers: PublicPlayer[] = members
      .filter((id) => byId.has(id))
      .map((id) => ({ id, name: byId.get(id)!.names.en, color: byId.get(id)!.color, photoUrl: this.photoUrl(byId.get(id)!.photo), joinNumber: order.indexOf(id) + 1, connected: online.has(id) }));
    const admins = docs.filter((d) => d.isAdmin && memberSet.has(String(d._id))).map((d) => String(d._id));

    // Join list (not-yet-joined / return-only phones): public avatars + whether that player is already on a phone.
    const departed = new Set((night.departed ?? []).map(String));
    const joinList = docs
      .filter((d) => d.active || order.includes(String(d._id)))
      .map((d) => {
        const id = String(d._id);
        return { id, name: d.names.en, color: d.color, photoUrl: this.photoUrl(d.photo), onAnotherPhone: online.has(id), inTonight: memberSet.has(id), leftTonight: departed.has(id) };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    const live = this.runner.live;
    await this.play.sendJoinView((returnOnly) => ({
      audience: 'player',
      seq,
      screen: 'connecting',
      players: [],
      timer: { kind: 'none' },
      overlay: { kind: 'none' },
      game: { join: { nightOpen: true, isTest: night.isTest, players: joinList, gameRunning: !!live && !live.finished }, returnOnly: returnOnly ? (joinList.find((p) => p.id === returnOnly) ?? null) : null },
    }));

    const views = this.runner.views(publicPlayers, admins);
    if (views && live) {
      // a game is running again (only a NEW game can follow a failed recovery): the recovery notice is done
      if (this.recovery) this.dismissRecoveryNotice();
      // Public details of the player shown in the disconnect overlay (name, colour, avatar, pronoun).
      const overlay = views.projector.overlay;
      const missing = overlay.kind === 'disconnected' ? byId.get(overlay.playerId) : undefined;
      const overlayPlayer = missing && overlay.kind === 'disconnected' ? { id: overlay.playerId, name: missing.names.en, color: missing.color, photoUrl: this.photoUrl(missing.photo), pronoun: (missing as { pronoun?: string }).pronoun ?? null } : null;
      const extra = { gameKey: live.gameKey, test: this.modules.get(live.gameKey) === syntheticTestGame, overlayPlayer, stickerUrl: await this.stickerOf(live.gameKey), introCredit: await this.introCredit(live) };
      // the projector view only ever goes to authenticated laptop sockets: live scores for the ⚙️ drawer ride along
      this.host.sendProjectorView({ ...views.projector, seq, game: { ...this.resolvePhotos(views.projector.game as object), ...extra, hostGame: this.hostGameInfo() } });
      for (const [playerId, view] of Object.entries(views.players)) await this.play.sendPlayerView(playerId, { ...view, seq, game: { ...this.resolvePhotos(view.game as object), ...extra } });
      return;
    }

    // Menu / setup (no game running): public lobby state only — never secrets.
    const status = lobbyStatus(members, online);
    // adaptive defaults (owner 2026-12-13) from the players who would take part now; untouched settings only
    const setupModule = this.setup ? this.modules.get(this.setup.game) : undefined;
    const participants = status.present.length;
    if (this.setup && setupModule?.adaptiveDefaults) {
      for (const [k, v] of Object.entries(setupModule.adaptiveDefaults(participants))) if (!(this.setup.touched ?? []).includes(k) && k in setupModule.settingsSpec) this.setup.settings = { ...this.setup.settings, [k]: v };
    }
    // Teams follow tonight's ACTIVE members, not who is connected this second (SYS-02, 2026-12-13): a
    // phone that drops out briefly (screen lock, tab reopened, Wi-Fi blip) keeps its team when it comes
    // back; only players who left / were removed drop out. Start reconciles with the actual players again.
    if (this.setup?.game === 'wavelength') this.setup.teams = reconcileTeams(this.setup.teams, members, cryptoRng);
    const teamIssue = this.setup?.game === 'wavelength' ? teamsIssue(this.setup.teams, status.present) : null;
    const setup = this.setup
      ? {
          participants,
          teams: this.setup.teams ?? null,
          teamIssue,
          minPlayers: setupModule?.minPlayers ?? 1,
          tooFew: participants < (setupModule?.minPlayers ?? 1),
          canStartTeams: !teamIssue,
          autoKeys: Object.keys(setupModule?.adaptiveDefaults?.(participants) ?? {}).filter((k) => !(this.setup!.touched ?? []).includes(k)),
          game: this.setup.game,
          owner: this.setup.owner,
          ownerConnected: online.has(this.setup.owner),
          settings: this.setup.settings,
          packs: this.setup.packs ?? null,
          packOptions: this.setup.packOptions ?? [],
          allowEdits: this.setup.allowEdits ?? this.nightAllowEdits,
          justChanged: this.setup.justChanged,
          isTest: !!night.isTest, // practice-only options are offered in Test Nights only (server-enforced)
        }
      : null;
    const scoreboard = this.scoreboard ? await this.scoreboardView(night, publicPlayers, byId) : null;
    // ✓ played tonight + the latest winners of each game (public: names and avatars only).
    const played: Record<string, { cancelled: boolean; winners: { id: string; name: string; color: string; photoUrl: string | null }[] }> = {};
    for (const g of night.gamesPlayed ?? []) {
      played[g.gameKey] = {
        cancelled: !!g.cancelled,
        winners: (g.winners ?? []).map(String).filter((id) => byId.has(id)).map((id) => ({ id, name: byId.get(id)!.names.en, color: byId.get(id)!.color, photoUrl: this.photoUrl(byId.get(id)!.photo) })),
      };
    }
    const base = { seq, screen: setup ? 'setup' : 'menu', players: publicPlayers, timer: { kind: 'none' }, overlay: { kind: 'none' } } as const;
    // Roster players (active profiles) who haven't joined tonight yet: shown as "Waiting…" slots (count only).
    const notJoinedYet = docs.filter((d) => d.active && !order.includes(String(d._id))).length;
    const lobby = { ready: status.ready, missing: status.missing, notJoinedYet, isTest: night.isTest, games: [...this.modules.keys()], // in memory, but also derived so a server restart returns to the menu (design.md: "a restart returns to the menu")
      menuOpen: this.menuOpen || (night.gamesPlayed ?? []).length > 0, played, gamesTonight: (night.gamesPlayed ?? []).length, testGames: [...this.modules].filter(([, m]) => m === syntheticTestGame).map(([k]) => k) };
    this.host.sendProjectorView({ audience: 'projector', ...base, game: { lobby, setup, scoreboard } } satisfies ViewMessage);
    for (const p of publicPlayers) {
      const isOwner = setup?.owner === p.id;
      await this.play.sendPlayerView(p.id, {
        audience: 'player',
        ...base,
        // the player's OWN three names (⚙️ Rename prefill) — only in their own view
        you: { playerId: p.id, isAdmin: admins.includes(p.id), names: { en: byId.get(p.id)!.names.en, ar: byId.get(p.id)!.names.ar ?? null, hy: byId.get(p.id)!.names.hy ?? null } },
        game: { lobby, setup, scoreboard, isSetupOwner: isOwner, canTakeOverSetup: !!setup && !isOwner && !setup.ownerConnected, canStart: isOwner, canStartNow: isOwner && !status.ready },
      } satisfies ViewMessage);
    }
  }

  private credits: { playthrough: string; text: string | null } | null = null;
  /**
   * CAH intro credit (decisions.md content data decisions + owner brief 2026-12-09): shown when a selected
   * CAH pack carries a licensed-source credit + licence (the Classic pack) — "Cards from Cards Against
   * Humanity LLC, CC BY-NC-SA 2.0". Other pack credits stay admin-only. Cached per playthrough.
   */
  private async introCredit(live: { gameKey: string; meta?: { playthrough: string; packs?: { pack: string }[] } }): Promise<string | null> {
    if (live.gameKey !== 'cah' || !live.meta?.packs?.length) return null;
    if (this.credits?.playthrough === live.meta.playthrough) return this.credits.text;
    const packs = await this.packModel.find({ _id: { $in: live.meta.packs.map((p) => p.pack) }, game: 'cah' }, { credit: 1, license: 1 }).lean<{ credit?: string | null; license?: string | null }[]>();
    const p = packs.find((x) => x.credit && x.license);
    const text = p ? `Cards from ${p.credit}, ${p.license}` : null;
    this.credits = { playthrough: live.meta.playthrough, text };
    return text;
  }

  private stickers: { at: number; map: Map<string, string | null> } | null = null;
  /** The game's sticker (signed link) for winner screens; refreshed at most once a minute. */
  private async stickerOf(game: string): Promise<string | null> {
    if (!this.stickers || Date.now() - this.stickers.at > 60_000) this.stickers = { at: Date.now(), map: new Map((await this.history.gameInfo()).map((g) => [g.key, g.sticker])) };
    return this.photoUrl(this.stickers.map.get(game) ?? null);
  }

  /** Enabled card packs of a game with their enabled-card counts (public setup information — no card content). */
  private async packOptions(game: GameKey): Promise<PackOption[]> {
    // What Do You Meme also offers its photo packs (separate list on the setup phone); disabled or empty packs never show
    const packs = await this.packModel.find({ game, kind: game === 'meme' ? { $in: ['cards', 'photos'] } : 'cards', enabled: true }, { name: 1, language: 1, style: 1, kind: 1 }).sort({ language: 1, name: 1 }).lean();
    if (!packs.length) return [];
    const counts = new Map((await this.cardModel.aggregate<{ _id: unknown; n: number }>([{ $match: { pack: { $in: packs.map((p) => p._id) }, enabled: true } }, { $group: { _id: '$pack', n: { $sum: 1 } } }])).map((r) => [String(r._id), r.n]));
    const order = { en: 0, ar: 1, hy: 2 } as Record<string, number>;
    return packs
      .map((p) => ({ id: String(p._id), kind: (p.kind === 'photos' ? 'photos' : 'cards') as PackOption['kind'], name: p.name, language: p.language, style: p.style, cards: counts.get(String(p._id)) ?? 0 }))
      .filter((p) => p.cards > 0)
      .sort((a, b) => (order[a.language ?? ''] ?? 9) - (order[b.language ?? ''] ?? 9));
  }

  /** Lobby scoreboard (ux-ui.md): Tonight = this night's results (test or real); All-time = ended REAL nights only. */
  private async scoreboardView(night: { gamesPlayed?: { gameKey: string; winners: unknown[]; cancelled?: boolean | null }[] }, members: PublicPlayer[], byId: Map<string, { names: { en: string }; color: string; photo?: unknown; active?: boolean }>) {
    const games = await this.history.gameInfo();
    const gameInfo = Object.fromEntries(games.map((g) => [g.key, { name: g.name, stickerUrl: this.photoUrl(g.sticker) }]));
    const asPlayer = (id: string): ScorePlayer => {
      const m = members.find((p) => p.id === id);
      if (m) return { playerId: id, name: m.name, color: m.color, photoUrl: m.photoUrl };
      const d = byId.get(id);
      return d ? { playerId: id, name: d.names.en, color: d.color, photoUrl: this.photoUrl(d.photo) } : { playerId: id, name: 'Deleted player', color: '#B9C2D9', photoUrl: null, deleted: true };
    };
    if (this.scoreboard === 'allTime') {
      const all = await this.history.allTimeWins();
      const wins = new Map(all.map((r) => [r.playerId, r.byGame]));
      // Everyone on the roster or here tonight, plus anyone who has won before.
      const ids = new Set([...[...byId].filter(([, d]) => d.active !== false).map(([id]) => id), ...members.map((m) => m.id), ...all.map((r) => r.playerId)]);
      const named = new Map(all.map((r) => [r.playerId, r]));
      const players = [...ids].map((id) => {
        const p = asPlayer(id);
        return p.deleted && named.get(id) ? { ...p, name: named.get(id)!.name } : p;
      });
      return { tab: 'allTime' as const, nights: await this.history.realNightCount(), games: gameInfo, ...buildScoreRows(players, wins) };
    }
    const results = night.gamesPlayed ?? [];
    const wins = tallyWins(results);
    const ids = new Set([...members.map((m) => m.id), ...wins.keys()]);
    return { tab: 'tonight' as const, gamesTonight: results.length, games: gameInfo, ...buildScoreRows([...ids].map(asPlayer), wins) };
  }
}
