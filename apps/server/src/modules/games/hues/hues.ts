import type { GameContext, GameModule, PhaseInfo } from '../../engine';
import { secondsToTimer, shuffle } from '../../engine';
import { huesRotationsFor, MIN_PLAYERS } from '../shared/adaptive';
import { checkpointDue, scoreboardSettings, scoreCheckAction, standings } from '../shared/score-check';
import { ALL_COORDS, distance, loadBoard, parseCoord } from './board';

/**
 * HUES AND CUES (decisions.md §12 + owner decisions 2026-12-13; HUES_PLAN.md).
 *
 * Cue givers in join order from the night's rotating starter; 3–6 players → two rotations, 7+ → one (configurable).
 * A turn: the giver privately gets 4 random colours → picks the secret target (30 s → their highlighted option, else a
 * random one of the 4) → says ONE word out loud → Clue given → everyone else places a marker ONE BY ONE in join order
 * after the giver (20 s each → their highlighted free square, else a random free square; one marker per square) →
 * optional second cue (up to two words) or Skip (→ reveal at once, no second placement) → second markers in the
 * REVERSE order → reveal. Scoring by grid distance d = max(|Δrow|, |Δcol|): d 0 → 3 · d 1 (the 3×3 frame) → 2 ·
 * d 2 (touching the frame, diagonals included) → 1; each marker separately; the giver +1 per marker inside the frame
 * (max 9). Edges: only existing squares (distance does that). Awards are given exactly once per turn.
 * End: one leader wins · EVERYONE tied → one more normal turn continuing the rotation (repeat while everyone stays
 * tied) · a subset tied → tiebreaker: a random non-tied giver picks + one cue, the tied players place ONE marker each
 * at the same time, hidden (same square allowed), revealed together; closest wins (inside the scoring square by ring;
 * inside beats outside; outside by exact straight-line distance — HC-LOGIC-01 2026-12-16), equal → shared win.
 * Score Check (giver) + periodic standings (default halfway) via games/shared/score-check.ts.
 * Privacy: the 4 options and the target exist only in the giver's view until the reveal; tiebreak picks stay hidden.
 */
export type HuesStage = 'intro' | 'picking' | 'cue1' | 'place1' | 'cue2' | 'place2' | 'reveal' | 'scoreboard' | 'tbPicking' | 'tbCue' | 'tbPlace' | 'tbReveal';

export interface Marker {
  player: string;
  coord: string;
  round: 1 | 2;
}

export interface HuesState {
  stage: HuesStage;
  players: string[];
  joinOrder: string[];
  starter: string;
  /** cue-giver order (join order from the starter) */
  order: string[];
  /** global turn index (order[turn % order.length] gives the cue); planned turns = order × rotations + extra */
  turn: number;
  rotations: number;
  /** extra turns added because EVERYONE was tied — whole rotations (order.length each) since 2026-12-13 */
  extraTurns: number;
  round: number;
  giver: string;
  options: string[];
  target: string | null;
  markers: Marker[];
  placeOrder: string[];
  placeIndex: number;
  /** server-side highlight per player (used when a timer runs out) */
  highlight: Record<string, string>;
  pickTimer: number | 'noLimit';
  placeTimer: number | 'noLimit';
  allowSkip: boolean;
  showExample: boolean;
  scoreEvery: string;
  scoreMs: number;
  scoreCheck: boolean;
  skips: number;
  completed: string[];
  roundPoints: Record<string, number> | null;
  /** per turn: points of each player (recaps) */
  log: { turn: number; giver: string; target: string; points: Record<string, number> }[];
  tied: string[];
  tb: { giver: string; options: string[]; target: string | null; picks: Record<string, string> } | null;
  winners: string[] | null;
  synthetic: boolean;
}

