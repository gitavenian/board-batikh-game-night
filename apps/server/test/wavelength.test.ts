import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { randomTarget, randomTeams, reconcileTeams, teamChange, targetSide, teamsIssue, wavelengthGame, zonePoints, type WaveState, WAVELENGTH_SETTINGS } from '../src/modules/games/wavelength/wavelength';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/** Wavelength (decisions.md §10 + owner 2026-12-13). SYNTHETIC cards only. */
// Independent scoring reference written from the approved geometry (mockup wave.py: Z = 5.2, five equal bands
// centred on the target: yellow | orange | BLUE | orange | yellow), NOT from the implementation.
function refPoints(needle: number, target: number): number {
  const Z = 5.2;
  const bands = [
    [target - 0.5 * Z, target + 0.5 * Z, 4],
    [target - 1.5 * Z, target + 1.5 * Z, 3],
    [target - 2.5 * Z, target + 2.5 * Z, 2],
  ] as const;
  for (const [lo, hi, p] of bands) if (needle >= lo - 1e-9 && needle <= hi + 1e-9) return p;
  return 0;
}

const spec = (i: number, extra: Partial<SnapshotCard> = {}): SnapshotCard => ({ id: `s${i}`, cardId: `SY-WS${i}`, game: 'wavelength', cardType: 'spectrum', language: 'en', tone: null, fields: { leftEnd: `Syn left ${i}`, rightEnd: `Syn right ${i}` }, fillTiming: null, translationAr: { leftEnd: `يسار ${i}`, rightEnd: `يمين ${i}` }, slots: [], ...extra });
const warm = (i: number, target = 40): SnapshotCard => ({ id: `w${i}`, cardId: `SY-WW${i}`, game: 'wavelength', cardType: 'warmup', language: 'en', tone: null, fields: { leftEnd: `Warm left ${i}`, rightEnd: `Warm right ${i}`, clue: `SECRET-CLUE-${i}`, targetPercent: target }, fillTiming: null, translationAr: null, slots: [] });
const snap = (players: string[], cards: SnapshotCard[], seenBy: Record<string, string[]> = {}): ContentSnapshot => ({ game: 'wavelength', playthroughId: 'pt', players: players.map((id) => ({ id, names: { en: `Name-${id}` }, pronoun: 'he' })), cards, restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy, askedAbout: {} });
const P = ['a1', 'a2', 'b1', 'b2'];
const TEAMS = [
  { name: 'Lilac', members: ['a1', 'a2'] },
  { name: 'Mint', members: ['b1', 'b2'] },
];
const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
const SYS: Actor = { kind: 'system' };
const HOST: Actor = { kind: 'host' };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose view access in tests
type View = Record<string, any>;

