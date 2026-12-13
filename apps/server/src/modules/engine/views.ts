import type { OverlayView, PublicPlayer, ViewMessage } from '@board-batikh/shared';
import type { GameModule } from './contract';
import { activePlayers, type LiveGame } from './engine';
import { timerToView } from './timer';

/**
 * Per-device views (design.md Topic 7). Each device gets ONLY its own view:
 *  - projector: public info only (who submitted ✓ / editing — never what, never drafts)
 *  - player: public info + own submission/draft + own score (no rank) + own private game view
 *  - admin player: same as a player + admin extras
 * The game module decides its own public/private parts; the engine adds the shared parts.
 */

export interface ProjectorEngineView {
  phaseId: string;
  /** Players who have submitted (join order — never arrival order). */
  submitted: string[];
  editing: string[];
  finished: LiveGame['finished'];
}

/** Game management on the designated admin phone (and the same data for the laptop drawer). Never secrets. */
export interface ManageView {
  canSkip: boolean;
  canEnd: boolean;
  /** Add time to the current timed phase now. */
  canAddTime: boolean;
  addTimeSeconds: number;
  /** 'seconds' settings of this game — a change applies from the next timed phase. */
  timers: { key: string; label: string; value: number | 'noLimit'; min: number; max: number; step: number; allowNoLimit: boolean }[];
}

export function manageView<S>(module: GameModule<S>, live: LiveGame<S>, now: number): ManageView {
  const open = !live.finished;
  const timed = live.timer.kind === 'running' || live.timer.kind === 'paused';
  const left = live.timer.kind === 'running' ? live.timer.endsAt - now : live.timer.kind === 'paused' ? live.timer.remainingMs : 0;
  const timers = Object.entries(module.settingsSpec).flatMap(([key, s]) =>
    s.kind === 'seconds' && module.timerFields?.[key]
      ? [{ key, label: s.label ?? key, value: (live.settings[key] ?? s.default) as number | 'noLimit', min: s.min, max: s.max, step: s.step ?? 5, allowNoLimit: s.allowNoLimit }]
      : [],
  );
  return { canSkip: open, canEnd: open, canAddTime: open && !live.countdown && timed && left > 0, addTimeSeconds: Math.round(live.engine.addTimeMs / 1000), timers };
}

export interface PlayerEngineView {
  phaseId: string;
  inGame: boolean;
  /** "Submitted ✓ + what they submitted" until the reveal. */
  submitted: boolean;
  /** Who has submitted (join order) — the same public ✓ the projector shows (CAH judge's phone). */
  submittedIds: string[];
  yourSubmission?: unknown;
  /** Restores the typing box after a refresh. */
  yourDraft?: unknown;
  editing: boolean;
  canEdit: boolean;
  canNext: boolean;
  canResume: boolean;
  /** Owner 2026-12-14: any player in the game may pause. */
  canPause: boolean;
  /** Designated admin player only (server-verified): game-management controls for the phone ⚙️. */
  manage?: ManageView;
  canChooseDisconnect: boolean;
  finished: LiveGame['finished'];
}

export interface GameViews {
  projector: ViewMessage<{ engine: ProjectorEngineView; game: unknown }>;
  players: Record<string, ViewMessage<{ engine: PlayerEngineView; game: unknown; admin?: unknown }>>;
}

function overlayOf(live: LiveGame, now: number): OverlayView {
  if (live.finished) return { kind: 'none' };
  const popup = live.disconnects[0];
  if (popup) return { kind: 'disconnected', playerId: popup.playerId, roleHolder: popup.roleHolder };
  if (live.paused) {
    return { kind: 'paused', reason: live.paused.reason === 'disconnect' ? 'host' : live.paused.reason };
  }
  if (live.countdown) return { kind: 'countdown', endsAt: live.countdown.endsAt, serverNow: now };
  return { kind: 'none' };
}

export function buildViews<S>(
  module: GameModule<S>,
  live: LiveGame<S>,
  input: { now: number; players: PublicPlayer[]; adminPlayerIds?: readonly string[]; seq?: number },
): GameViews {
  const { now } = input;
  const info = module.phase(live.state);
  const canAddTime =
    !live.finished && info.addTimeAllowed && !live.addTimeUsed && (live.timer.kind === 'running' || live.timer.kind === 'paused');
  const timer = timerToView(live.timer, now, canAddTime);
  const overlay = overlayOf(live, now);
  const screen = live.finished ? 'winner' : 'game';
  const seq = input.seq ?? live.version;
  const submittedIds = live.joinOrder.filter((p) => p in live.submissions);
  const everyoneIn =
    info.submitters.length > 0 &&
    live.editing.length === 0 &&
    info.submitters.filter((p) => !live.excluded.includes(p) && !live.absent.includes(p)).every((p) => p in live.submissions);

  const projector: GameViews['projector'] = {
    audience: 'projector',
    seq,
    screen,
    players: input.players,
    timer,
    overlay,
    game: {
      engine: { phaseId: live.phaseId, submitted: submittedIds, editing: [...live.editing], finished: live.finished },
      game: module.projectorView(live.state, live.scores),
    },
  };

  const active = new Set(activePlayers(live));
  const players: GameViews['players'] = {};
  for (const player of input.players) {
    const id = player.id;
    const isIn = active.has(id);
    const scoreKey = Object.keys(live.scores).find((key) => module.membersOf(live.state, key).includes(id));
    const isAdmin = input.adminPlayerIds?.includes(id) ?? false;
    const submitted = id in live.submissions;
    const left = live.timer.kind === 'running' ? live.timer.endsAt - now : live.timer.kind === 'paused' ? live.timer.remainingMs : 1;
    const engine: PlayerEngineView = {
      phaseId: live.phaseId,
      inGame: isIn,
      submitted,
      submittedIds,
      editing: live.editing.includes(id),
      canEdit: live.engine.allowEdits && submitted && !everyoneIn && !live.countdown && left > 0,
      canNext: !live.paused && !live.countdown && (info.nextBy === 'anyone' ? isIn : info.nextBy === id),
      canResume: isIn && !!live.paused && live.disconnects.length === 0 && live.paused.reason !== 'contentExhausted',
      canChooseDisconnect: isIn && live.disconnects.length > 0 && !live.disconnects.some((d) => d.playerId === id),
      canPause: isIn && !live.paused && !live.finished,
      finished: live.finished,
    };
    if (isAdmin && !live.finished) engine.manage = manageView(module, live, now);
    if (submitted) engine.yourSubmission = live.submissions[id];
    if (id in live.drafts) engine.yourDraft = live.drafts[id];

    players[id] = {
      audience: 'player',
      seq,
      screen,
      players: input.players,
      you: { playerId: id, isAdmin, ...(scoreKey !== undefined ? { score: live.scores[scoreKey] } : {}) },
      timer,
      overlay,
      game: {
        engine,
        game: isIn ? module.playerView(live.state, id) : null,
        ...(isIn && isAdmin && module.adminExtras ? { admin: module.adminExtras(live.state, id) } : {}),
      },
    };
  }
  return { projector, players };
}
