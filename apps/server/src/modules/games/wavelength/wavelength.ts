import type { GameContext, GameModule, PhaseInfo, SetupContext } from '../../engine';
import { secondsToTimer, shuffle } from '../../engine';
import { fillTemplate, parseTemplate } from '../../content/templates';
import { checkWavelengthSetup, drawCards, markSeen, newDeckState, pickDraw, releaseDraw, WAVELENGTH_REGULAR_TYPES } from '../../selection/deck';
import type { ContentSnapshot, DeckState } from '../../selection/types';
import { detect } from '../cah/cah-rules';
import { MIN_PLAYERS } from '../shared/adaptive';

/**
 * WAVELENGTH (decisions.md §10; changes 2026-12-05 teams; 2026-12-08 warm-up reuse + dynamic eligibility; ux-ui.md
 * "Wavelength"; owner brief 2026-12-13). Team game — never advances the rotating starter.
 *
 * Teams (made in setup on the owner's phone; both names typed; ≥ 2 players each) → intro → WARM-UP: a prepared card
 * (spectrum + clue + fixed target), everyone sets a private needle (15 s), all needles then the target are revealed;
 * the single closest player overall → their team starts and they are its first psychic; the other team's closest
 * player is that team's first psychic; an exact cross-team tie → coin flip. Psychics then rotate inside each team in
 * join order. A TURN: the psychic picks 1 of N spectrum options (untimed; unused warm-ups count, opener excluded)
 * or writes both ends (60 s) → Spin → Stop (WL-MOTION-02: the target is generated on the server at Stop, shown ONLY on
 * the psychic's phone) → clue out
 * loud (60 s) → Clue given → a teammate claims the dial (first tap) and moves it live (90 s; Hand back) → Lock in →
 * the other team picks Left/Right (first tap; when the bonus is on) → the psychic taps Reveal → points. Teams always
 * alternate (no catch-up, no re-spin). First team to the target (10) wins; both over in the same turn → the higher
 * total; equal → MIRROR ROUND (one shared random spectrum; each team claims a psychic; both psychics see the same
 * target; typed clues visible only to their own team (45 s); each team claims a dial holder and locks secretly;
 * closest to the exact target wins; equal → coin flip; both clues shown afterwards).
 *
 * SCORING — geometry from the approved mockup generator (docs/reference/mockups/final/source/generators/wave.py:
 * `Z = 5.2`, five equal bands yellow·orange·blue·orange·yellow centred on the target), on the physical 0 (left) …
 * 100 (right) axis in every language: d = |needle − target| → d ≤ 2.6 → 4 · d ≤ 7.8 → 3 · d ≤ 13 → 2 · else 0.
 * Band edges count for the inner (higher) band (PROVISIONAL, WL-2). The blue band is always fully on the dial
 * (target ∈ [2.6, 97.4]); outer bands may be cut off at the ends. Left/right: +1 to the guessing team when the
 * target centre lies on the side they chose of the locked needle; nothing when the active team scored 4 (or the
 * needle sits exactly on the centre). Awards are given exactly once per turn (turn id in `completed`).
 *
 * Owner-only Seen (approved category): a warm-up card whose fixed target is REVEALED while the designated admin
 * player takes part is marked Seen for that player only (persisted only in Test Nights by the history service);
 * an admin taking part never gets an opener they have seen. Nothing else is marked Seen.
 */
export type WaveStage =
  | 'intro'
  | 'warmup'
  | 'warmReveal'
  | 'choosing'
  | 'writing'
  | 'spin'
  | 'clue'
  | 'dial'
  | 'leftright'
  | 'awaitReveal'
  | 'result'
  | 'mirrorIntro'
  | 'mirrorClue'
  | 'mirrorDial'
  | 'mirrorReveal';

export type Side = 'left' | 'right';
export interface WaveTeam {
  name: string;
  /** members in join order */
  members: string[];
  /** index (in members) of the next psychic */
  next: number;
}
export interface Spectrum {
  drawId: string | null;
  left: string;
  right: string;
  dir: 'ltr' | 'rtl';
  leftAr: string | null;
  rightAr: string | null;
  custom: boolean;
}
export interface WaveTurnLog {
  turn: number;
  team: 0 | 1;
  psychic: string;
  left: string;
  right: string;
  target: number;
  needle: number;
  zone: number;
  side: Side | null;
  sideBy: string | null;
  sidePoint: number;
}

export interface WaveState {
  stage: WaveStage;
  players: string[];
  joinOrder: string[];
  teams: [WaveTeam, WaveTeam];
  active: 0 | 1;
  psychic: string | null;
  turn: number;
  skips: number;
  deck: DeckState | null;
  offers: string[];
  spectrum: Spectrum | null;
  target: number | null;
  /** WL-MOTION-02 (owner 2026-12-16): the psychic tapped Spin and the wheel turns until Stop; no target exists yet. */
  spinning?: boolean;
  needle: number;
  holder: string | null;
  side: { side: Side; by: string } | null;
  points: [number, number] | null;
  zone: number | null;
  warm: {
    drawId: string | null;
    left: string;
    right: string;
    dir: 'ltr' | 'rtl';
    leftAr: string | null;
    rightAr: string | null;
    clue: string;
    clueAr: string | null;
    target: number;
    picks: Record<string, number>;
    closest: string | null;
    starterTeam: 0 | 1 | null;
    firstPsychics: [string | null, string | null];
    coin: boolean;
  } | null;
  mirror: {
    spectrum: Spectrum;
    target: number;
    psychics: [string | null, string | null];
    clues: [string | null, string | null];
    holders: [string | null, string | null];
    needles: [number, number];
    locked: [boolean, boolean];
    winner: 0 | 1 | null;
    coin: boolean;
  } | null;
  log: WaveTurnLog[];
  completed: string[];
  winnerTeam: 0 | 1 | null;
  exhausted: boolean;
  admin: string | null;
  target10: number;
  optionCount: number;
  bonus: boolean;
  showExample: boolean;
  /** owner D7 2026-12-14: seconds the final scored board stays up before the winner (presentation only) */
  finalHold?: number;
  thinkTimer: number | 'noLimit';
  dialTimer: number | 'noLimit';
  writeTimer: number | 'noLimit';
  warmTimer: number | 'noLimit';
  mirrorTimer: number | 'noLimit';
}