export const HUES_SETTINGS = {
  // decisions.md §12: colour pick 30 s · placement 20 s (both may be No limit) · skip second cue allowed.
  // Rotations: owner 2026-12-13 (3–6 players → 2, 7+ → 1; adaptive default, configurable).
  rotations: { kind: 'int', default: 1, min: 1, max: 3 },
  pickSeconds: { kind: 'seconds', default: 30, min: 10, max: 120, allowNoLimit: true, label: 'Colour pick', step: 5 },
  placeSeconds: { kind: 'seconds', default: 20, min: 5, max: 120, allowNoLimit: true, label: 'Placement (each)', step: 5 },
  allowSkip: { kind: 'bool', default: true },
  showExample: { kind: 'bool', default: true },
  ...scoreboardSettings('half', true),
} as const;

export const POINTS = [3, 2, 1] as const;

/** Points for one marker at grid distance d from the target. */
export function markerPoints(d: number): number {
  return POINTS[d] ?? 0;
}

/** Scores one turn: each guesser marker separately; the giver +1 per marker inside the 3×3 frame (max 9). */
export function scoreTurn(target: string, giver: string, markers: readonly Marker[]): Record<string, number> {
  const points: Record<string, number> = {};
  let inFrame = 0;
  for (const m of markers) {
    const d = distance(m.coord, target);
    points[m.player] = (points[m.player] ?? 0) + markerPoints(d);
    if (d <= 1) inFrame += 1;
  }
  points[giver] = (points[giver] ?? 0) + Math.min(9, inFrame);
  return points;
}

function giverOrder(joinOrder: readonly string[], players: readonly string[], starter: string): string[] {
  const inGame = joinOrder.filter((p) => players.includes(p));
  for (const p of players) if (!inGame.includes(p)) inGame.push(p);
  const i = Math.max(0, inGame.indexOf(starter));
  return [...inGame.slice(i), ...inGame.slice(0, i)];
}

const totalTurns = (s: HuesState) => s.order.length * s.rotations + s.extraTurns;
const giverAt = (s: HuesState, t: number) => s.order[t % s.order.length]!;

function nextTurn(s: HuesState, from: number): number | null {
  for (let t = from + 1; t < totalTurns(s); t += 1) if (s.players.includes(giverAt(s, t))) return t;
  return null;
}

function fourOptions(ctx: GameContext): string[] {
  return shuffle([...ALL_COORDS], ctx.rng).slice(0, 4);
}

function fresh(s: HuesState): HuesState {
  return { ...s, options: [], target: null, markers: [], placeOrder: [], placeIndex: 0, highlight: {}, roundPoints: null, scoreCheck: false };
}

function startTurn(s: HuesState, turn: number, ctx: GameContext): HuesState {
  const giver = giverAt(s, turn);
  return { ...fresh(s), stage: 'picking', turn, round: turn + 1, giver, options: fourOptions(ctx), tb: null };
}

/** Placement order: the players after the giver in join order (wrapping); the second round is the reverse. */
function placementOrder(s: HuesState): string[] {
  const seat = s.joinOrder.filter((p) => s.players.includes(p));
  const i = seat.indexOf(s.giver);
  return [...seat.slice(i + 1), ...seat.slice(0, Math.max(0, i))].filter((p) => p !== s.giver);
}

const occupied = (s: HuesState) => new Set(s.markers.map((m) => m.coord));

function randomFree(s: HuesState, ctx: GameContext): string {
  const taken = occupied(s);
  const free = ALL_COORDS.filter((c) => !taken.has(c));
  return free[Math.floor(ctx.rng.next() * free.length)] ?? ALL_COORDS[0]!;
}

/** Records one regular marker and moves to the next placer / next stage. */
function place(s: HuesState, player: string, coord: string, ctx: GameContext): HuesState {
  const round: 1 | 2 = s.stage === 'place2' ? 2 : 1;
  const markers = [...s.markers, { player, coord, round }];
  const nextIndex = s.placeIndex + 1;
  const { [player]: _drop, ...highlight } = s.highlight;
  void _drop;
  let next: HuesState = { ...s, markers, highlight, placeIndex: nextIndex };
  next = skipAbsentPlacers(next);
  if (next.placeIndex < next.placeOrder.length) return next;
  if (round === 1) return { ...next, stage: 'cue2', placeOrder: [], placeIndex: 0 };
  return reveal(next, ctx);
}