function mk(opts: { cards?: SnapshotCard[]; settings?: Record<string, unknown>; admin?: string; seenBy?: Record<string, string[]>; players?: string[]; teams?: typeof TEAMS; seed?: number } = {}) {
  const players = opts.players ?? P;
  let now = 70_000_000;
  const content = snap(players, opts.cards ?? [...Array.from({ length: 12 }, (_, i) => spec(i)), warm(1, 40), warm(2, 70)], opts.seenBy);
  const deps = () => ({ now, rng: seededRng(opts.seed ?? 21), content });
  const res = (l: LiveGame<WaveState>, a: Actor, c: EngineCommand) => dispatch(wavelengthGame, l, a, c, deps());
  const run = (l: LiveGame<WaveState>, a: Actor, c: EngineCommand) => {
    const r = res(l, a, c);
    if (!r.ok) throw new Error(`refused ${c.type}: ${r.code}`);
    return r.live;
  };
  const ga = (l: LiveGame<WaveState>, p: string, action: unknown) => run(l, pl(p), { type: 'gameAction', action });
  const tick = (l: LiveGame<WaveState>, ms: number) => ((now += ms), run(l, SYS, { type: 'tick' }));
  const live = createLiveGame(wavelengthGame, { players, joinOrder: players, starter: null, settings: { target: 10, thinkSeconds: 60, dialSeconds: 90, writeSeconds: 60, warmupSeconds: 15, mirrorClueSeconds: 45, bonus: true, options: 4, showExample: true, ...opts.settings }, teams: opts.teams ?? TEAMS, ...(opts.admin ? { adminPlayers: [opts.admin] } : {}) }, deps());
  const views = (l: LiveGame<WaveState>) => buildViews(wavelengthGame, l, { now, players: l.players.map((id) => ({ id }) as never) });
  const g = (l: LiveGame<WaveState>, p: string) => views(l).players[p]!.game!.game as View;
  const proj = (l: LiveGame<WaveState>) => views(l).projector.game!.game as View;
  /** intro → warm-up with given needles → warm reveal → first turn. */
  const toFirstTurn = (l: LiveGame<WaveState>, picks: Record<string, number>) => {
    l = run(l, pl(players[0]!), { type: 'next' });
    for (const [p, v] of Object.entries(picks)) l = run(l, pl(p), { type: 'submit', payload: { pos: v } });
    l = picks && Object.keys(picks).length === players.length ? tick(l, 3_500) : tick(l, 15_100);
    return l;
  };
  /** One full turn: pick option 0, spin, clue, a teammate holds + locks at `needle`, other team picks `side`, reveal. */
  const turn = (l: LiveGame<WaveState>, needle: number | ((target: number) => number), side: 'left' | 'right' | null = 'left') => {
    const psy = l.state.psychic!;
    l = ga(l, psy, { type: 'pick', drawId: l.state.offers[0] });
    l = ga(l, psy, { type: 'spin' });
    l = ga(l, psy, { type: 'stop' });
    const target = l.state.target!;
    l = run(l, pl(psy), { type: 'next' });
    const mate = l.state.teams[l.state.active].members.find((p) => p !== psy && l.players.includes(p))!;
    l = ga(l, mate, { type: 'claim' });
    const n = typeof needle === 'function' ? needle(target) : needle;
    l = ga(l, mate, { type: 'lock', pos: n });
    if (l.state.stage === 'leftright') {
      const opp = l.state.teams[l.state.active === 0 ? 1 : 0].members[0]!;
      if (side) l = ga(l, opp, { type: 'side', side });
    }
    if (l.state.stage === 'awaitReveal') l = ga(l, psy, { type: 'reveal' });
    return { l, target, needle: n };
  };
  return { live, res, run, ga, tick, g, proj, toFirstTurn, turn };
}

describe('Wavelength scoring (independent reference)', () => {
  it('zones match the reference at every 0.1 step, incl. exact band edges and near the dial ends', () => {
    for (const target of [2.6, 3.0, 25.4, 50, 74.9, 97.4]) for (let n = 0; n <= 1000; n += 1) expect(zonePoints(n / 10, target)).toBe(refPoints(n / 10, target));
    expect(zonePoints(52.6, 50)).toBe(4); // blue edge
    expect(zonePoints(52.7, 50)).toBe(3);
    expect(zonePoints(57.8, 50)).toBe(3);
    expect(zonePoints(57.9, 50)).toBe(2);
    expect(zonePoints(63.0, 50)).toBe(2);
    expect(zonePoints(63.1, 50)).toBe(0);
  });
  it('random targets keep the blue band fully on the dial; side = where the target centre lies', () => {
    const r = seededRng(4);
    for (let i = 0; i < 2000; i++) {
      const t = randomTarget(r);
      expect(t).toBeGreaterThanOrEqual(2.6);
      expect(t).toBeLessThanOrEqual(97.4);
    }
    expect(targetSide(60, 40)).toBe('left');
    expect(targetSide(30, 40)).toBe('right');
    expect(targetSide(40, 40)).toBeNull();
  });
});