export const WAVELENGTH_SETTINGS = {
  // decisions.md §10: target 10 · thinking 60 s · dial 90 s · write-your-own 60 s · warm-up 15 s · mirror clue 45 s ·
  // left/right bonus on · 4 spectrum options. Ranges are not written → shared conventions (WL-1, provisional).
  target: { kind: 'int', default: 10, min: 5, max: 20 },
  thinkSeconds: { kind: 'seconds', default: 60, min: 15, max: 180, allowNoLimit: true, label: 'Psychic thinking', step: 15 },
  dialSeconds: { kind: 'seconds', default: 90, min: 20, max: 240, allowNoLimit: true, label: 'Dial', step: 10 },
  writeSeconds: { kind: 'seconds', default: 60, min: 20, max: 180, allowNoLimit: true, label: 'Write your own', step: 10 },
  warmupSeconds: { kind: 'seconds', default: 15, min: 5, max: 60, allowNoLimit: true, label: 'Warm-up', step: 5 },
  mirrorClueSeconds: { kind: 'seconds', default: 45, min: 15, max: 180, allowNoLimit: true, label: 'Mirror-round clue', step: 15 },
  bonus: { kind: 'bool', default: true },
  options: { kind: 'int', default: 4, min: 2, max: 6 },
  showExample: { kind: 'bool', default: true },
  // owner D7 2026-12-14: final scored board hold before the winner screen (WL-RESULT-01), 6 s default
  finalHold: { kind: 'int', default: 6, min: 0, max: 20 },
} as const;

/** Approved mockup geometry: each of the five bands is 5.2 % of the spectrum (wave.py `Z = 5.2`). */
export const BAND = 5.2;
const HALF_BLUE = BAND / 2;
const ENDS_MAX = 40;
const CLUE_MAX = 60;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Points of the active team for a needle at `needle` with the target centre at `target` (0 … 100 axis). */
export function zonePoints(needle: number, target: number): number {
  const d = Math.abs(needle - target);
  if (d <= HALF_BLUE + 1e-9) return 4;
  if (d <= HALF_BLUE + BAND + 1e-9) return 3;
  if (d <= HALF_BLUE + 2 * BAND + 1e-9) return 2;
  return 0;
}

/** The side of the locked needle on which the target centre lies (null = exactly on the needle). */
export function targetSide(needle: number, target: number): Side | null {
  if (target < needle) return 'left';
  if (target > needle) return 'right';
  return null;
}

/** Secret target: the blue band always fully on the dial → [2.6, 97.4], one decimal. */
export function randomTarget(rng: GameContext['rng']): number {
  return round1(HALF_BLUE + rng.next() * (100 - 2 * HALF_BLUE));
}

const teamOf = (s: WaveState, p: string): 0 | 1 | null => (s.teams[0].members.includes(p) ? 0 : s.teams[1].members.includes(p) ? 1 : null);
const live = (s: WaveState, t: 0 | 1) => s.teams[t].members.filter((p) => s.players.includes(p));
const other = (t: 0 | 1): 0 | 1 => (t === 0 ? 1 : 0);

/** WL-TEAMS-01 (owner 2026-12-16): the two teams never differ by more than one player. */
export const TEAM_MAX_DIFF = 1;
export const teamsBalanced = (a: number, b: number) => Math.abs(a - b) <= TEAM_MAX_DIFF;

/** Team validation (setup + start): both names typed (no emoji), ≥ 2 present players each, balanced (±1). */
const EMOJI = /\p{Extended_Pictographic}/u;
export function teamsIssue(teams: readonly { name: string; members: readonly string[] }[] | undefined, players: readonly string[]): string | null {
  if (!teams || teams.length !== 2) return 'teamsMissing';
  for (const t of teams) {
    const name = (t.name ?? '').trim();
    if (!name) return 'teamNameMissing';
    if (name.length > 24 || EMOJI.test(name)) return 'teamNameInvalid';
    if (t.members.filter((p) => players.includes(p)).length < 2) return 'teamTooSmall';
  }
  if (teams[0]!.name.trim().toLowerCase() === teams[1]!.name.trim().toLowerCase()) return 'teamNamesSame';
  if (!teamsBalanced(teams[0]!.members.filter((p) => players.includes(p)).length, teams[1]!.members.filter((p) => players.includes(p)).length)) return 'teamsUnbalanced';
  return null;
}

/**
 * WL-TEAMS-01 (owner 2026-12-16): the setup controller's team changes. Moving one player into the other team is
 * allowed only when the teams stay balanced (±1); swapping two players from different teams always keeps the sizes.
 * Returns the new teams or the refusal reason; never mutates its input.
 */
export function teamChange(
  teams: readonly { name: string; members: readonly string[] }[],
  change: { kind: 'move'; player: string } | { kind: 'swap'; a: string; b: string },
): { teams: { name: string; members: string[] }[] } | { error: 'invalidPayload' | 'teamsUnbalanced' } {
  const next = teams.map((t) => ({ name: t.name, members: [...t.members] }));
  if (next.length !== 2) return { error: 'invalidPayload' };
  const side = (p: string) => next.findIndex((t) => t.members.includes(p));
  if (change.kind === 'move') {
    const from = side(change.player);
    if (from < 0) return { error: 'invalidPayload' };
    next[from]!.members = next[from]!.members.filter((x) => x !== change.player);
    next[1 - from]!.members.push(change.player);
    if (!teamsBalanced(next[0]!.members.length, next[1]!.members.length)) return { error: 'teamsUnbalanced' };
    return { teams: next };
  }
  const ta = side(change.a);
  const tb = side(change.b);
  if (ta < 0 || tb < 0 || ta === tb) return { error: 'invalidPayload' };
  next[ta]!.members = next[ta]!.members.map((x) => (x === change.a ? change.b : x));
  next[tb]!.members = next[tb]!.members.map((x) => (x === change.b ? change.a : x));
  return { teams: next };
}

/**
 * Keeps a setup's teams in line with the players taking part: departed players drop out, newcomers join the
 * smaller team (random when equal). Used by the setup screen and again at Start.
 */
export function reconcileTeams(teams: { name: string; members: string[] }[] | undefined, players: readonly string[], rng: GameContext['rng']): { name: string; members: string[] }[] {
  const base = teams && teams.length === 2 ? teams.map((t) => ({ name: t.name, members: t.members.filter((p) => players.includes(p)) })) : [{ name: '', members: [] as string[] }, { name: '', members: [] as string[] }];
  const placed = new Set(base.flatMap((t) => t.members));
  for (const p of shuffle(players.filter((x) => !placed.has(x)), rng)) {
    const [a, b] = base;
    const to = a!.members.length < b!.members.length ? a! : b!.members.length < a!.members.length ? b! : rng.next() < 0.5 ? a! : b!;
    to.members.push(p);
  }
  // WL-TEAMS-01: a departure can leave the teams uneven (e.g. 3 v 1) — the most recently added member of the larger
  // team moves across until they differ by at most one
  while (!teamsBalanced(base[0]!.members.length, base[1]!.members.length)) {
    const big = base[0]!.members.length > base[1]!.members.length ? 0 : 1;
    base[1 - big]!.members.push(base[big]!.members.pop()!);
  }
  return base;
}