/** Players who left are skipped in the placement order. */
function skipAbsentPlacers(s: HuesState): HuesState {
  let i = s.placeIndex;
  while (i < s.placeOrder.length && !s.players.includes(s.placeOrder[i]!)) i += 1;
  return { ...s, placeIndex: i };
}

function reveal(s: HuesState, _ctx: GameContext): HuesState {
  return { ...s, stage: 'reveal', placeOrder: [], placeIndex: 0 };
}

/** Awards for the reveal (exactly once per turn, keyed by the turn). */
function awardOnce(s: HuesState): { state: HuesState; awards: Record<string, number> } {
  const id = `t${s.turn}`;
  if (s.completed.includes(id) || !s.target) return { state: s, awards: {} };
  const points = scoreTurn(s.target, s.giver, s.markers);
  const awards = Object.fromEntries(Object.entries(points).filter(([p, v]) => s.players.includes(p) && v));
  return { state: { ...s, roundPoints: points, completed: [...s.completed, id], log: [...s.log, { turn: s.turn, giver: s.giver, target: s.target, points }] }, awards };
}

function topScorers(players: readonly string[], scores: Readonly<Record<string, number>>): string[] {
  if (!players.length) return [];
  const best = Math.max(...players.map((p) => scores[p] ?? 0));
  return players.filter((p) => (scores[p] ?? 0) === best);
}

/** After a completed turn: the next giver, or the end (winner / one more turn when ALL tied / tiebreaker). */
function afterTurn(s: HuesState, ctx: GameContext): HuesState {
  const t = nextTurn(s, s.turn);
  if (t !== null) return startTurn(s, t, ctx);
  const scores = ctx.scores ?? {};
  const top = topScorers(s.players, scores);
  if (top.length <= 1) return { ...fresh(s), winners: top };
  if (top.length === s.players.length) {
    // HC-5 (owner 2026-12-13): EVERYONE tied → another COMPLETE cue-giver rotation (everyone gives one more cue, points
    // kept); checked again only when that rotation ends, repeated while all stay tied; the host may end early
    const ext: HuesState = { ...s, extraTurns: s.extraTurns + s.order.length };
    const t2 = nextTurn(ext, s.turn);
    if (t2 !== null) return startTurn(ext, t2, ctx);
    return { ...fresh(s), winners: top };
  }
  const others = s.players.filter((p) => !top.includes(p));
  const giver = others[Math.floor(ctx.rng.next() * others.length)]!;
  return { ...fresh(s), stage: 'tbPicking', tied: top, giver, tb: { giver, options: fourOptions(ctx), target: null, picks: {} } };
}

/**
 * Tiebreaker ranking (HC-LOGIC-01, owner 2026-12-16): inside the scoring square (grid distance d ≤ 2) markers
 * rank by ring (d, as before); any marker inside ranks ahead of every marker outside; markers outside rank by the
 * EXACT straight-line grid distance (squared, never a rounded value). Equal rank → shared win. Normal turn
 * scoring is unchanged. Returns [band, value]: smaller is closer; no pick → last.
 */
export function tiebreakRank(pick: string | undefined, target: string): [number, number] {
  if (!pick) return [2, Infinity];
  const d = distance(pick, target);
  if (d < POINTS.length) return [0, d];
  const a = parseCoord(pick)!;
  const b = parseCoord(target)!;
  return [1, (a.row - b.row) ** 2 + (a.col - b.col) ** 2];
}

function tbWinners(s: HuesState): string[] {
  if (!s.tb?.target) return [...s.tied];
  const tied = s.tied.filter((p) => s.players.includes(p));
  const rank = (p: string) => tiebreakRank(s.tb!.picks[p], s.tb!.target!);
  const cmp = (x: [number, number], y: [number, number]) => x[0] - y[0] || x[1] - y[1];
  const best = tied.map(rank).reduce((m, r) => (cmp(r, m) < 0 ? r : m), [3, Infinity] as [number, number]);
  return tied.filter((p) => cmp(rank(p), best) === 0);
}