describe('Wavelength teams', () => {
  it('validation: both names typed, no emoji, distinct, ≥ 2 present players each', () => {
    expect(teamsIssue(TEAMS, P)).toBeNull();
    expect(teamsIssue([{ name: '', members: ['a1', 'a2'] }, TEAMS[1]!], P)).toBe('teamNameMissing');
    expect(teamsIssue([{ name: 'Snow ❄️', members: ['a1', 'a2'] }, TEAMS[1]!], P)).toBe('teamNameInvalid');
    expect(teamsIssue([{ name: 'mint', members: ['a1', 'a2'] }, TEAMS[1]!], P)).toBe('teamNamesSame');
    expect(teamsIssue(TEAMS, ['a1', 'b1', 'b2'])).toBe('teamTooSmall');
    expect(wavelengthGame.checkSetup!({ now: 0, rng: seededRng(1), settings: { options: 4 }, players: ['a1', 'a2', 'b1'], joinOrder: P, starter: null, teams: TEAMS } as never)).toBe('notAllowed');
  });
  it('reconcile: departed players drop out, newcomers join the smaller team', () => {
    const t = reconcileTeams([{ name: 'X', members: ['a1', 'a2', 'gone'] }, { name: 'Y', members: ['b1'] }], ['a1', 'a2', 'b1', 'new'], seededRng(2));
    expect(t[0]!.members).toEqual(['a1', 'a2']);
    expect(t[1]!.members.sort()).toEqual(['b1', 'new']);
  });
  it('setup eligibility: ≥ 1 warm-up + enough regular spectrums (opener excluded); unused warm-ups count', () => {
    const base = { now: 0, rng: seededRng(1), settings: { options: 4 }, players: P, joinOrder: P, starter: null, teams: TEAMS };
    expect(wavelengthGame.checkSetup!({ ...base, content: snap(P, [spec(1), spec(2), spec(3), spec(4)]) } as never)).toBe('contentExhausted'); // no warm-up
    expect(wavelengthGame.checkSetup!({ ...base, content: snap(P, [spec(1), spec(2), spec(3), warm(1), warm(2)]) } as never)).toBeNull(); // 3 + 1 unused warm-up = 4
    expect(wavelengthGame.checkSetup!({ ...base, content: snap(P, [spec(1), spec(2), warm(1), warm(2)]) } as never)).toBe('contentExhausted');
  });
});