/** Random even split (setup start + 🔀 Shuffle). */
export function randomTeams(players: readonly string[], names: [string, string], rng: GameContext['rng']): { name: string; members: string[] }[] {
  const order = shuffle([...players], rng);
  const half = Math.ceil(order.length / 2);
  return [
    { name: names[0], members: order.slice(0, half) },
    { name: names[1], members: order.slice(half) },
  ];
}

function spectrumFromDraw(deck: DeckState, drawId: string): Spectrum | null {
  const rec = deck.draws[drawId];
  if (!rec) return null;
  return {
    drawId,
    left: rec.display.leftEnd ?? '',
    right: rec.display.rightEnd ?? '',
    dir: rec.display.dir,
    leftAr: rec.display.translationAr?.leftEnd ?? null,
    rightAr: rec.display.translationAr?.rightEnd ?? null,
    custom: false,
  };
}

function drawOptions(s: WaveState, ctx: GameContext, n: number): WaveState {
  if (!s.deck || !ctx.content) return { ...s, offers: [], exhausted: false };
  let deck = s.deck;
  for (const id of s.offers) deck = releaseDraw(deck, id) ?? deck;
  for (let k = n; k >= 1; k -= 1) {
    const r = drawCards(ctx.content, deck, { cardTypes: [...WAVELENGTH_REGULAR_TYPES], count: k, role: 'regular', turnPlayer: s.psychic }, ctx.rng);
    if (r.ok) return { ...s, deck: r.state, offers: r.draws.map((d) => d.drawId), exhausted: false };
  }
  return { ...s, deck, offers: [], exhausted: true }; // the engine pauses for the laptop host (Skip / End game)
}

function fresh(s: WaveState): WaveState {
  return { ...s, offers: [], spectrum: null, target: null, spinning: false, needle: 50, holder: null, side: null, points: null, zone: null };
}

/** Next psychic of team `t` (join order inside the team, skipping players who left). */
function takePsychic(s: WaveState, t: 0 | 1): { state: WaveState; psychic: string | null } {
  const team = s.teams[t];
  const n = team.members.length;
  for (let k = 0; k < n; k += 1) {
    const i = (team.next + k) % n;
    const p = team.members[i]!;
    if (s.players.includes(p)) {
      const teams = [...s.teams] as [WaveTeam, WaveTeam];
      teams[t] = { ...team, next: (i + 1) % n };
      return { state: { ...s, teams }, psychic: p };
    }
  }
  return { state: s, psychic: null };
}

function startTurn(s: WaveState, t: 0 | 1, ctx: GameContext): WaveState {
  const { state, psychic } = takePsychic(s, t);
  const base: WaveState = { ...fresh(state), stage: 'choosing', active: t, psychic };
  return drawOptions(base, ctx, s.optionCount);
}

function setPsychicFirst(team: WaveTeam, p: string | null): WaveTeam {
  if (!p) return team;
  const i = team.members.indexOf(p);
  return i < 0 ? team : { ...team, next: i };
}

/** Warm-up reveal: closest overall (cross-team exact tie → coin flip), each team's closest = its first psychic. */
function resolveWarmup(s: WaveState, ctx: GameContext): WaveState {
  const w = s.warm!;
  const dist = (p: string) => (p in w.picks ? Math.abs(w.picks[p]! - w.target) : Infinity);
  const closestOf = (t: 0 | 1): string | null => {
    const ms = live(s, t);
    if (!ms.length) return null;
    const best = Math.min(...ms.map(dist));
    // same-team tie → earliest in join order (provisional WL-4); nobody guessed → first in join order
    return ms.filter((p) => dist(p) === best)[0] ?? null;
  };
  const c0 = closestOf(0);
  const c1 = closestOf(1);
  const d0 = c0 ? dist(c0) : Infinity;
  const d1 = c1 ? dist(c1) : Infinity;
  let starter: 0 | 1;
  let coin = false;
  if (d0 < d1) starter = 0;
  else if (d1 < d0) starter = 1;
  else {
    coin = true; // exact cross-team tie (or nobody guessed) → coin flip
    starter = ctx.rng.next() < 0.5 ? 0 : 1;
  }
  const teams: [WaveTeam, WaveTeam] = [setPsychicFirst(s.teams[0], c0), setPsychicFirst(s.teams[1], c1)];
  const closest = starter === 0 ? c0 : c1;
  // owner-only Seen: the warm-up target was revealed while the admin plays → mark the card for the admin only
  let deck = s.deck;
  if (deck && w.drawId && s.admin && s.players.includes(s.admin)) deck = markSeen(deck, w.drawId, [s.admin]) ?? deck;
  return { ...s, deck, teams, stage: 'warmReveal', warm: { ...w, closest, starterTeam: starter, firstPsychics: [c0, c1], coin } };
}

/** Scores a locked, revealed turn exactly once. */
function scoreTurn(s: WaveState, ctx: GameContext): { state: WaveState; awards: Record<string, number> } {
  const id = `t${s.turn}`;
  if (s.completed.includes(id) || s.target === null || !s.psychic) return { state: { ...s, stage: 'result' }, awards: {} };
  const zone = zonePoints(s.needle, s.target);
  const sideOk = s.bonus && zone !== 4 && s.side !== null && targetSide(s.needle, s.target) === s.side.side;
  const pts: [number, number] = [0, 0];
  pts[s.active] = zone;
  pts[other(s.active)] = sideOk ? 1 : 0;
  const log: WaveTurnLog = { turn: s.turn, team: s.active, psychic: s.psychic, left: s.spectrum?.left ?? '', right: s.spectrum?.right ?? '', target: s.target, needle: s.needle, zone, side: s.side?.side ?? null, sideBy: s.side?.by ?? null, sidePoint: sideOk ? 1 : 0 };
  let next: WaveState = { ...s, stage: 'result', zone, points: pts, log: [...s.log, log], completed: [...s.completed, id] };
  // simultaneous threshold: both at/over the target with EQUAL totals → mirror round (decided after these awards)
  const after = [(ctx.scores?.t1 ?? 0) + pts[0], (ctx.scores?.t2 ?? 0) + pts[1]];
  if (after[0]! >= s.target10 && after[1]! >= s.target10 && after[0] === after[1]) next = { ...next, winnerTeam: null };
  const awards: Record<string, number> = {};
  if (pts[0]) awards.t1 = pts[0];
  if (pts[1]) awards.t2 = pts[1];
  return { state: next, awards };
}

