import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { ALL_COORDS, distance, loadBoard, parseCoord } from '../src/modules/games/hues/board';
import { huesGame, markerPoints, scoreTurn, tiebreakRank, type HuesState } from '../src/modules/games/hues/hues';

/** Hues and Cues (decisions.md §12 + owner 2026-12-13). Synthetic board only (tests never load the original). */
describe('Hues board + scoring', () => {
  it('480 coordinates A1–P30; tests use the clearly labelled synthetic board', () => {
    expect(ALL_COORDS).toHaveLength(480);
    expect(ALL_COORDS[0]).toBe('A1');
    expect(ALL_COORDS[479]).toBe('P30');
    const b = loadBoard();
    expect(b.synthetic).toBe(true);
    expect(b.hex).toHaveLength(480);
    expect(parseCoord('Q1')).toBeNull();
    expect(parseCoord('A31')).toBeNull();
  });
  it('distance = max(|Δrow|, |Δcol|); rings 3 / 2 / 1 / 0', () => {
    expect(distance('F10', 'F10')).toBe(0);
    expect(distance('F10', 'G11')).toBe(1);
    expect(distance('F10', 'H8')).toBe(2);
    expect(distance('F10', 'I10')).toBe(3);
    expect([0, 1, 2, 3, 9].map(markerPoints)).toEqual([3, 2, 1, 0, 0]);
  });
  it('each marker separately; giver +1 per marker inside the frame (max 9); board corners count existing squares only', () => {
    const pts = scoreTurn('A1', 'g', [
      { player: 'a', coord: 'A1', round: 1 }, // exact 3
      { player: 'a', coord: 'B2', round: 2 }, // frame 2
      { player: 'b', coord: 'C3', round: 1 }, // touching 1
      { player: 'b', coord: 'D4', round: 2 }, // 0
    ]);
    expect(pts).toEqual({ a: 5, b: 1, g: 2 });
    const many = Array.from({ length: 12 }, (_, i) => ({ player: `p${i}`, coord: ['F10', 'F11', 'F9', 'E10', 'G10', 'E9', 'E11', 'G9', 'G11', 'F10', 'F10', 'F10'][i]!, round: 1 as const }));
    expect(scoreTurn('F10', 'g', many).g).toBe(9); // capped at 9
  });
});