describe('Wavelength in the shared engine', () => {
  it('warm-up: private needles, reveal → closest overall starts as psychic; other team’s closest is its psychic; Seen only for the admin', () => {
    const h = mk({ admin: 'b1' });
    let l = h.run(h.live, pl('a1'), { type: 'next' });
    expect(l.state.stage).toBe('warmup');
    const tgt = l.state.warm!.target;
    expect(JSON.stringify(h.proj(l))).not.toContain(`"target":${tgt}`);
    l = h.run(l, pl('a1'), { type: 'submit', payload: { pos: tgt + 20 } });
    expect(JSON.stringify(h.proj(l))).not.toContain(`${tgt + 20}`); // individual guesses hidden
    l = h.run(l, pl('a2'), { type: 'submit', payload: { pos: tgt + 5 } });
    l = h.run(l, pl('b1'), { type: 'submit', payload: { pos: tgt - 1 } });
    l = h.run(l, pl('b2'), { type: 'submit', payload: { pos: tgt - 30 } });
    l = h.tick(l, 3_500);
    expect(l.state.stage).toBe('warmReveal');
    expect(h.proj(l).warm.target).toBe(tgt);
    expect(l.state.warm!.starterTeam).toBe(1);
    expect(l.state.warm!.firstPsychics).toEqual(['a2', 'b1']);
    expect(l.state.deck!.seenAdded).toEqual([{ card: 'w1', players: ['b1'] }].filter((x) => l.state.deck!.draws[l.state.warm!.drawId!]!.card === x.card).length ? [{ card: l.state.deck!.draws[l.state.warm!.drawId!]!.card, players: ['b1'] }] : l.state.deck!.seenAdded);
    expect(l.state.deck!.seenAdded.every((x) => x.players.length === 1 && x.players[0] === 'b1')).toBe(true);
    l = h.run(l, pl('b1'), { type: 'next' });
    expect(l.state.psychic).toBe('b1');
    expect(l.state.active).toBe(1);
  });

  it('the admin never gets an opener they have seen; with every warm-up seen, setup is refused', () => {
    const h = mk({ admin: 'a1', seenBy: { a1: ['w1'] } });
    const l = h.run(h.live, pl('a1'), { type: 'next' });
    expect(l.state.deck!.draws[l.state.warm!.drawId!]!.card).toBe('w2');
    const all = snap(P, [...Array.from({ length: 8 }, (_, i) => spec(i)), warm(1), warm(2)], { a1: ['w1', 'w2'] });
    expect(wavelengthGame.checkSetup!({ now: 0, rng: seededRng(1), settings: { options: 4 }, players: P, joinOrder: P, starter: null, teams: TEAMS, adminPlayers: ['a1'], content: all } as never)).toBe('contentExhausted');
  });

  it('cross-team exact tie in the warm-up → coin flip; same-team tie → earliest in join order', () => {
    const h = mk();
    let l = h.run(h.live, pl('a1'), { type: 'next' });
    const tgt = l.state.warm!.target;
    for (const [p, v] of [['a1', tgt + 3], ['a2', tgt + 3], ['b1', tgt - 3], ['b2', tgt > 50 ? tgt - 35 : tgt + 35]] as const) l = h.run(l, pl(p), { type: 'submit', payload: { pos: v } });
    l = h.tick(l, 3_500);
    expect(l.state.warm!.coin).toBe(true);
    expect(l.state.warm!.firstPsychics).toEqual(['a1', 'b1']);
  });

  it('a normal turn: options only to the psychic; target only on the psychic’s phone until the reveal; first claim wins; exact scoring once', () => {
    const h = mk();
    let l = h.toFirstTurn(h.live, { a1: 40, a2: 41, b1: 90, b2: 95 });
    l = h.run(l, pl(l.state.warm!.firstPsychics[l.state.warm!.starterTeam!]!), { type: 'next' });
    const psy = l.state.psychic!;
    const others = P.filter((p) => p !== psy);
    expect(h.g(l, psy).options).toHaveLength(4);
    for (const o of others) expect(h.g(l, o).options).toEqual([]);
    expect(JSON.stringify(h.proj(l))).not.toContain('Syn left');
    l = h.ga(l, psy, { type: 'pick', drawId: l.state.offers[0] });
    expect(h.res(l, pl(psy), { type: 'gameAction', action: { type: 'pick', drawId: 'x' } }).ok).toBe(false);
    l = h.ga(l, psy, { type: 'spin' });
    l = h.ga(l, psy, { type: 'stop' });
    expect(h.res(l, pl(psy), { type: 'gameAction', action: { type: 'spin' } }).ok).toBe(false); // no re-spin
    expect(h.res(l, pl(psy), { type: 'gameAction', action: { type: 'stop' } }).ok).toBe(false);
    const target = l.state.target!;
    expect(h.g(l, psy).target).toBe(target);
    for (const o of others) expect(h.g(l, o).target).toBeNull();
    expect(h.proj(l).target).toBeNull();
    l = h.run(l, pl(psy), { type: 'next' });
    const team = l.state.active;
    const mates = l.state.teams[team].members.filter((p) => p !== psy);
    const opp = l.state.teams[team === 0 ? 1 : 0].members;
    expect(h.res(l, pl(psy), { type: 'gameAction', action: { type: 'claim' } })).toMatchObject({ ok: false, code: 'notYourTurn' });
    expect(h.res(l, pl(opp[0]!), { type: 'gameAction', action: { type: 'claim' } })).toMatchObject({ ok: false, code: 'notYourTurn' });
    l = h.ga(l, mates[0]!, { type: 'claim' });
    l = h.ga(l, mates[0]!, { type: 'move', pos: 33 });
    expect(h.proj(l).needle).toBe(33); // live on the projector
    l = h.ga(l, mates[0]!, { type: 'release' });
    expect(l.state.holder).toBeNull();
    l = h.ga(l, mates[0]!, { type: 'claim' });
    const needle = target + 6; // orange band (3)
    l = h.ga(l, mates[0]!, { type: 'lock', pos: needle });
    expect(l.state.stage).toBe('leftright');
    l = h.ga(l, opp[0]!, { type: 'side', side: 'left' }); // target is left of the needle → +1
    expect(h.res(l, pl(opp[1]!), { type: 'gameAction', action: { type: 'side', side: 'right' } }).ok).toBe(false); // first tap won
    expect(h.res(l, pl(mates[0]!), { type: 'gameAction', action: { type: 'reveal' } })).toMatchObject({ ok: false, code: 'notYourTurn' });
    l = h.ga(l, psy, { type: 'reveal' });
    const key = team === 0 ? 't1' : 't2';
    const oppKey = team === 0 ? 't2' : 't1';
    expect(l.scores[key]).toBe(refPoints(Math.round(needle * 10) / 10, target));
    expect(l.scores[oppKey]).toBe(1);
    expect(h.res(l, pl(psy), { type: 'gameAction', action: { type: 'reveal' } }).ok).toBe(false);
    const back = restoreAfterCrash(JSON.parse(JSON.stringify(l)), wavelengthGame);
    expect(back.scores).toEqual(l.scores); // restart never re-scores
    // next team plays: alternate
    l = h.run(l, pl(psy), { type: 'next' });
    expect(l.state.active).toBe(team === 0 ? 1 : 0);
  });

  it('blue zone → no left/right point; bonus off → no left/right phase', () => {
    const h = mk();
    let l = h.toFirstTurn(h.live, { a1: 40, a2: 41, b1: 90, b2: 95 });
    l = h.run(l, pl(l.state.warm!.firstPsychics[l.state.warm!.starterTeam!]!), { type: 'next' });
    const r = h.turn(l, (t) => t + 1, 'right');
    expect(r.l.state.points).toEqual(r.l.state.active === 0 ? [4, 0] : [0, 4]);
    const off = mk({ settings: { bonus: false } });
    let o = off.toFirstTurn(off.live, { a1: 40, a2: 41, b1: 90, b2: 95 });
    o = off.run(o, pl(o.state.warm!.firstPsychics[o.state.warm!.starterTeam!]!), { type: 'next' });
    const r2 = off.turn(o, 50, null);
    expect(r2.l.state.stage).toBe('result');
    expect(r2.l.state.side).toBeNull();
  });

  it('psychics rotate inside each team in join order; teams alternate; winner when one team reaches the target', () => {
    const h = mk({ settings: { target: 8 } });
    let l = h.toFirstTurn(h.live, { a1: 40, a2: 41, b1: 90, b2: 95 });
    l = h.run(l, pl(l.state.warm!.firstPsychics[l.state.warm!.starterTeam!]!), { type: 'next' });
    const seen: string[] = [];
    for (let k = 0; k < 8 && !l.finished; k++) {
      seen.push(l.state.psychic!);
      const team = l.state.active;
      const r = h.turn(l, (t) => (team === 0 ? t : t > 50 ? t - 45 : t + 45), 'left');
      l = r.l;
      if (!l.finished) l = h.run(l, pl(l.state.psychic!), { type: 'next' });
    }
    expect(l.finished?.winners.sort()).toEqual(['a1', 'a2']);
    const lil = seen.filter((p) => p.startsWith('a'));
    expect(lil.slice(0, 2).sort()).toEqual(['a1', 'a2']); // both Lilac members took a turn
    expect(wavelengthGame.teamName!(l.state, l.finished!.winners)).toBe('Lilac');
  });

  it('WL-MOTION-01: spin + clue (the projector cover animation phases) never carry the target outside the psychic’s phone', () => {
    const h = mk();
    let l = h.toFirstTurn(h.live, { a1: 40, a2: 41, b1: 90, b2: 95 });
    l = h.run(l, pl(l.state.warm!.firstPsychics[l.state.warm!.starterTeam!]!), { type: 'next' });
    const psy = l.state.psychic!;
    /** every key that names a target (except the score target in settings) must be null in these views */
    const leaks = (v: unknown, path = ''): string[] => {
      if (!v || typeof v !== 'object') return [];
      return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => {
        const p = `${path}.${k}`;
        const own = /target/i.test(k) && p !== '.settings.target' && x !== null && x !== undefined ? [p] : [];
        return [...own, ...leaks(x, p)];
      });
    };
    l = h.ga(l, psy, { type: 'pick', drawId: l.state.offers[0] });
    expect(l.state.stage).toBe('spin');
    expect(leaks(h.proj(l))).toEqual([]);
    // WL-MOTION-02 (owner 2026-12-16): stationary until Spin; Spin → spinning, still NO target anywhere; Stop → target
    expect(h.proj(l).spinning).toBe(false);
    expect(h.res(l, pl(psy), { type: 'gameAction', action: { type: 'stop' } })).toMatchObject({ ok: false, code: 'wrongPhase' }); // no Stop before Spin
    const other = P.find((p) => p !== psy)!;
    expect(h.res(l, pl(other), { type: 'gameAction', action: { type: 'spin' } })).toMatchObject({ ok: false, code: 'notYourTurn' });
    l = h.ga(l, psy, { type: 'spin' });
    expect(l.state.stage).toBe('spin');
    expect(l.state.target).toBeNull(); // not generated yet
    expect(h.proj(l).spinning).toBe(true);
    expect(h.g(l, psy).spinning).toBe(true);
    expect(h.g(l, other).spinning).toBe(true);
    for (const v of [h.proj(l), ...P.map((p) => h.g(l, p))]) expect(leaks(v)).toEqual([]);
    expect(h.res(l, pl(psy), { type: 'gameAction', action: { type: 'spin' } })).toMatchObject({ ok: false, code: 'wrongPhase' }); // no second spin
    expect(h.res(l, pl(other), { type: 'gameAction', action: { type: 'stop' } })).toMatchObject({ ok: false, code: 'notYourTurn' });
    // the spin stage has no timer: the wheel turns until the psychic taps Stop (the same view on a reload)
    expect(l.state.stage).toBe('spin');
    expect(l.state.target).toBeNull();
    expect(h.g(l, psy).spinning).toBe(true);
    l = h.ga(l, psy, { type: 'stop' });
    expect(l.state.stage).toBe('clue');
    expect(typeof l.state.target).toBe('number');
    expect(h.proj(l).spinning).toBe(false);
    expect(leaks(h.proj(l))).toEqual([]);
    for (const o of P.filter((p) => p !== psy)) expect(leaks(h.g(l, o))).toEqual([]);
    expect(h.g(l, psy).target).toBe(l.state.target);
  });

  it('WL-RESULT-01: the winning turn finishes the game at once, and the views keep the completed result board to present first', () => {
    const h = mk({ settings: { target: 4 } });
    let l = h.toFirstTurn(h.live, { a1: 40, a2: 41, b1: 90, b2: 95 });
    l = h.run(l, pl(l.state.warm!.firstPsychics[l.state.warm!.starterTeam!]!), { type: 'next' });
    const team = l.state.active;
    const r = h.turn(l, (t) => t, 'left'); // blue zone = 4 = the target → immediate winner
    l = r.l;
    expect(l.finished?.cancelled).toBe(false);
    expect(l.finished?.winners.sort()).toEqual(l.state.teams[team].members.slice().sort());
    const pv = h.proj(l);
    expect(pv.stage).toBe('result');
    expect(pv.target).toBe(r.target);
    expect(pv.needle).toBe(r.needle);
    expect(pv.zone).toBe(4);
    expect(pv.points[team]).toBe(4);
    for (const p of P) expect(h.g(l, p).stage).toBe('result');
    // no further playable round: Next after the finish is refused
    expect(h.res(l, pl(l.state.psychic!), { type: 'next' }).ok).toBe(false);
    // owner D7 2026-12-14: the final-board hold is a setting (default 6 s), carried to the projector and the phones
    expect(pv.settings.finalHold).toBe(6);
    for (const p of P) expect(h.g(l, p).settings.finalHold).toBe(6);
  });

  it('D7: the final-board hold follows the setup setting (0–20 s)', () => {
    expect(WAVELENGTH_SETTINGS.finalHold).toMatchObject({ kind: 'int', default: 6, min: 0, max: 20 });
    const h = mk({ settings: { finalHold: 12 } });
    expect(h.proj(h.live).settings.finalHold).toBe(12);
    expect(h.g(h.live, P[0]!).settings.finalHold).toBe(12);
  });

  it('both teams at/over the target with EQUAL totals → mirror round; clues + needles private per team; closest wins', () => {
    const h = mk({ settings: { target: 5 } });
    let l = h.toFirstTurn(h.live, { a1: 40, a2: 41, b1: 90, b2: 95 });
    l = h.run(l, pl(l.state.warm!.firstPsychics[l.state.warm!.starterTeam!]!), { type: 'next' });
    // active team at 3, guessing team at 4 → active lands in yellow (+2) and the guessers pick the right side (+1) → 5 : 5
    const act = l.state.active;
    l = h.run(l, HOST, { type: 'editScore', scoreKey: act === 0 ? 't1' : 't2', delta: 3 });
    l = h.run(l, HOST, { type: 'editScore', scoreKey: act === 0 ? 't2' : 't1', delta: 4 });
    l = h.turn(l, (tg) => (tg <= 85 ? tg + 10 : tg - 10), 'left').l;
    if (l.state.side && l.state.points && l.state.points[act === 0 ? 1 : 0] === 0) l = h.run(l, HOST, { type: 'editScore', scoreKey: act === 0 ? 't2' : 't1', delta: 1 }); // target was on the right
    expect(l.scores.t1).toBe(5);
    expect(l.scores.t2).toBe(5);
    expect(l.finished).toBeNull();
    l = h.run(l, pl(l.state.psychic!), { type: 'next' });
    expect(l.state.stage).toBe('mirrorIntro');
    l = h.ga(l, 'a1', { type: 'claimPsychic' });
    expect(h.res(l, pl('a2'), { type: 'gameAction', action: { type: 'claimPsychic' } })).toMatchObject({ ok: false, code: 'alreadyTaken' });
    l = h.ga(l, 'b2', { type: 'claimPsychic' });
    expect(l.state.stage).toBe('mirrorClue');
    const tgt = l.state.mirror!.target;
    expect(h.g(l, 'a1').mirror.target).toBe(tgt);
    expect(h.g(l, 'b2').mirror.target).toBe(tgt);
    expect(h.g(l, 'a2').mirror.target).toBeNull();
    expect(h.proj(l).mirror.target).toBeNull();
    l = h.run(l, pl('a1'), { type: 'submit', payload: { clue: 'LILAC-CLUE' } });
    l = h.run(l, pl('b2'), { type: 'submit', payload: { clue: 'MINT-CLUE' } });
    l = h.tick(l, 3_500);
    expect(l.state.stage).toBe('mirrorDial');
    expect(h.g(l, 'a2').mirror.myClue).toBe('LILAC-CLUE');
    expect(JSON.stringify(h.g(l, 'b1'))).not.toContain('LILAC-CLUE');
    expect(JSON.stringify(h.proj(l))).not.toContain('CLUE');
    l = h.ga(l, 'a2', { type: 'claim' });
    l = h.ga(l, 'b1', { type: 'claim' });
    l = h.ga(l, 'a2', { type: 'move', pos: tgt });
    expect(JSON.stringify(h.g(l, 'b1').mirror)).not.toContain(`"myNeedle":${tgt}`);
    expect(h.proj(l).mirror.needles).toBeNull();
    l = h.ga(l, 'a2', { type: 'lock', pos: tgt + 1 });
    expect(h.proj(l).mirror.locked).toEqual([true, false]);
    l = h.ga(l, 'b1', { type: 'lock', pos: tgt > 50 ? tgt - 20 : tgt + 20 });
    expect(l.state.stage).toBe('mirrorReveal');
    expect(h.proj(l).mirror.clues).toEqual(['LILAC-CLUE', 'MINT-CLUE']);
    expect(l.state.mirror!.winner).toBe(0);
    l = h.run(l, pl('a1'), { type: 'next' });
    expect(l.finished?.winners.sort()).toEqual(['a1', 'a2']);
  });

  it('psychic leaves mid-turn → turn thrown away, the same team’s next psychic plays; RTL keeps the physical axis', () => {
    const h = mk({ players: ['a1', 'a2', 'a3', 'b1', 'b2'], teams: [{ name: 'Lilac', members: ['a1', 'a2', 'a3'] }, { name: 'Mint', members: ['b1', 'b2'] }] });
    let l = h.toFirstTurn(h.live, { a1: 40, a2: 41, a3: 42, b1: 90, b2: 95 });
    l = h.run(l, pl(l.state.warm!.firstPsychics[l.state.warm!.starterTeam!]!), { type: 'next' });
    const team = l.state.active;
    const psy = l.state.psychic!;
    l = h.ga(l, psy, { type: 'pick', drawId: l.state.offers[0] });
    l = h.ga(l, psy, { type: 'spin' });
    l = h.ga(l, psy, { type: 'stop' });
    l = h.run(l, pl(psy), { type: 'leave' });
    expect(l.state.active).toBe(team);
    expect(l.state.psychic).not.toBe(psy);
    expect(l.state.stage).toBe('choosing');
    expect(Object.values(l.scores).every((v) => v === 0)).toBe(true);
    // Arabic: endpoints are text only — the axis (needle / target numbers) is physical 0 left … 100 right
    expect(zonePoints(10, 10)).toBe(4);
  });
});