function mirrorStart(s: WaveState, ctx: GameContext): WaveState {
  let spectrum: Spectrum = { drawId: null, left: 'Cold', right: 'Hot', dir: 'ltr', leftAr: null, rightAr: null, custom: true };
  let deck = s.deck;
  if (deck && ctx.content) {
    const r = drawCards(ctx.content, deck, { cardTypes: [...WAVELENGTH_REGULAR_TYPES], count: 1, role: 'regular' }, ctx.rng);
    if (r.ok) {
      const d = pickDraw(ctx.content, r.state, r.draws[0]!.drawId) ?? r.state;
      deck = d;
      spectrum = spectrumFromDraw(d, r.draws[0]!.drawId) ?? spectrum;
    }
  }
  return {
    ...fresh(s),
    deck,
    stage: 'mirrorIntro',
    psychic: null,
    mirror: { spectrum, target: randomTarget(ctx.rng), psychics: [null, null], clues: [null, null], holders: [null, null], needles: [50, 50], locked: [false, false], winner: null, coin: false },
  };
}

function mirrorResolve(s: WaveState, ctx: GameContext): WaveState {
  const m = s.mirror!;
  const d = [Math.abs(m.needles[0] - m.target), Math.abs(m.needles[1] - m.target)];
  let winner: 0 | 1;
  let coin = false;
  if (d[0]! < d[1]!) winner = 0;
  else if (d[1]! < d[0]!) winner = 1;
  else {
    coin = true;
    winner = ctx.rng.next() < 0.5 ? 0 : 1;
  }
  return { ...s, stage: 'mirrorReveal', mirror: { ...m, locked: [true, true], winner, coin } };
}

/** After a result: the game ends (checkWinner), goes to the mirror round, or the other team plays. */
function afterResult(s: WaveState, ctx: GameContext): WaveState {
  const sc = [ctx.scores?.t1 ?? 0, ctx.scores?.t2 ?? 0];
  if (sc[0]! >= s.target10 && sc[1]! >= s.target10 && sc[0] === sc[1]) return mirrorStart({ ...s, turn: s.turn + 1 }, ctx);
  return startTurn({ ...s, turn: s.turn + 1 }, other(s.active), ctx);
}

function customEnds(raw: unknown, s: WaveState, ctx: GameContext): Spectrum | null {
  const p = (raw ?? {}) as { left?: unknown; right?: unknown };
  if (typeof p.left !== 'string' || typeof p.right !== 'string') return null;
  const l = p.left.trim();
  const r = p.right.trim();
  if (!l || !r || l.length > ENDS_MAX || r.length > ENDS_MAX) return null;
  const fill = (text: string) => {
    const parsed = parseTemplate(text);
    if (parsed.issues.length) return null;
    if (!parsed.slots.length) return text;
    const snap = new Map((ctx.content?.players ?? []).map((x) => [x.id, x]));
    const pool = shuffle([...s.players], ctx.rng);
    const players: Record<number, { names: { en: string; ar?: string | null; hy?: string | null }; pronoun: 'he' | 'she' }> = {};
    parsed.slots.forEach((slot, i) => {
      const id = pool[i % pool.length]!;
      const q = snap.get(id);
      players[slot] = q ? { names: q.names, pronoun: q.pronoun } : { names: { en: id }, pronoun: 'he' };
    });
    return fillTemplate(text, players, detect(text).language ?? 'en');
  };
  const left = fill(l);
  const right = fill(r);
  if (left === null || right === null) return null;
  return { drawId: null, left, right, dir: detect(`${l} ${r}`).dir, leftAr: null, rightAr: null, custom: true };
}