describe('Hues module in the shared engine', () => {
  let now = 30_000_000;
  const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
  const SYS: Actor = { kind: 'system' };
  const HOST: Actor = { kind: 'host' };
  const mk = (players: string[], settings: Record<string, unknown> = {}) => {
    const deps = () => ({ now, rng: seededRng(11) });
    const res = (l: LiveGame<HuesState>, a: Actor, c: EngineCommand) => dispatch(huesGame, l, a, c, deps());
    const run = (l: LiveGame<HuesState>, a: Actor, c: EngineCommand) => {
      const r = res(l, a, c);
      if (!r.ok) throw new Error(`refused ${c.type}: ${r.code}`);
      return r.live;
    };
    const ga = (l: LiveGame<HuesState>, p: string, action: unknown) => run(l, pl(p), { type: 'gameAction', action });
    const tick = (l: LiveGame<HuesState>, ms: number) => ((now += ms), run(l, SYS, { type: 'tick' }));
    const live = createLiveGame(huesGame, { players, joinOrder: players, starter: players[0]!, settings: { rotations: 1, pickSeconds: 30, placeSeconds: 20, allowSkip: true, showExample: true, scoreboardEvery: 'never', scoreboardSeconds: 10, ...settings } }, deps());
    const views = (l: LiveGame<HuesState>) => buildViews(huesGame, l, { now, players: l.players.map((id) => ({ id }) as never) });
    const g = (l: LiveGame<HuesState>, p: string) => views(l).players[p]!.game!.game as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const proj = (l: LiveGame<HuesState>) => views(l).projector.game!.game as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    return { live, res, run, ga, tick, g, proj };
  };
  /** One full turn: giver picks options[0]; everyone places at the given squares (first + second round). */
  const playTurn = (h: ReturnType<typeof mk>, l: LiveGame<HuesState>, at: (p: string, round: 1 | 2) => string, skip = false) => {
    const giver = l.state.giver;
    l = h.ga(l, giver, { type: 'pick', coord: l.state.options[0] });
    l = h.run(l, pl(giver), { type: 'next' }); // Clue given
    while (l.state.stage === 'place1') l = h.ga(l, l.state.placeOrder[l.state.placeIndex]!, { type: 'place', coord: at(l.state.placeOrder[l.state.placeIndex]!, 1) });
    if (skip) return h.ga(l, giver, { type: 'skipCue' });
    l = h.run(l, pl(giver), { type: 'next' });
    while (l.state.stage === 'place2') l = h.ga(l, l.state.placeOrder[l.state.placeIndex]!, { type: 'place', coord: at(l.state.placeOrder[l.state.placeIndex]!, 2) });
    return l;
  };

  it('order: givers in join order from the starter; placements after the giver, the second round reversed', () => {
    const P = ['a', 'b', 'c', 'd'];
    const h = mk(P);
    let l = h.run(h.live, pl('a'), { type: 'next' });
    expect(l.state.giver).toBe('a');
    l = h.ga(l, 'a', { type: 'pick', coord: l.state.options[0] });
    l = h.run(l, pl('a'), { type: 'next' });
    expect(l.state.placeOrder).toEqual(['b', 'c', 'd']);
    expect(h.res(l, pl('c'), { type: 'gameAction', action: { type: 'place', coord: 'A1' } })).toMatchObject({ ok: false, code: 'notYourTurn' });
    l = h.ga(l, 'b', { type: 'place', coord: 'A1' });
    expect(h.res(l, pl('c'), { type: 'gameAction', action: { type: 'place', coord: 'A1' } })).toMatchObject({ ok: false, code: 'notAllowed' }); // occupied
    l = h.ga(l, 'c', { type: 'place', coord: 'A2' });
    l = h.ga(l, 'd', { type: 'place', coord: 'A3' });
    expect(l.state.stage).toBe('cue2');
    l = h.run(l, pl('a'), { type: 'next' });
    expect(l.state.placeOrder).toEqual(['d', 'c', 'b']);
  });

  it('privacy: the 4 options and the target only on the giver’s phone until the reveal', () => {
    const P = ['a', 'b', 'c'];
    const h = mk(P);
    let l = h.run(h.live, pl('a'), { type: 'next' });
    const opts = l.state.options;
    expect(h.g(l, 'a').options).toEqual(opts);
    expect(h.g(l, 'b').options).toEqual([]);
    expect(JSON.stringify(h.proj(l))).not.toMatch(new RegExp(`"(${opts.join('|')})"`));
    l = h.ga(l, 'a', { type: 'pick', coord: opts[2] });
    expect(h.g(l, 'a').target).toBe(opts[2]);
    expect(h.g(l, 'b').target).toBeNull();
    expect(h.proj(l).target).toBeNull();
  });

  it('timeouts: pick → highlighted option else random of 4; placement → highlighted free square else random free', () => {
    const P = ['a', 'b', 'c'];
    const h = mk(P);
    let l = h.run(h.live, pl('a'), { type: 'next' });
    l = h.ga(l, 'a', { type: 'highlight', coord: l.state.options[3] });
    const want = l.state.options[3];
    l = h.tick(l, 30_100);
    expect(l.state.stage).toBe('cue1');
    expect(l.state.target).toBe(want);
    l = h.run(l, pl('a'), { type: 'next' });
    l = h.ga(l, 'b', { type: 'highlight', coord: 'K15' });
    l = h.tick(l, 20_100);
    expect(l.state.markers[0]).toMatchObject({ player: 'b', coord: 'K15' });
    l = h.ga(l, 'c', { type: 'highlight', coord: 'K15' }); // taken → random free instead
    l = h.tick(l, 20_100);
    expect(l.state.markers[1]!.player).toBe('c');
    expect(l.state.markers[1]!.coord).not.toBe('K15');
  });

  it('skip the second cue → reveal + scoring at once (no second placement); awards exactly once (restart, ticks)', () => {
    const P = ['a', 'b', 'c'];
    const h = mk(P);
    let l = h.run(h.live, pl('a'), { type: 'next' });
    const target = (() => {
      const t = l.state.options[0]!;
      return t;
    })();
    const near = (() => {
      const p = parseCoord(target)!;
      return `${'ABCDEFGHIJKLMNOP'[p.row]}${p.col === 0 ? 2 : p.col}`; // distance 0 or 1
    })();
    l = playTurn(h, l, (p) => (p === 'b' ? target : near === target ? 'P30' : near), true);
    expect(l.state.stage).toBe('reveal');
    expect(l.state.markers.every((m) => m.round === 1)).toBe(true);
    const scores = { ...l.scores };
    expect(scores.b).toBe(3);
    expect(h.proj(l).target).toBe(target);
    expect(h.res(l, SYS, { type: 'tick' }).ok).toBe(false);
    const back = restoreAfterCrash(JSON.parse(JSON.stringify(l)), huesGame);
    expect(back.scores).toEqual(scores);
  });

  it('Score Check (giver) is view-only; halfway standings once; rotations = turns; winner', () => {
    const P = ['a', 'b', 'c'];
    const h = mk(P, { rotations: 2, scoreboardEvery: 'half' });
    let l = h.run(h.live, pl('a'), { type: 'next' });
    let boards = 0;
    const givers: string[] = [];
    for (let t = 0; t < 6 && !l.finished; t++) {
      givers.push(l.state.giver);
      l = playTurn(h, l, (p, r) => `${'JKL'[P.indexOf(p)]}${t * 4 + r}`);
      expect(l.state.stage).toBe('reveal');
      if (t === 0) {
        const id = huesGame.phase(l.state).id;
        expect(h.res(l, pl('b'), { type: 'gameAction', action: { type: 'scoreCheck', open: true } })).toMatchObject({ ok: false, code: 'notYourTurn' });
        l = h.ga(l, l.state.giver, { type: 'scoreCheck', open: true });
        expect(h.proj(l).scoreCheck).not.toBeNull();
        expect(huesGame.phase(l.state).id).toBe(id);
        l = h.ga(l, l.state.giver, { type: 'scoreCheck', open: false });
      }
      l = h.run(l, pl(l.state.giver), { type: 'next' });
      if (l.state.stage === 'scoreboard') {
        boards += 1;
        expect(l.state.completed).toHaveLength(3); // halfway of 6
        l = h.tick(l, 10_100);
      }
    }
    expect(givers).toEqual(['a', 'b', 'c', 'a', 'b', 'c']);
    expect(boards).toBe(1);
  });

  it('EVERYONE tied → another COMPLETE giver rotation (points kept), checked only at its end, repeated while all tied (HC-5)', () => {
    const P = ['a', 'b', 'c'];
    const hh = mk(P);
    let l = hh.run(hh.live, pl('a'), { type: 'next' });
    const givers: string[] = [];
    const zeroTurn = (t: number, keep: string | null = null) => {
      givers.push(l.state.giver);
      l = playTurn(hh, l, (p, r) => `P${(t * 6 + (p === 'b' ? 1 : p === 'c' ? 2 : 3) + r * 10) % 30 || 30}`, true);
      for (const p of P) l = hh.run(l, HOST, { type: 'editScore', scoreKey: p, delta: -(l.scores[p] ?? 0) + (p === keep ? 5 : 0) });
      l = hh.run(l, pl(l.state.giver), { type: 'next' });
    };
    for (let t = 0; t < 3; t++) zeroTurn(t);
    expect(l.finished).toBeNull();
    expect(l.state.extraTurns).toBe(3); // a whole rotation, not one turn
    for (let t = 3; t < 6; t++) zeroTurn(t);
    expect(l.finished).toBeNull();
    expect(l.state.extraTurns).toBe(6); // still all tied → repeated
    // b leads after the FIRST turn of the third rotation, yet the rotation is completed (equal opportunities)
    zeroTurn(6, 'b');
    expect(l.finished).toBeNull();
    expect(l.state.giver).toBe('b');
    zeroTurn(7, 'b');
    zeroTurn(8, 'b');
    expect(l.finished?.winners).toEqual(['b']);
    expect(givers).toEqual(['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c']); // everyone gave exactly 3 cues
  });

  it('host ends early while everyone is tied: Leader wins → tied leaders share; Cancel → nobody wins (no forced tiebreak)', () => {
    const P = ['a', 'b', 'c'];
    for (const mode of ['leaderWins', 'cancel'] as const) {
      const hh = mk(P);
      let l = hh.run(hh.live, pl('a'), { type: 'next' });
      for (const p of P) l = hh.run(l, HOST, { type: 'editScore', scoreKey: p, delta: 2 });
      l = hh.run(l, HOST, { type: 'endGame', mode });
      expect(l.finished!.winners.sort()).toEqual(mode === 'cancel' ? [] : P);
      expect(l.finished!.cancelled).toBe(mode === 'cancel');
    }
  });

  it('subset tied → random non-tied giver; tied place one hidden marker each (same square allowed); closest wins; equal → shared', () => {
    const P = ['a', 'b', 'c', 'd'];
    const h = mk(P);
    let l = h.run(h.live, pl('a'), { type: 'next' });
    for (let t = 0; t < 4; t++) {
      l = playTurn(h, l, (p, r) => `P${(t * 7 + P.indexOf(p) * 2 + r) % 30 || 30}`, true);
      if (t === 3) {
        for (const p of P) l = h.run(l, HOST, { type: 'editScore', scoreKey: p, delta: -(l.scores[p] ?? 0) + (p === 'a' || p === 'b' ? 10 : 0) });
      }
      l = h.run(l, pl(l.state.giver), { type: 'next' });
    }
    expect(l.state.stage).toBe('tbPicking');
    expect(l.state.tied.sort()).toEqual(['a', 'b']);
    expect(['c', 'd']).toContain(l.state.giver);
    const giver = l.state.giver;
    expect(h.g(l, 'a').options).toEqual([]);
    l = h.ga(l, giver, { type: 'pick', coord: l.state.tb!.options[0] });
    const target = l.state.tb!.target!;
    expect(h.proj(l).tiebreak.target).toBeNull();
    l = h.run(l, pl(giver), { type: 'next' });
    expect(l.state.stage).toBe('tbPlace');
    l = h.run(l, pl('a'), { type: 'submit', payload: { coord: target } });
    expect(JSON.stringify(h.proj(l))).not.toContain(`"${target}"`); // hidden until both are revealed
    l = h.run(l, pl('b'), { type: 'submit', payload: { coord: target } }); // same square allowed
    l = h.tick(l, 3_500);
    expect(l.state.stage).toBe('tbReveal');
    l = h.run(l, pl(giver), { type: 'next' });
    expect(l.finished?.winners.sort()).toEqual(['a', 'b']); // equal distance → shared win
  });


  // HC-LOGIC-01 (owner 2026-12-16): inside the scoring square by ring; inside beats outside; outside by exact
  // straight-line distance (squared); equal → shared. Driven through the real tiebreaker (hidden, simultaneous).
  const reachTiebreak = () => {
    const P = ['a', 'b', 'c', 'd'];
    const h = mk(P);
    let l = h.run(h.live, pl('a'), { type: 'next' });
    for (let t = 0; t < 4; t++) {
      l = playTurn(h, l, (p, r) => `P${(t * 7 + P.indexOf(p) * 2 + r) % 30 || 30}`, true);
      if (t === 3) for (const p of P) l = h.run(l, HOST, { type: 'editScore', scoreKey: p, delta: -(l.scores[p] ?? 0) + (p === 'a' || p === 'b' ? 10 : 0) });
      l = h.run(l, pl(l.state.giver), { type: 'next' });
    }
    expect(l.state.stage).toBe('tbPicking');
    const giver = l.state.giver;
    l = h.ga(l, giver, { type: 'pick', coord: l.state.tb!.options[0] });
    l = h.run(l, pl(giver), { type: 'next' });
    return { h, l, giver, target: l.state.tb!.target! };
  };
  /** A square dr rows / dc columns from the target, mirrored away from the board edge (distances unchanged). */
  const off = (target: string, dr: number, dc: number) => {
    const t = parseCoord(target)!;
    const r = t.row + dr <= 15 ? t.row + dr : t.row - dr;
    const c = t.col + dc <= 29 ? t.col + dc : t.col - dc;
    return `${'ABCDEFGHIJKLMNOP'[r]}${c + 1}`;
  };
  const decide = (picks: { a: [number, number]; b: [number, number] }) => {
    const { h, giver, target, l: l0 } = reachTiebreak();
    let l = l0;
    l = h.run(l, pl('a'), { type: 'submit', payload: { coord: off(target, ...picks.a) } });
    expect(JSON.stringify(h.proj(l))).not.toContain(`"${off(target, ...picks.a)}"`); // still hidden
    l = h.run(l, pl('b'), { type: 'submit', payload: { coord: off(target, ...picks.b) } });
    l = h.tick(l, 3_500);
    expect(l.state.stage).toBe('tbReveal');
    l = h.run(l, pl(giver), { type: 'next' });
    return [...(l.finished?.winners ?? [])].sort();
  };

  it('HC-LOGIC-01 pure ranking: owner example K23 · I20 (13) beats H20 (18); inside by ring; inside beats outside', () => {
    expect(tiebreakRank('I20', 'K23')).toEqual([1, 13]);
    expect(tiebreakRank('H20', 'K23')).toEqual([1, 18]);
    expect(distance('I20', 'K23')).toBe(3); // same ring outside the square — the old rule would have shared the win
    expect(distance('H20', 'K23')).toBe(3);
    expect(tiebreakRank('J21', 'K23')).toEqual([0, 2]); // inside: ring, not exact distance
    expect(tiebreakRank('I21', 'K23')).toEqual([0, 2]); // corner of the square = same ring as an edge square
    expect(tiebreakRank(undefined, 'K23')[0]).toBe(2); // no marker → behind everyone
  });

  it('HC-LOGIC-01 tiebreak: inside the square ranks by ring (d1 beats d2; the d2 corner and d2 edge share)', () => {
    expect(decide({ a: [1, 1], b: [2, 0] })).toEqual(['a']);
    expect(decide({ a: [2, 2], b: [0, 2] })).toEqual(['a', 'b']);
  });

  it('HC-LOGIC-01 tiebreak: a marker inside the square (even its far corner) beats one just outside it', () => {
    expect(decide({ a: [2, 2], b: [3, 0] })).toEqual(['a']); // inside corner (ring 2) vs the nearest outside square (ring 3)
    expect(decide({ a: [3, 0], b: [0, 2] })).toEqual(['b']);
  });

  it('HC-LOGIC-01 tiebreak: both outside → exact straight-line distance (owner pattern 13 vs 18); equal exact distance → shared', () => {
    expect(decide({ a: [2, 3], b: [3, 3] })).toEqual(['a']); // the owner's K23 · I20 / H20 pattern
    expect(decide({ a: [5, 0], b: [4, 4] })).toEqual(['a']); // 25 vs 32
    expect(decide({ a: [3, 4], b: [5, 0] })).toEqual(['a', 'b']); // 25 = 25 → shared win
  });

  it('duplicate actions are refused; Skip throws an unfinished turn away (nobody scores, same giver)', () => {
    const P = ['a', 'b', 'c'];
    const h = mk(P);
    let l = h.run(h.live, pl('a'), { type: 'next' });
    l = h.ga(l, 'a', { type: 'pick', coord: l.state.options[0] });
    expect(h.res(l, pl('a'), { type: 'gameAction', action: { type: 'pick', coord: l.state.options[1] ?? 'A1' } }).ok).toBe(false);
    l = h.run(l, pl('a'), { type: 'next' });
    l = h.ga(l, 'b', { type: 'place', coord: 'A1' });
    expect(h.res(l, pl('b'), { type: 'gameAction', action: { type: 'place', coord: 'A2' } }).ok).toBe(false);
    l = h.run(l, HOST, { type: 'skipRound' });
    expect(l.state.stage).toBe('picking');
    expect(l.state.giver).toBe('a');
    expect(l.state.markers).toHaveLength(0);
    expect(Object.values(l.scores).every((v) => v === 0)).toBe(true);
  });
});