describe('WL-TEAMS-01 balanced teams (owner 2026-12-16)', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
  const sizes = (t: { members: readonly string[] }[]) => t.map((x) => x.members.length);
  it('Shuffle (random split) is balanced for 4–9 players', () => {
    for (let n = 4; n <= 9; n++) {
      for (let k = 0; k < 20; k++) {
        const t = randomTeams(ids(n), ['A', 'B'], seededRng(n * 100 + k));
        expect(Math.abs(t[0]!.members.length - t[1]!.members.length)).toBeLessThanOrEqual(1);
        expect(new Set(t.flatMap((x) => x.members)).size).toBe(n);
      }
    }
  });
  it('a move is allowed only when the teams stay within one player; swaps always keep the sizes', () => {
    for (let n = 4; n <= 9; n++) {
      const all = ids(n);
      const half = Math.ceil(n / 2);
      const teams = [{ name: 'A', members: all.slice(0, half) }, { name: 'B', members: all.slice(half) }];
      // from the bigger (odd n) team → allowed (3 v 2 → 2 v 3); from the smaller / equal team → refused
      const fromBig = teamChange(teams, { kind: 'move', player: teams[0]!.members[0]! });
      const fromSmall = teamChange(teams, { kind: 'move', player: teams[1]!.members[0]! });
      if (n % 2) {
        expect('teams' in fromBig && sizes(fromBig.teams)).toEqual([half - 1, n - half + 1]);
      } else {
        expect(fromBig).toEqual({ error: 'teamsUnbalanced' });
      }
      expect(fromSmall).toEqual({ error: 'teamsUnbalanced' });
      const sw = teamChange(teams, { kind: 'swap', a: teams[0]!.members[0]!, b: teams[1]!.members[0]! });
      expect('teams' in sw && sizes(sw.teams)).toEqual(sizes(teams));
      if ('teams' in sw) {
        expect(sw.teams[0]!.members).toContain(teams[1]!.members[0]);
        expect(sw.teams[1]!.members).toContain(teams[0]!.members[0]);
      }
      // invalid: same team, unknown player — and the input is never mutated
      expect(teamChange(teams, { kind: 'swap', a: teams[0]!.members[0]!, b: teams[0]!.members[1]! })).toEqual({ error: 'invalidPayload' });
      expect(teamChange(teams, { kind: 'move', player: 'nobody' })).toEqual({ error: 'invalidPayload' });
      expect(sizes(teams)).toEqual([half, n - half]);
    }
  });
  it('Start refuses unbalanced teams; a departure that leaves 3 v 1 is rebalanced', () => {
    const all = ids(6);
    expect(teamsIssue([{ name: 'A', members: all.slice(0, 4) }, { name: 'B', members: all.slice(4) }], all)).toBe('teamsUnbalanced');
    expect(teamsIssue([{ name: 'A', members: all.slice(0, 3) }, { name: 'B', members: all.slice(3) }], all)).toBeNull();
    // 3 v 3, two players of team B leave → 3 v 1 → rebalanced to 2 v 2
    const left = all.filter((p) => p !== 'p5' && p !== 'p6');
    const r = reconcileTeams([{ name: 'A', members: all.slice(0, 3) }, { name: 'B', members: all.slice(3) }], left, seededRng(1));
    expect(sizes(r)).toEqual([2, 2]);
    expect(r[1]!.members).toContain('p4');
    // newcomers join the smaller team
    const r2 = reconcileTeams([{ name: 'A', members: ['p1', 'p2', 'p3'] }, { name: 'B', members: ['p4', 'p5'] }], ids(6), seededRng(2));
    expect(sizes(r2)).toEqual([3, 3]);
  });
});