export const wavelengthGame: GameModule<WaveState> = {
  key: 'wavelength',
  /** Live timer editing (2026-12-14): setting → the state field the phases read (applies from the next phase). */
  timerFields: { thinkSeconds: 'thinkTimer', dialSeconds: 'dialTimer', writeSeconds: 'writeTimer', warmupSeconds: 'warmTimer', mirrorClueSeconds: 'mirrorTimer' },
  settingsSpec: WAVELENGTH_SETTINGS,
  minPlayers: MIN_PLAYERS.wavelength,

  setup(ctx) {
    const players = [...ctx.players];
    const joinRank = (p: string) => {
      const i = ctx.joinOrder.indexOf(p);
      return i < 0 ? 1e9 : i;
    };
    const given = (ctx as SetupContext & { teams?: { name: string; members: string[] }[] }).teams;
    const teams = reconcileTeams(given, players, ctx.rng).map((t, i) => ({ name: t.name.trim() || `Team ${i + 1}`, members: [...t.members].sort((a, b) => joinRank(a) - joinRank(b)), next: 0 })) as [WaveTeam, WaveTeam];
    const admin = ctx.adminPlayers?.find((a) => players.includes(a)) ?? null;
    return {
      stage: 'intro',
      players,
      joinOrder: [...ctx.joinOrder],
      teams,
      active: 0,
      psychic: null,
      turn: 0,
      skips: 0,
      deck: ctx.content ? newDeckState() : null,
      offers: [],
      spectrum: null,
      target: null,
      needle: 50,
      holder: null,
      side: null,
      points: null,
      zone: null,
      warm: null,
      mirror: null,
      log: [],
      completed: [],
      winnerTeam: null,
      exhausted: false,
      admin,
      target10: Number(ctx.settings.target ?? 10),
      optionCount: Number(ctx.settings.options ?? 4),
      bonus: ctx.settings.bonus !== false,
      showExample: ctx.settings.showExample !== false,
      finalHold: Number(ctx.settings.finalHold ?? 6),
      thinkTimer: secondsToTimer(ctx.settings.thinkSeconds ?? 60),
      dialTimer: secondsToTimer(ctx.settings.dialSeconds ?? 90),
      writeTimer: secondsToTimer(ctx.settings.writeSeconds ?? 60),
      warmTimer: secondsToTimer(ctx.settings.warmupSeconds ?? 15),
      mirrorTimer: secondsToTimer(ctx.settings.mirrorClueSeconds ?? 45),
    };
  },

  checkSetup(ctx) {
    if (ctx.players.length < MIN_PLAYERS.wavelength) return 'notAllowed';
    const teams = (ctx as SetupContext & { teams?: { name: string; members: string[] }[] }).teams;
    if (teamsIssue(teams, ctx.players)) return 'notAllowed';
    if (!ctx.content) return null;
    // the admin taking part never gets an opener they have seen → count only those for the warm-up
    const admin = ctx.adminPlayers?.find((a) => ctx.players.includes(a));
    const snap: ContentSnapshot = admin ? { ...ctx.content, cards: ctx.content.cards.filter((c) => c.cardType !== 'warmup' || !(ctx.content!.seenBy[admin] ?? []).includes(c.id)).concat([]) } : ctx.content;
    const ok = checkWavelengthSetup(snap, Number(ctx.settings.options ?? 4));
    if (!ok.ok) return 'contentExhausted';
    // unseen-by-admin warm-ups are only a restriction for the opener; regular spectrums still count every warm-up
    const regular = checkWavelengthSetup(ctx.content, Number(ctx.settings.options ?? 4));
    return regular.ok ? null : 'contentExhausted';
  },

  phase(s): PhaseInfo {
    const id = `t${s.turn}.${s.skips}:${s.stage}`;
    const none = { submitters: [] as string[], addTimeAllowed: false, anonymous: false, nextBy: null as string | null, roleHolder: s.psychic as string | null };
    switch (s.stage) {
      case 'intro':
        return { id, ...none, timer: null, nextBy: 'anyone', roleHolder: null };
      case 'warmup':
        return { id, ...none, submitters: [...s.players], timer: s.warmTimer, addTimeAllowed: false, roleHolder: null };
      case 'warmReveal': {
        const by = s.warm?.firstPsychics[s.warm.starterTeam ?? 0] ?? null;
        return { id, ...none, timer: null, nextBy: by && s.players.includes(by) ? by : 'anyone', roleHolder: by };
      }
      case 'choosing':
        return { id, ...none, timer: null };
      case 'writing':
        return { id, ...none, submitters: s.psychic ? [s.psychic] : [], timer: s.writeTimer, addTimeAllowed: true };
      case 'spin':
        return { id, ...none, timer: null };
      case 'clue':
        // thinking time; "Clue given ✓" = the psychic's Next (manual, no 3…2…1). Time out → the dial opens anyway.
        return { id, ...none, timer: s.thinkTimer, addTimeAllowed: true, nextBy: s.psychic };
      case 'dial':
        return { id, ...none, timer: s.dialTimer, addTimeAllowed: true, roleHolder: s.holder ?? s.psychic };
      case 'leftright':
      case 'awaitReveal':
        return { id, ...none, timer: null };
      case 'result':
        return { id, ...none, timer: null, nextBy: s.psychic && s.players.includes(s.psychic) ? s.psychic : 'anyone' };
      case 'mirrorIntro':
        return { id, ...none, timer: null, roleHolder: null };
      case 'mirrorClue': {
        const ps = ([...(s.mirror?.psychics ?? [])] as (string | null)[]).filter((p): p is string => !!p && s.players.includes(p));
        return { id, ...none, submitters: ps, timer: s.mirrorTimer, addTimeAllowed: true, anonymous: true, roleHolder: null };
      }
      case 'mirrorDial':
        return { id, ...none, timer: s.dialTimer, addTimeAllowed: true, roleHolder: null };
      case 'mirrorReveal':
        return { id, ...none, timer: null, nextBy: 'anyone', roleHolder: null };
    }
  },

  validateSubmission(s, playerId, payload) {
    if (s.stage === 'warmup') {
      const v = (payload as { pos?: unknown } | null)?.pos;
      return typeof v === 'number' && v >= 0 && v <= 100 ? null : 'invalidPayload';
    }
    if (s.stage === 'writing') {
      if (playerId !== s.psychic) return 'notYourTurn';
      const p = (payload ?? {}) as { left?: unknown; right?: unknown };
      if (typeof p.left !== 'string' || typeof p.right !== 'string') return 'invalidPayload';
      const l = p.left.trim();
      const r = p.right.trim();
      if (!l || !r || l.length > ENDS_MAX || r.length > ENDS_MAX || parseTemplate(l).issues.length || parseTemplate(r).issues.length) return 'invalidPayload';
      return null;
    }
    if (s.stage === 'mirrorClue') {
      if (!s.mirror?.psychics.includes(playerId)) return 'notYourTurn';
      const c = (payload as { clue?: unknown } | null)?.clue;
      return typeof c === 'string' && c.trim().length >= 1 && c.trim().length <= CLUE_MAX ? null : 'invalidPayload';
    }
    return 'wrongPhase';
  },

  onPhaseEnd(s, input, ctx) {
    if (s.stage === 'warmup') {
      const picks: Record<string, number> = {};
      for (const e of input.entries) {
        const v = (e.payload as { pos?: number }).pos;
        if (typeof v === 'number') picks[e.playerId] = round1(Math.max(0, Math.min(100, v)));
      }
      return { ok: true, state: resolveWarmup({ ...s, warm: { ...s.warm!, picks } }, ctx) };
    }
    if (s.stage === 'writing') {
      const entry = input.entries.find((e) => e.playerId === s.psychic);
      const spec = entry ? customEnds(entry.payload, s, ctx) : null;
      // nothing usable written → back to the spectrum options (same psychic; Herd/CAH convention)
      if (!spec) return { ok: true, state: drawOptions({ ...s, stage: 'choosing' }, ctx, s.optionCount) };
      return { ok: true, state: { ...s, stage: 'spin', spectrum: spec } };
    }
    if (s.stage === 'clue') return { ok: true, state: { ...s, stage: 'dial', needle: 50, holder: null } };
    if (s.stage === 'dial') return { ok: true, state: { ...s, stage: s.bonus ? 'leftright' : 'awaitReveal', holder: null } }; // time out → locked where it is
    if (s.stage === 'mirrorClue') {
      const m = s.mirror!;
      const clues: [string | null, string | null] = [...m.clues] as [string | null, string | null];
      for (const e of input.entries) {
        const t = m.psychics.indexOf(e.playerId);
        if (t === 0 || t === 1) clues[t] = String((e.payload as { clue: string }).clue).trim().slice(0, CLUE_MAX);
      }
      return { ok: true, state: { ...s, stage: 'mirrorDial', mirror: { ...m, clues } } };
    }
    if (s.stage === 'mirrorDial') return { ok: true, state: mirrorResolve(s, ctx) };
    return { ok: false, code: 'wrongPhase' };
  },

  onNext(s, ctx) {
    if (s.stage === 'intro') {
      // the opener: an eligible prepared warm-up (never one the admin taking part has seen)
      if (!s.deck || !ctx.content) {
        const warm = { drawId: null, left: 'Cold', right: 'Hot', dir: 'ltr' as const, leftAr: null, rightAr: null, clue: 'Warm-up', clueAr: null, target: 50, picks: {}, closest: null, starterTeam: null, firstPsychics: [null, null] as [null, null], coin: false };
        return { ok: true, state: { ...s, stage: 'warmup', warm } };
      }
      const r = drawCards(ctx.content, s.deck, { cardTypes: ['warmup'], count: 1, role: 'warmup', ...(s.admin && s.players.includes(s.admin) ? { unseenBy: [s.admin] } : {}) }, ctx.rng);
      if (!r.ok) return { ok: true, state: { ...s, exhausted: true } };
      const rec = r.draws[0]!;
      const deck = pickDraw(ctx.content, r.state, rec.drawId) ?? r.state;
      const warm = {
        drawId: rec.drawId,
        left: rec.display.leftEnd ?? '',
        right: rec.display.rightEnd ?? '',
        dir: rec.display.dir,
        leftAr: rec.display.translationAr?.leftEnd ?? null,
        rightAr: rec.display.translationAr?.rightEnd ?? null,
        clue: rec.display.clue ?? '',
        clueAr: rec.display.translationAr?.clue ?? null,
        target: Number(rec.secrets.targetPercent ?? 50),
        picks: {},
        closest: null,
        starterTeam: null,
        firstPsychics: [null, null] as [null, null],
        coin: false,
      };
      return { ok: true, state: { ...s, deck, stage: 'warmup', warm, exhausted: false } };
    }
    if (s.stage === 'warmReveal') return { ok: true, state: startTurn({ ...s, turn: 1 }, s.warm?.starterTeam ?? 0, ctx) };
    if (s.stage === 'clue') return { ok: true, state: { ...s, stage: 'dial', needle: 50, holder: null } }; // Clue given ✓
    if (s.stage === 'result') return { ok: true, state: afterResult(s, ctx) };
    if (s.stage === 'mirrorReveal') return { ok: true, state: { ...s, winnerTeam: s.mirror?.winner ?? null } };
    return { ok: false, code: 'wrongPhase' };
  },

  handleAction(s, playerId, action, ctx) {
    const a = (action ?? {}) as { type?: unknown; drawId?: unknown; pos?: unknown; side?: unknown };
    const t = teamOf(s, playerId);
    const pos = typeof a.pos === 'number' && Number.isFinite(a.pos) ? round1(Math.max(0, Math.min(100, a.pos))) : null;
    switch (a.type) {
      case 'pick': {
        if (s.stage !== 'choosing') return { ok: false, code: 'wrongPhase' };
        if (playerId !== s.psychic) return { ok: false, code: 'notYourTurn' };
        if (typeof a.drawId !== 'string' || !s.offers.includes(a.drawId) || !s.deck || !ctx.content) return { ok: false, code: 'invalidPayload' };
        let deck = pickDraw(ctx.content, s.deck, a.drawId);
        if (!deck) return { ok: false, code: 'stalePhase' };
        for (const id of s.offers) if (id !== a.drawId) deck = releaseDraw(deck, id) ?? deck; // unpicked options stay unseen
        const spectrum = spectrumFromDraw(deck, a.drawId);
        if (!spectrum) return { ok: false, code: 'stalePhase' };
        return { ok: true, state: { ...s, deck, offers: [], spectrum, stage: 'spin' } };
      }
      case 'write': {
        if (s.stage !== 'choosing') return { ok: false, code: 'wrongPhase' };
        if (playerId !== s.psychic) return { ok: false, code: 'notYourTurn' };
        let deck = s.deck;
        for (const id of s.offers) deck = deck ? (releaseDraw(deck, id) ?? deck) : deck;
        return { ok: true, state: { ...s, deck, offers: [], stage: 'writing' } };
      }
      case 'spin': {
        // WL-MOTION-02: Spin starts the wheel (phone + projector); the target is generated only at Stop
        if (s.stage !== 'spin' || s.spinning) return { ok: false, code: 'wrongPhase' };
        if (playerId !== s.psychic) return { ok: false, code: 'notYourTurn' };
        return { ok: true, state: { ...s, spinning: true } };
      }
      case 'stop': {
        if (s.stage !== 'spin' || !s.spinning) return { ok: false, code: 'wrongPhase' };
        if (playerId !== s.psychic) return { ok: false, code: 'notYourTurn' };
        return { ok: true, state: { ...s, spinning: false, stage: 'clue', target: randomTarget(ctx.rng) } }; // one spin, no re-spin
      }
      case 'claim': {
        // dial: first valid tap wins (any teammate except the psychic); mirror: each team's own holder
        if (s.stage === 'dial') {
          if (t !== s.active || playerId === s.psychic) return { ok: false, code: 'notYourTurn' };
          if (s.holder && s.holder !== playerId && s.players.includes(s.holder)) return { ok: false, code: 'alreadyTaken' };
          return { ok: true, state: { ...s, holder: playerId } };
        }
        if (s.stage === 'mirrorDial' && t !== null) {
          const m = s.mirror!;
          if (playerId === m.psychics[t] || m.locked[t]) return { ok: false, code: 'notYourTurn' };
          const h = m.holders[t];
          if (h && h !== playerId && s.players.includes(h)) return { ok: false, code: 'alreadyTaken' };
          const holders = [...m.holders] as [string | null, string | null];
          holders[t] = playerId;
          return { ok: true, state: { ...s, mirror: { ...m, holders } } };
        }
        return { ok: false, code: 'wrongPhase' };
      }
      case 'release': {
        if (s.stage === 'dial' && s.holder === playerId) return { ok: true, state: { ...s, holder: null } };
        if (s.stage === 'mirrorDial' && t !== null && s.mirror!.holders[t] === playerId) {
          const holders = [...s.mirror!.holders] as [string | null, string | null];
          holders[t] = null;
          return { ok: true, state: { ...s, mirror: { ...s.mirror!, holders } } };
        }
        return { ok: false, code: 'notYourTurn' };
      }
      case 'move': {
        if (pos === null) return { ok: false, code: 'invalidPayload' };
        if (s.stage === 'dial') {
          if (s.holder !== playerId) return { ok: false, code: 'notYourTurn' };
          return { ok: true, state: { ...s, needle: pos } };
        }
        if (s.stage === 'mirrorDial' && t !== null && s.mirror!.holders[t] === playerId && !s.mirror!.locked[t]) {
          const needles = [...s.mirror!.needles] as [number, number];
          needles[t] = pos;
          return { ok: true, state: { ...s, mirror: { ...s.mirror!, needles } } };
        }
        return { ok: false, code: 'notYourTurn' };
      }
      case 'lock': {
        if (s.stage === 'dial') {
          if (s.holder !== playerId) return { ok: false, code: 'notYourTurn' };
          const needle = pos ?? s.needle;
          return { ok: true, state: { ...s, needle, holder: null, stage: s.bonus ? 'leftright' : 'awaitReveal' } };
        }
        if (s.stage === 'mirrorDial' && t !== null && s.mirror!.holders[t] === playerId && !s.mirror!.locked[t]) {
          const m = s.mirror!;
          const needles = [...m.needles] as [number, number];
          if (pos !== null) needles[t] = pos;
          const locked = [...m.locked] as [boolean, boolean];
          locked[t] = true;
          const next: WaveState = { ...s, mirror: { ...m, needles, locked } };
          return { ok: true, state: locked[0] && locked[1] ? mirrorResolve(next, ctx) : next };
        }
        return { ok: false, code: 'wrongPhase' };
      }
      case 'side': {
        if (s.stage !== 'leftright') return { ok: false, code: 'wrongPhase' };
        if (t !== other(s.active)) return { ok: false, code: 'notYourTurn' };
        if (a.side !== 'left' && a.side !== 'right') return { ok: false, code: 'invalidPayload' };
        return { ok: true, state: { ...s, side: { side: a.side, by: playerId }, stage: 'awaitReveal' } }; // first valid tap wins
      }
      case 'reveal': {
        if (s.stage !== 'awaitReveal') return { ok: false, code: 'wrongPhase' };
        if (playerId !== s.psychic) return { ok: false, code: 'notYourTurn' };
        return { ok: true, ...scoreTurn(s, ctx) };
      }
      case 'claimPsychic': {
        if (s.stage !== 'mirrorIntro' || t === null) return { ok: false, code: 'wrongPhase' };
        const m = s.mirror!;
        if (m.psychics[t] && s.players.includes(m.psychics[t]!)) return { ok: false, code: 'alreadyTaken' };
        const psychics = [...m.psychics] as [string | null, string | null];
        psychics[t] = playerId;
        const both = psychics.every((p) => p && s.players.includes(p));
        return { ok: true, state: { ...s, mirror: { ...m, psychics }, stage: both ? 'mirrorClue' : 'mirrorIntro' } };
      }
    }
    return { ok: false, code: 'invalidPayload' };
  },

  onPlayerLeft(s, playerId, mode, ctx) {
    if (mode === 'timeoutRules') return s;
    const players = s.players.filter((p) => p !== playerId);
    let next: WaveState = { ...s, players };
    const t = teamOf(s, playerId);
    // a team without anyone left → the other team wins (provisional WL-6)
    if (t !== null && !live(next, t).length) return { ...next, winnerTeam: other(t) };
    if (next.holder === playerId) next = { ...next, holder: null };
    if (next.mirror) {
      const m = next.mirror;
      const holders = m.holders.map((h) => (h === playerId ? null : h)) as [string | null, string | null];
      const psychics = m.psychics.map((p) => (p === playerId ? null : p)) as [string | null, string | null];
      next = { ...next, mirror: { ...m, holders, psychics } };
      if (s.stage === 'mirrorClue' && t !== null && m.psychics[t] === playerId) next = { ...next, stage: 'mirrorIntro' }; // the team claims a new psychic
    }
    if (s.psychic === playerId && ['choosing', 'writing', 'spin', 'clue', 'dial', 'leftright', 'awaitReveal'].includes(s.stage)) {
      // the psychic left an unfinished turn → it is thrown away (nobody scores); the same team's next psychic plays
      let deck = next.deck;
      for (const id of s.offers) deck = deck ? (releaseDraw(deck, id) ?? deck) : deck;
      return startTurn({ ...next, deck, skips: s.skips + 1 }, s.active, ctx);
    }
    return next;
  },

  skipRound(s, ctx) {
    // ⚙️ Skip: an unfinished turn is thrown away (nobody scores) and the SAME team's next psychic plays; a
    // completed result moves on exactly once; the warm-up / mirror stages cannot be skipped partially.
    if (s.stage === 'intro' || s.stage === 'warmReveal') return s.stage === 'intro' ? s : startTurn({ ...s, turn: 1 }, s.warm?.starterTeam ?? 0, ctx);
    if (s.stage === 'warmup') return resolveWarmup(s, ctx);
    if (s.stage === 'result') return afterResult(s, ctx);
    if (s.stage.startsWith('mirror')) return s.stage === 'mirrorReveal' ? { ...s, winnerTeam: s.mirror?.winner ?? null } : mirrorStart(s, ctx);
    let deck = s.deck;
    for (const id of s.offers) deck = deck ? (releaseDraw(deck, id) ?? deck) : deck;
    return startTurn({ ...s, deck, skips: s.skips + 1 }, s.active, ctx);
  },

  contentExhausted: (s) => s.exhausted,
  deck: (s) => s.deck,
  scoreKeys: () => ['t1', 't2'],
  membersOf: (s, key) => (key === 't1' ? live(s, 0) : key === 't2' ? live(s, 1) : []),
  checkWinner(s, scores) {
    if (s.winnerTeam !== null) return { kind: 'winners', winners: live(s, s.winnerTeam) };
    if (s.stage.startsWith('mirror')) return { kind: 'none' };
    const a = scores.t1 ?? 0;
    const b = scores.t2 ?? 0;
    if (Math.max(a, b) < s.target10 || a === b) return { kind: 'none' }; // equal at/over the target → mirror round
    return { kind: 'winners', winners: live(s, a > b ? 0 : 1) };
  },
  teamName(s, winners) {
    const t = winners.length ? teamOf(s, winners[0]!) : null;
    return t === null ? null : s.teams[t].name;
  },

  projectorView(s, scores) {
    const reveal = s.stage === 'result';
    const showSpectrum = s.spectrum && !['choosing', 'writing'].includes(s.stage);
    const m = s.mirror;
    const mReveal = s.stage === 'mirrorReveal';
    return {
      wavelength: true,
      stage: s.stage,
      spinning: s.stage === 'spin' && !!s.spinning,
      turn: s.turn,
      teams: s.teams.map((t, i) => ({ key: i === 0 ? 't1' : 't2', name: t.name, members: live(s, i as 0 | 1), score: scores[i === 0 ? 't1' : 't2'] ?? 0 })),
      active: s.active,
      psychic: s.psychic,
      nextPsychic: null,
      holder: s.holder,
      players: s.players,
      settings: { target: s.target10, bonus: s.bonus, showExample: s.showExample, options: s.optionCount, finalHold: s.finalHold ?? 6 },
      spectrum: showSpectrum ? { left: s.spectrum!.left, right: s.spectrum!.right, dir: s.spectrum!.dir } : null,
      // the live needle is public in a normal turn (it moves on the projector while the team argues)
      needle: ['dial', 'leftright', 'awaitReveal', 'result'].includes(s.stage) ? s.needle : null,
      spun: s.target !== null,
      target: reveal ? s.target : null,
      zone: reveal ? s.zone : null,
      points: reveal ? s.points : null,
      side: s.side,
      warm: s.warm && (s.stage === 'warmup' || s.stage === 'warmReveal')
        ? {
            left: s.warm.left,
            right: s.warm.right,
            dir: s.warm.dir,
            clue: s.warm.clue,
            locked: s.stage === 'warmup' ? [] : Object.keys(s.warm.picks),
            picks: s.stage === 'warmReveal' ? s.warm.picks : null,
            target: s.stage === 'warmReveal' ? s.warm.target : null,
            closest: s.stage === 'warmReveal' ? s.warm.closest : null,
            starterTeam: s.stage === 'warmReveal' ? s.warm.starterTeam : null,
            firstPsychics: s.stage === 'warmReveal' ? s.warm.firstPsychics : null,
            coin: s.stage === 'warmReveal' ? s.warm.coin : false,
          }
        : null,
      mirror: m
        ? {
            spectrum: { left: m.spectrum.left, right: m.spectrum.right, dir: m.spectrum.dir },
            psychics: m.psychics,
            holders: m.holders,
            locked: m.locked,
            // hidden until the reveal: target, both needles, both clues
            target: mReveal ? m.target : null,
            needles: mReveal ? m.needles : null,
            clues: mReveal ? m.clues : null,
            winner: mReveal ? m.winner : null,
            coin: mReveal ? m.coin : false,
          }
        : null,
      log: s.log,
      scores,
      finalScores: scores,
    };
  },

  playerView(s, me) {
    const t = teamOf(s, me);
    const isPsychic = s.psychic === me;
    const deck = s.deck;
    const m = s.mirror;
    const reveal = s.stage === 'result';
    const myMirrorPsychic = m && t !== null && m.psychics[t] === me;
    return {
      wavelength: true,
      stage: s.stage,
      spinning: s.stage === 'spin' && !!s.spinning,
      turn: s.turn,
      teams: s.teams.map((x, i) => ({ key: i === 0 ? 't1' : 't2', name: x.name, members: live(s, i as 0 | 1) })),
      myTeam: t,
      active: s.active,
      psychic: s.psychic,
      isPsychic,
      holder: s.holder,
      isHolder: s.holder === me,
      players: s.players,
      settings: { target: s.target10, bonus: s.bonus, showExample: s.showExample, options: s.optionCount, finalHold: s.finalHold ?? 6 },
      // psychic-only: the spectrum options while choosing
      options:
        isPsychic && s.stage === 'choosing' && deck
          ? s.offers.map((id) => deck.draws[id]).filter(Boolean).map((r) => ({ drawId: r!.drawId, left: r!.display.leftEnd ?? '', right: r!.display.rightEnd ?? '', dir: r!.display.dir, leftAr: r!.display.translationAr?.leftEnd ?? null, rightAr: r!.display.translationAr?.rightEnd ?? null }))
          : [],
      spectrum: s.spectrum && !['choosing', 'writing'].includes(s.stage) ? s.spectrum : null,
      // the target: ONLY the psychic's phone from the spin until the reveal; everyone at the reveal
      target: (isPsychic && s.target !== null) || reveal ? s.target : null,
      needle: ['dial', 'leftright', 'awaitReveal', 'result'].includes(s.stage) ? s.needle : null,
      side: s.side,
      zone: reveal ? s.zone : null,
      points: reveal ? s.points : null,
      warm: s.warm && (s.stage === 'warmup' || s.stage === 'warmReveal')
        ? {
            left: s.warm.left,
            right: s.warm.right,
            dir: s.warm.dir,
            leftAr: s.warm.leftAr,
            rightAr: s.warm.rightAr,
            clue: s.warm.clue,
            clueAr: s.warm.clueAr,
            myPick: s.warm.picks[me] ?? null,
            target: s.stage === 'warmReveal' ? s.warm.target : null,
            closest: s.stage === 'warmReveal' ? s.warm.closest : null,
            starterTeam: s.stage === 'warmReveal' ? s.warm.starterTeam : null,
            firstPsychics: s.stage === 'warmReveal' ? s.warm.firstPsychics : null,
          }
        : null,
      mirror: m
        ? {
            spectrum: m.spectrum,
            psychics: m.psychics,
            amPsychic: !!myMirrorPsychic,
            // both psychics see the same target; teammates see only THEIR team's clue and needle
            target: myMirrorPsychic || s.stage === 'mirrorReveal' ? m.target : null,
            myClue: t !== null ? m.clues[t] : null,
            myHolder: t !== null ? m.holders[t] : null,
            myNeedle: t !== null && s.stage !== 'mirrorReveal' ? m.needles[t] : null,
            myLocked: t !== null ? m.locked[t] : false,
            otherLocked: t !== null ? m.locked[other(t)] : false,
            needles: s.stage === 'mirrorReveal' ? m.needles : null,
            clues: s.stage === 'mirrorReveal' ? m.clues : null,
            winner: s.stage === 'mirrorReveal' ? m.winner : null,
          }
        : null,
      // own turns as psychic (recap): spectrum ends + zone points (clues are spoken, not stored)
      myTurns: s.log.filter((l) => l.psychic === me).map((l) => ({ turn: l.turn, left: l.left, right: l.right, zone: l.zone })),
      mySide: s.log.filter((l) => l.sideBy === me).map((l) => ({ turn: l.turn, point: l.sidePoint })),
    };
  },
};