const currentPlacer = (s: HuesState) => (s.stage === 'place1' || s.stage === 'place2' ? (s.placeOrder[s.placeIndex] ?? null) : null);

export const huesGame: GameModule<HuesState> = {
  key: 'hues',
  /** Live timer editing (2026-12-14): setting → the state field the phases read (applies from the next phase). */
  timerFields: { pickSeconds: 'pickTimer', placeSeconds: 'placeTimer' },
  settingsSpec: HUES_SETTINGS,
  minPlayers: MIN_PLAYERS.hues,
  adaptiveDefaults: (n) => ({ rotations: huesRotationsFor(n) }),

  setup(ctx) {
    const players = [...ctx.players];
    const starter = ctx.starter && players.includes(ctx.starter) ? ctx.starter : players[0]!;
    const order = giverOrder(ctx.joinOrder, players, starter);
    return {
      stage: 'intro',
      players,
      joinOrder: [...ctx.joinOrder],
      starter,
      order,
      turn: 0,
      rotations: Math.min(3, Math.max(1, Number(ctx.settings.rotations ?? 1))),
      extraTurns: 0,
      round: 0,
      giver: order[0]!,
      options: [],
      target: null,
      markers: [],
      placeOrder: [],
      placeIndex: 0,
      highlight: {},
      pickTimer: secondsToTimer(ctx.settings.pickSeconds ?? 30),
      placeTimer: secondsToTimer(ctx.settings.placeSeconds ?? 20),
      allowSkip: ctx.settings.allowSkip !== false,
      showExample: ctx.settings.showExample !== false,
      scoreEvery: String(ctx.settings.scoreboardEvery ?? 'half'),
      scoreMs: Number(ctx.settings.scoreboardSeconds ?? 10) * 1000,
      scoreCheck: false,
      skips: 0,
      completed: [],
      roundPoints: null,
      log: [],
      tied: [],
      tb: null,
      winners: null,
      synthetic: loadBoard().synthetic,
    };
  },

  checkSetup(ctx) {
    if (ctx.players.length < MIN_PLAYERS.hues) return 'notAllowed';
    return null; // no content pack: the board is always available
  },

  phase(s): PhaseInfo {
    const id = `t${s.turn}.${s.skips}:${s.stage}${s.stage === 'place1' || s.stage === 'place2' ? `.${s.placeIndex}` : ''}`;
    const none = { submitters: [] as string[], addTimeAllowed: false, anonymous: false, nextBy: null as string | null, roleHolder: s.giver as string | null };
    switch (s.stage) {
      case 'intro':
        return { id, ...none, timer: null, nextBy: s.starter, roleHolder: s.starter };
      case 'picking':
      case 'tbPicking':
        return { id, ...none, timer: s.pickTimer, addTimeAllowed: true };
      case 'cue1':
      case 'cue2':
      case 'tbCue':
        return { id, ...none, timer: null, nextBy: s.players.includes(s.giver) ? s.giver : (s.players[0] ?? null) };
      case 'place1':
      case 'place2':
        return { id, ...none, timer: s.placeTimer, addTimeAllowed: true, roleHolder: currentPlacer(s) };
      case 'reveal':
      case 'tbReveal':
        return { id, ...none, timer: null, nextBy: s.players.includes(s.giver) ? s.giver : (s.players[0] ?? null) };
      case 'scoreboard':
        return { id, ...none, timer: s.scoreMs, nextBy: s.players.includes(s.giver) ? s.giver : (s.players[0] ?? null) };
      case 'tbPlace':
        return { id, ...none, submitters: s.tied.filter((p) => s.players.includes(p)), timer: s.placeTimer, addTimeAllowed: true };
    }
  },

  validateSubmission(s, playerId, payload) {
    if (s.stage !== 'tbPlace') return 'wrongPhase';
    if (!s.tied.includes(playerId)) return 'notYourTurn';
    return parseCoord((payload as { coord?: unknown } | null)?.coord) ? null : 'invalidPayload';
  },

  onPhaseEnd(s, input, ctx) {
    if (s.stage === 'picking' || s.stage === 'tbPicking') {
      // time ran out: the highlighted option, else a random one of the 4
      const opts = s.stage === 'picking' ? s.options : s.tb!.options;
      const h = s.highlight[s.giver];
      const target = h && opts.includes(h) ? h : opts[Math.floor(ctx.rng.next() * opts.length)]!;
      if (s.stage === 'picking') return { ok: true, state: { ...s, stage: 'cue1', target, highlight: {} } };
      return { ok: true, state: { ...s, stage: 'tbCue', tb: { ...s.tb!, target }, highlight: {} } };
    }
    if (s.stage === 'place1' || s.stage === 'place2') {
      const p = currentPlacer(s);
      if (!p) return { ok: true, state: s.stage === 'place1' ? { ...s, stage: 'cue2' } : reveal(s, ctx) };
      const h = s.highlight[p];
      const coord = h && !occupied(s).has(h) ? h : randomFree(s, ctx);
      const next = place(s, p, coord, ctx);
      return next.stage === 'reveal' ? { ok: true, ...awardOnce(next) } : { ok: true, state: next };
    }
    if (s.stage === 'tbPlace') {
      const picks: Record<string, string> = {};
      for (const e of input.entries) {
        const c = (e.payload as { coord?: string }).coord;
        if (c && parseCoord(c)) picks[e.playerId] = c;
      }
      for (const p of s.tied) if (s.players.includes(p) && !picks[p]) picks[p] = ALL_COORDS[Math.floor(ctx.rng.next() * ALL_COORDS.length)]!; // no pick → random square
      return { ok: true, state: { ...s, stage: 'tbReveal', tb: { ...s.tb!, picks } } };
    }
    if (s.stage === 'scoreboard') return { ok: true, state: afterTurn(s, ctx) };
    return { ok: false, code: 'wrongPhase' };
  },

  onNext(s, ctx) {
    if (s.stage === 'intro') return { ok: true, state: startTurn(s, 0, ctx) };
    if (s.stage === 'cue1') {
      const order = placementOrder(s);
      return { ok: true, state: skipAbsentPlacers({ ...s, stage: 'place1', placeOrder: order, placeIndex: 0, highlight: {} }) };
    }
    if (s.stage === 'cue2') {
      const order = [...placementOrder(s)].reverse();
      return { ok: true, state: skipAbsentPlacers({ ...s, stage: 'place2', placeOrder: order, placeIndex: 0, highlight: {} }) };
    }
    if (s.stage === 'reveal') {
      // Next round (ONE tap); at a periodic checkpoint the timed standings come first
      if (checkpointDue(s.scoreEvery, s.completed.length, totalTurns(s))) return { ok: true, state: { ...s, stage: 'scoreboard', scoreCheck: false } };
      return { ok: true, state: afterTurn({ ...s, scoreCheck: false }, ctx) };
    }
    if (s.stage === 'scoreboard') return { ok: true, state: afterTurn(s, ctx) };
    if (s.stage === 'tbCue') return { ok: true, state: { ...s, stage: 'tbPlace' } };
    if (s.stage === 'tbReveal') return { ok: true, state: { ...s, winners: tbWinners(s) } };
    return { ok: false, code: 'wrongPhase' };
  },

  handleAction(s, playerId, action, ctx) {
    const open = scoreCheckAction(action);
    if (open !== null) {
      if (s.stage !== 'reveal') return { ok: false, code: 'wrongPhase' };
      if (playerId !== s.giver) return { ok: false, code: 'notYourTurn' };
      return { ok: true, state: { ...s, scoreCheck: open } };
    }
    const a = (action ?? {}) as { type?: unknown; coord?: unknown };
    const coord = typeof a.coord === 'string' && parseCoord(a.coord) ? a.coord : null;
    if (a.type === 'highlight') {
      // a highlighted square / option (used if the timer runs out); never moves the game
      if (!coord) return { ok: false, code: 'invalidPayload' };
      const may = ((s.stage === 'picking' || s.stage === 'tbPicking') && playerId === s.giver) || currentPlacer(s) === playerId;
      if (!may) return { ok: false, code: 'notYourTurn' };
      return { ok: true, state: { ...s, highlight: { ...s.highlight, [playerId]: coord } } };
    }
    if (a.type === 'pick') {
      if (s.stage !== 'picking' && s.stage !== 'tbPicking') return { ok: false, code: 'wrongPhase' };
      if (playerId !== s.giver) return { ok: false, code: 'notYourTurn' };
      const opts = s.stage === 'picking' ? s.options : s.tb!.options;
      if (!coord || !opts.includes(coord)) return { ok: false, code: 'invalidPayload' };
      if (s.stage === 'picking') return { ok: true, state: { ...s, stage: 'cue1', target: coord, highlight: {} } };
      return { ok: true, state: { ...s, stage: 'tbCue', tb: { ...s.tb!, target: coord }, highlight: {} } };
    }
    if (a.type === 'skipCue') {
      if (s.stage !== 'cue2') return { ok: false, code: 'wrongPhase' };
      if (playerId !== s.giver) return { ok: false, code: 'notYourTurn' };
      if (!s.allowSkip) return { ok: false, code: 'notAllowed' };
      return { ok: true, ...awardOnce(reveal(s, ctx)) }; // scoring happens right away — no second placement
    }
    if (a.type === 'place') {
      if (s.stage !== 'place1' && s.stage !== 'place2') return { ok: false, code: 'wrongPhase' };
      if (currentPlacer(s) !== playerId) return { ok: false, code: 'notYourTurn' };
      if (!coord) return { ok: false, code: 'invalidPayload' };
      if (occupied(s).has(coord)) return { ok: false, code: 'notAllowed' }; // one marker per square
      const next = place(s, playerId, coord, ctx);
      return next.stage === 'reveal' ? { ok: true, ...awardOnce(next) } : { ok: true, state: next };
    }
    return { ok: false, code: 'invalidPayload' };
  },

  onPlayerLeft(s, playerId, mode, ctx) {
    if (mode === 'timeoutRules') return s; // their placement times out → random free square
    const players = s.players.filter((p) => p !== playerId);
    let next: HuesState = { ...s, players, tied: s.tied.filter((p) => p !== playerId) };
    if (players.length < 2) return { ...next, winners: players };
    if (s.stage.startsWith('tb')) {
      if (next.tied.length <= 1) return { ...next, winners: next.tied.length ? next.tied : topScorers(players, ctx.scores ?? {}) };
      if (s.giver === playerId && (s.stage === 'tbPicking' || s.stage === 'tbCue')) return afterTurnTiebreakRestart(next, ctx);
      return next;
    }
    if (s.giver === playerId && s.stage !== 'reveal' && s.stage !== 'scoreboard' && s.stage !== 'intro') {
      // the giver left an unfinished turn → it is thrown away (nobody scores); the next giver plays
      const t = nextTurn(next, s.turn);
      return t === null ? afterTurn({ ...fresh(next), turn: s.turn }, ctx) : startTurn(next, t, ctx);
    }
    if (s.stage === 'place1' || s.stage === 'place2') {
      next = skipAbsentPlacers(next);
      if (next.placeIndex >= next.placeOrder.length) return s.stage === 'place1' ? { ...next, stage: 'cue2' } : reveal(next, ctx);
    }
    return next;
  },

  skipRound(s, ctx) {
    // ⚙️ Skip: an unfinished turn is thrown away (nobody scores) and the SAME giver gets 4 new colours;
    // a completed turn (reveal / standings) moves on to the next giver exactly once.
    if (s.stage === 'intro') return startTurn(s, 0, ctx);
    if (s.stage === 'reveal' || s.stage === 'scoreboard') return afterTurn({ ...s, scoreCheck: false }, ctx);
    if (s.stage.startsWith('tb')) return { ...s, winners: [...s.tied] }; // tiebreak skipped → shared win
    return { ...startTurn(s, s.turn, ctx), skips: s.skips + 1 };
  },

  scoreKeys: (s) => [...s.players],
  membersOf: (_s, key) => [key],
  checkWinner(s) {
    return s.winners && s.winners.length ? { kind: 'winners', winners: [...s.winners] } : { kind: 'none' };
  },

  projectorView(s, scores) {
    const board = loadBoard();
    const revealed = s.stage === 'reveal' || s.stage === 'scoreboard';
    return {
      hues: true,
      stage: s.stage,
      round: s.round,
      rounds: totalTurns(s),
      order: s.order,
      giver: s.giver,
      players: s.players,
      settings: { showExample: s.showExample, allowSkip: s.allowSkip, rotations: s.rotations },
      board: board.hex,
      synthetic: board.synthetic,
      markers: s.markers,
      placer: currentPlacer(s),
      placeOrder: s.placeOrder,
      // the target only at the reveal
      target: revealed ? s.target : null,
      roundPoints: revealed ? s.roundPoints : null,
      scoreCheck: s.scoreCheck && s.stage === 'reveal' ? standings(s.players, scores) : null,
      scoreEvery: s.scoreEvery,
      tied: s.tied,
      tiebreak: s.tb
        ? {
            giver: s.tb.giver,
            locked: s.stage === 'tbPlace' ? [] : Object.keys(s.tb.picks),
            target: s.stage === 'tbReveal' ? s.tb.target : null,
            picks: s.stage === 'tbReveal' ? s.tb.picks : null,
            winners: s.stage === 'tbReveal' ? tbWinners(s) : null,
          }
        : null,
      log: s.log,
      scores,
      finalScores: scores,
    };
  },

  playerView(s, me) {
    const board = loadBoard();
    const isGiver = s.giver === me;
    const revealed = s.stage === 'reveal' || s.stage === 'scoreboard';
    const tbMine = s.tb && s.tied.includes(me) ? (s.tb.picks[me] ?? null) : null;
    return {
      hues: true,
      stage: s.stage,
      round: s.round,
      rounds: totalTurns(s),
      order: s.order,
      giver: s.giver,
      isGiver,
      players: s.players,
      settings: { showExample: s.showExample, allowSkip: s.allowSkip, rotations: s.rotations },
      board: board.hex,
      synthetic: board.synthetic,
      markers: s.markers,
      placer: currentPlacer(s),
      isPlacer: currentPlacer(s) === me,
      // the 4 options only to the giver while picking; the target to the giver until the reveal, then to everyone
      options: isGiver && (s.stage === 'picking' || s.stage === 'tbPicking') ? (s.stage === 'picking' ? s.options : (s.tb?.options ?? [])) : [],
      target: (isGiver && s.target && !s.stage.startsWith('tb')) || revealed ? s.target : isGiver && s.tb?.target && s.stage !== 'tbReveal' ? s.tb.target : s.stage === 'tbReveal' ? (s.tb?.target ?? null) : null,
      myHighlight: s.highlight[me] ?? null,
      roundPoints: revealed ? s.roundPoints : null,
      myPoints: revealed ? (s.roundPoints?.[me] ?? 0) : null,
      canScoreCheck: s.stage === 'reveal' && isGiver,
      scoreCheckOpen: s.scoreCheck && s.stage === 'reveal',
      tied: s.tied,
      tiebreak: s.tb
        ? {
            giver: s.tb.giver,
            amTied: s.tied.includes(me),
            myPick: tbMine,
            picks: s.stage === 'tbReveal' ? s.tb.picks : null,
            winners: s.stage === 'tbReveal' ? tbWinners(s) : null,
          }
        : null,
      myRounds: s.log.map((l) => ({ turn: l.turn, giver: l.giver, points: l.points[me] ?? 0 })),
    };
  },
};

/** The tiebreak giver left before the cue: a new random non-tied giver with 4 new colours. */
function afterTurnTiebreakRestart(s: HuesState, ctx: GameContext): HuesState {
  const others = s.players.filter((p) => !s.tied.includes(p));
  if (!others.length) return { ...s, winners: [...s.tied] };
  const giver = others[Math.floor(ctx.rng.next() * others.length)]!;
  return { ...s, stage: 'tbPicking', giver, tb: { giver, options: fourOptions(ctx), target: null, picks: {} } };
}
