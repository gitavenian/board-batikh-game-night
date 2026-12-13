import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { assignPairs, quiplashGame, scoreFinal, scoreMatchup, type QuiplashState } from '../src/modules/games/quiplash/quiplash';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/** Quiplash (decisions.md §6 + owner brief 2026-12-12). SYNTHETIC prompts and Safety Quips only. */
describe('Quiplash scoring (provisional numbers matching the approved mockups)', () => {
  const A = [{ id: 'a', author: 'p1' }, { id: 'b', author: 'p2' }];
  it('percent × 10 × round; 3 vs 4 votes → 430 / 570 (mockup)', () => {
    const votes = { v1: 'a', v2: 'a', v3: 'a', v4: 'b', v5: 'b', v6: 'b', v7: 'b' };
    expect(scoreMatchup(A, votes, 1, true)).toMatchObject({ points: { p1: 430, p2: 570 }, quiplash: null });
    expect(scoreMatchup(A, votes, 2, true).points).toEqual({ p1: 860, p2: 1140 }); // round 2 ×2
  });
  it('QUIPLASH!: every vote to one answer → +1000 + 250 bonus (×2 in round 2); bonus off → no bonus; no votes → 0', () => {
    expect(scoreMatchup(A, { v1: 'a', v2: 'a' }, 1, true)).toMatchObject({ points: { p1: 1250, p2: 0 }, quiplash: 'p1' });
    expect(scoreMatchup(A, { v1: 'a' }, 2, true).points.p1).toBe(2500);
    expect(scoreMatchup(A, { v1: 'a' }, 1, false).points.p1).toBe(1000);
    expect(scoreMatchup(A, {}, 1, true)).toMatchObject({ points: { p1: 0, p2: 0 }, quiplash: null });
  });
  it('final: 300 per vote with 2 regular rounds (6 / 4 / 3 votes → 1800 / 1200 / 900, mockup)', () => {
    const ans = [{ id: 'x', author: 'p1' }, { id: 'y', author: 'p2' }, { id: 'z', author: 'p3' }];
    const votes = { a: { x: 3 }, b: { x: 3 }, c: { y: 3 }, d: { y: 1, z: 2 }, e: { z: 1 } };
    expect(scoreFinal(ans, votes, 2).points).toEqual({ p1: 1800, p2: 1200, p3: 900 });
  });
});

describe('Quiplash prompt assignment', () => {
  it('exactly two prompts per player, two different authors per prompt, no repeated pair — 4…9 players → n matchups', () => {
    for (let n = 4; n <= 9; n += 1) {
      const players = Array.from({ length: n }, (_, i) => `p${i}`);
      for (let seed = 1; seed <= 20; seed += 1) {
        const pairs = assignPairs(players, seededRng(seed));
        expect(pairs).toHaveLength(n);
        const per: Record<string, number> = {};
        for (const [a, b] of pairs) {
          expect(a).not.toBe(b);
          per[a] = (per[a] ?? 0) + 1;
          per[b] = (per[b] ?? 0) + 1;
        }
        for (const p of players) expect(per[p]).toBe(2);
        expect(new Set(pairs.map((p) => [...p].sort().join('|'))).size).toBe(n);
      }
    }
  });
  it('never an extra prompt: odd rosters too (5, 7, 9) → exactly 2 each; fewer than 3 players → no pairs', () => {
    for (const n of [5, 7, 9]) {
      const pairs = assignPairs(Array.from({ length: n }, (_, i) => `p${i}`), seededRng(n));
      const per: Record<string, number> = {};
      for (const [x, y] of pairs) for (const p of [x, y]) per[p] = (per[p] ?? 0) + 1;
      expect(Object.values(per).every((c) => c === 2)).toBe(true);
    }
    expect(assignPairs(['a', 'b'], seededRng(1))).toEqual([]);
  });
});

describe('Quiplash module in the shared engine', () => {
  let now = 7_000_000;
  const card = (i: number, extra: Partial<SnapshotCard> = {}): SnapshotCard => ({ id: `c${i}`, cardId: `SY-QL${i}`, game: 'quiplash', cardType: 'prompt', language: 'en', tone: null, fields: { text: `Synthetic prompt ${i}`, safetyQuips: [`SAFE-${i}-A`, `SAFE-${i}-B`] }, fillTiming: null, translationAr: { text: `موجه ${i}` }, slots: [], ...extra });
  const snap = (players: string[], n = 60, seenBy: Record<string, string[]> = {}): ContentSnapshot => ({ game: 'quiplash', playthroughId: 'pt', players: players.map((id) => ({ id, names: { en: `Name-${id}` }, pronoun: 'he' })), cards: Array.from({ length: n }, (_, i) => card(i)), restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy, askedAbout: {} });
  const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
  const SYS: Actor = { kind: 'system' };
  const HOST: Actor = { kind: 'host' };
  const mk = (players: string[], content = snap(players), settings: Record<string, unknown> = {}) => {
    const deps = () => ({ now, rng: seededRng(4), content });
    const run = (live: LiveGame<QuiplashState>, actor: Actor, cmd: EngineCommand) => {
      const r = dispatch(quiplashGame, live, actor, cmd, deps());
      if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
      return r.live;
    };
    const code = (live: LiveGame<QuiplashState>, actor: Actor, cmd: EngineCommand) => {
      const r = dispatch(quiplashGame, live, actor, cmd, deps());
      return r.ok ? 'ok' : r.code;
    };
    const tick = (live: LiveGame<QuiplashState>, ms: number) => ((now += ms), run(live, SYS, { type: 'tick' }));
    const live = createLiveGame(quiplashGame, { players, joinOrder: players, starter: null, settings: { rounds: 2, perPlayer: 2, writeSeconds: 90, voteSeconds: 15, finalVotes: 3, resultSeconds: 7, bonus: true, showExample: true, ...settings } }, deps());
    const views = (l: LiveGame<QuiplashState>) => buildViews(quiplashGame, l, { now, players: l.players.map((id) => ({ id }) as never) });
    const g = (l: LiveGame<QuiplashState>, p: string) => views(l).players[p]!.game!.game as Record<string, unknown>;
    const proj = (l: LiveGame<QuiplashState>) => views(l).projector.game!.game as Record<string, unknown>;
    return { live, run, code, tick, g, proj, content };
  };
  /** Everyone writes "<player> answer <matchup>" for each own prompt → voting. */
  const writeAll = (h: ReturnType<typeof mk>, live: LiveGame<QuiplashState>, skip: string[] = []) => {
    for (const p of live.state.players) {
      if (skip.includes(p)) continue;
      const own = live.state.matchups.filter((m) => m.authors.includes(p));
      live = h.run(live, pl(p), { type: 'submit', payload: { answers: Object.fromEntries(own.map((m) => [m.id, { text: `ANS-${p}-${m.id}` }])) } });
    }
    return live;
  };

  it('Begin from any phone; no rotating starter; each player sees only their own two prompts (+ own Safety Quip)', () => {
    const P = ['p1', 'p2', 'p3', 'p4', 'p5'];
    const h = mk(P);
    let live = h.run(h.live, pl('p4'), { type: 'next' });
    expect(live.state.stage).toBe('writing');
    expect(live.state.matchups).toHaveLength(5);
    for (const p of P) {
      const prompts = h.g(live, p).prompts as { id: string; quip: string }[];
      expect(prompts).toHaveLength(2);
      for (const pr of prompts) expect(live.state.matchups.find((m) => m.id === pr.id)!.authors).toContain(p);
    }
    // the projector gets no prompts and no Safety Quips while writing
    expect(JSON.stringify(h.proj(live))).not.toMatch(/SAFE-|Synthetic prompt/);
    live = writeAll(h, live);
    live = h.tick(live, 3500); // 3…2…1
    expect(live.state.stage).toBe('vote');
  });

  it('matchup vote: authors cannot vote; projector anonymous; votes by stable id; points awarded once; auto progression', () => {
    const P = ['p1', 'p2', 'p3', 'p4'];
    const h = mk(P);
    let live = h.run(h.live, pl('p1'), { type: 'next' });
    live = h.tick(writeAll(h, live), 3500);
    const m = live.state.matchups[live.state.mIndex]!;
    const [a1, a2] = m.authors;
    expect(h.code(live, pl(a1), { type: 'submit', payload: { answer: m.answers[0]!.id } })).toBe('notYourTurn');
    const pv = h.proj(live).matchup as { answers: Record<string, unknown>[] };
    for (const a of pv.answers) expect(a.author).toBeUndefined();
    expect((h.g(live, a1).matchup as { mine: boolean; answers: unknown[] }).mine).toBe(true);
    expect((h.g(live, a1).matchup as { answers: unknown[] }).answers).toHaveLength(1); // own answer only
    const vs = P.filter((p) => p !== a1 && p !== a2);
    const target = m.answers.find((a) => a.author === a2)!.id;
    for (const v of vs) live = h.run(live, pl(v), { type: 'submit', payload: { answer: target } });
    live = h.tick(live, 3500);
    expect(live.state.stage).toBe('reveal');
    expect(live.scores[a2]).toBe(1250); // QUIPLASH! (every vote) round 1
    expect(live.scores[a1]).toBe(0);
    expect(live.state.quiplashes[a2]).toBe(1);
    const rv = h.proj(live).matchup as { answers: { author: string; voters: string[]; pct: number }[]; quiplash: string };
    expect(rv.quiplash).toBe(a2);
    expect(rv.answers.find((x) => x.author === a2)!.voters.sort()).toEqual(vs.sort());
    // restart in the reveal never pays twice
    const back = restoreAfterCrash(JSON.parse(JSON.stringify(live)), quiplashGame);
    expect(back.scores[a2]).toBe(1250);
    // automatic: the reveal timer moves on to the next matchup (no Next button)
    expect(h.code(live, pl(a1), { type: 'next' })).not.toBe('ok');
    live = h.tick(live, 9_100);
    expect(live.state.stage).toBe('vote');
    expect(live.state.mIndex).toBe(1);
  });

  it('timeout: usable draft auto-submitted; nothing written → stored Safety Quip; missing votes stay missing', () => {
    const P = ['p1', 'p2', 'p3'];
    const h = mk(P);
    let live = h.run(h.live, pl('p2'), { type: 'next' });
    const own1 = live.state.matchups.filter((m) => m.authors.includes('p1'));
    live = h.run(live, pl('p1'), { type: 'draft', payload: { answers: { [own1[0]!.id]: { text: 'DRAFT-ONE' } } } });
    live = h.tick(live, 91_000);
    expect(live.state.stage).toBe('vote');
    const all = live.state.matchups.flatMap((m) => m.answers);
    expect(all.find((a) => a.author === 'p1' && a.text === 'DRAFT-ONE')).toBeTruthy();
    expect(all.filter((a) => a.author === 'p1' && a.safety)).toHaveLength(1);
    expect(all.filter((a) => a.author !== 'p1').every((a) => a.safety && a.text.startsWith('SAFE-'))).toBe(true);
    // no vote at all → reveal with nobody scoring
    live = h.tick(live, 15_100);
    expect(live.state.stage).toBe('reveal');
    expect(Object.values(live.scores).every((v) => v === 0)).toBe(true);
  });

  it('full game: 2 rounds (×2) → final (4 players: 2 stackable votes, never own) → single winner; recaps', () => {
    const P = ['p1', 'p2', 'p3', 'p4'];
    const h = mk(P);
    let live = h.run(h.live, pl('p3'), { type: 'next' });
    for (let round = 1; round <= 2; round += 1) {
      live = h.tick(writeAll(h, live), 3500);
      while (live.state.stage === 'vote') {
        const m = live.state.matchups[live.state.mIndex]!;
        // everyone votes for the answer of the alphabetically first author
        const fav = m.answers.find((a) => a.author === [...m.authors].sort()[0])!.id;
        for (const v of P.filter((p) => !m.authors.includes(p))) live = h.run(live, pl(v), { type: 'submit', payload: { answer: fav } });
        live = h.tick(live, 3500);
        live = h.tick(live, 9_100);
      }
      expect(live.state.stage).toBe('scoreboard');
      live = h.tick(live, 7_100);
    }
    expect(live.state.stage).toBe('finalWrite');
    for (const p of P) live = h.run(live, pl(p), { type: 'submit', payload: { text: `FINAL-${p}` } });
    live = h.tick(live, 3500);
    expect(live.state.stage).toBe('finalVote');
    const f = live.state.final!;
    const mine = (p: string) => f.answers.find((a) => a.author === p)!.id;
    expect(h.code(live, pl('p1'), { type: 'submit', payload: { votes: { [mine('p1')]: 2 } } })).toBe('notAllowed');
    expect(h.code(live, pl('p1'), { type: 'submit', payload: { votes: { [mine('p2')]: 1 } } })).toBe('invalidPayload'); // must give both
    expect(h.code(live, pl('p1'), { type: 'submit', payload: { votes: { [mine('p2')]: 3 } } })).toBe('invalidPayload'); // 4 players → exactly 2
    const before = { ...live.scores };
    for (const p of P) live = h.run(live, pl(p), { type: 'submit', payload: { votes: p === 'p1' ? { [mine('p4')]: 2 } : { [mine('p1')]: 2 } } });
    live = h.tick(live, 3500);
    expect(live.state.stage).toBe('finalReveal');
    expect(live.scores.p1! - before.p1!).toBe(6 * 300);
    expect(live.scores.p4! - before.p4!).toBe(2 * 300);
    const order = (h.proj(live).final as { answers: { votes: number }[] }).answers.map((a) => a.votes);
    expect(order).toEqual([...order].sort((a, b) => a - b)); // fewest → most
    live = h.tick(live, 7000 + 900 * 4 + 100);
    expect(live.finished).toBeTruthy();
    expect(live.finished!.winners).toEqual(['p1']);
    expect((h.g(live, 'p1').myWins as unknown[]).length).toBeGreaterThan(0);
    expect(h.g(live, 'p4').myWins).toEqual([]);
  });

  const toTie = (players: string[], tiedSet: string[]) => {
    const h = mk(players, snap(players), { rounds: 1 });
    let live = h.run(h.live, pl(players[0]!), { type: 'next' });
    // skip writing + all matchups quickly: Skip the round's matchups → scoreboard → final
    live = h.tick(writeAll(h, live), 3500);
    while (live.state.stage === 'vote' || live.state.stage === 'reveal') live = h.run(live, HOST, { type: 'skipRound' });
    live = h.tick(live, 7_100);
    expect(live.state.stage).toBe('finalWrite');
    for (const p of players) live = h.run(live, pl(p), { type: 'submit', payload: { text: `F-${p}` } });
    live = h.tick(live, 3500);
    for (const p of players) live = h.run(live, HOST, { type: 'editScore', scoreKey: p, delta: -(live.scores[p] ?? 0) + (tiedSet.includes(p) ? 500 : 0) });
    // nobody votes in the final → no final points; the edited scores decide
    live = h.tick(live, 15_100);
    live = h.tick(live, 7000 + 900 * players.length + 100);
    return { h, live };
  };

  it('tiebreaker, small tie (< half): only the tied write; only non-tied vote, one vote; most votes wins', () => {
    const P = ['p1', 'p2', 'p3', 'p4', 'p5'];
    const r = toTie(P, ['p1', 'p2']);
    const h = r.h;
    let live = r.live;
    expect(live.state.stage).toBe('tbWrite');
    expect(live.state.tb!.big).toBe(false);
    expect(h.code(live, pl('p3'), { type: 'submit', payload: { text: 'x' } })).toBe('notYourTurn');
    for (const p of ['p1', 'p2']) live = h.run(live, pl(p), { type: 'submit', payload: { text: `TB-${p}` } });
    live = h.tick(live, 3500);
    expect(live.state.stage).toBe('tbVote');
    expect(h.code(live, pl('p1'), { type: 'submit', payload: { answers: [live.state.tb!.answers[0]!.id] } })).toBe('notYourTurn');
    const p2 = live.state.tb!.answers.find((a) => a.author === 'p2')!.id;
    const p1 = live.state.tb!.answers.find((a) => a.author === 'p1')!.id;
    expect(h.code(live, pl('p3'), { type: 'submit', payload: { answers: [p1, p2] } })).toBe('invalidPayload'); // one vote
    live = h.run(live, pl('p3'), { type: 'submit', payload: { answers: [p2] } });
    live = h.run(live, pl('p4'), { type: 'submit', payload: { answers: [p2] } });
    live = h.run(live, pl('p5'), { type: 'submit', payload: { answers: [p1] } });
    live = h.tick(live, 3500);
    expect(live.state.stage).toBe('tbReveal');
    live = h.tick(live, 9_100);
    expect(live.finished!.winners).toEqual(['p2']);
  });

  it('tiebreaker, big tie (≥ half): everyone votes 2 different answers, never their own; still tied → shared win', () => {
    const P = ['p1', 'p2', 'p3', 'p4'];
    const r = toTie(P, ['p1', 'p2', 'p3']);
    const h = r.h;
    let live = r.live;
    expect(live.state.tb!.big).toBe(true);
    for (const p of ['p1', 'p2', 'p3']) live = h.run(live, pl(p), { type: 'submit', payload: { text: `TB-${p}` } });
    live = h.tick(live, 3500);
    const id = (p: string) => live.state.tb!.answers.find((a) => a.author === p)!.id;
    expect(h.code(live, pl('p1'), { type: 'submit', payload: { answers: [id('p1'), id('p2')] } })).toBe('notAllowed');
    expect(h.code(live, pl('p1'), { type: 'submit', payload: { answers: [id('p2'), id('p2')] } })).toBe('invalidPayload');
    live = h.run(live, pl('p1'), { type: 'submit', payload: { answers: [id('p2'), id('p3')] } });
    live = h.run(live, pl('p2'), { type: 'submit', payload: { answers: [id('p1'), id('p3')] } });
    live = h.run(live, pl('p3'), { type: 'submit', payload: { answers: [id('p1'), id('p2')] } });
    live = h.run(live, pl('p4'), { type: 'submit', payload: { answers: [id('p1'), id('p2')] } });
    live = h.tick(live, 3500);
    live = h.tick(live, 9_100);
    expect(live.finished!.winners.sort()).toEqual(['p1', 'p2']); // 3 votes each, p3 2 → p1 & p2 share
  });

  it('big tie edge: 2 of 3 tied → a tied voter has only one legal answer → one vote', () => {
    const P = ['p1', 'p2', 'p3'];
    const r = toTie(P, ['p1', 'p2']);
    const h = r.h;
    let live = r.live;
    expect(live.state.tb!.big).toBe(true);
    for (const p of ['p1', 'p2']) live = h.run(live, pl(p), { type: 'submit', payload: { text: `TB-${p}` } });
    live = h.tick(live, 3500);
    expect((h.g(live, 'p1').tiebreak as { votesToGive: number }).votesToGive).toBe(1);
    expect((h.g(live, 'p3').tiebreak as { votesToGive: number }).votesToGive).toBe(2);
  });

  it('owner-only Seen: the admin is never assigned a prompt they have seen; others still are; prompts marked Seen for authors', () => {
    const P = ['p1', 'p2', 'p3', 'p4'];
    const seenByAdmin = Array.from({ length: 55 }, (_, i) => `c${i}`); // admin p1 has seen c0..c54 (5 unseen left; needs 2 × 2 rounds + final + tiebreak = 6)
    const h = mk(P, snap(P, 60, { p1: seenByAdmin }));
    const live = h.run(h.live, pl('p2'), { type: 'next' });
    for (const m of live.state.matchups) {
      const cardId = live.state.deck!.draws[m.prompt.drawId]!.card;
      if (m.authors.includes('p1')) expect(seenByAdmin).not.toContain(cardId);
    }
    expect(live.state.deck!.seenAdded.length).toBe(live.state.matchups.length);
    expect(quiplashGame.checkSetup!({ now, rng: seededRng(1), settings: { rounds: 2 }, players: P, joinOrder: P, starter: null, adminPlayers: ['p1'], content: snap(P, 60, { p1: seenByAdmin }) })).toBe('contentExhausted');
    expect(quiplashGame.checkSetup!({ now, rng: seededRng(1), settings: { rounds: 2 }, players: P, joinOrder: P, starter: null, adminPlayers: ['p1'], content: snap(P, 60) })).toBeNull();
    // minimum 4 players (owner 2026-12-13)
    expect(quiplashGame.checkSetup!({ now, rng: seededRng(1), settings: { rounds: 2 }, players: ['p1', 'p2', 'p3'], joinOrder: ['p1', 'p2', 'p3'], starter: null, content: snap(P, 60) })).toBe('notAllowed');
    void live;
  });

  it('nine players + exhaustion: too few prompts → contentExhausted at setup; an empty pool mid-game pauses', () => {
    const P = Array.from({ length: 9 }, (_, i) => `p${i}`);
    expect(quiplashGame.checkSetup!({ now, rng: seededRng(1), settings: { rounds: 2 }, players: P, joinOrder: P, starter: null, content: snap(P, 18) })).toBe('contentExhausted');
    expect(quiplashGame.checkSetup!({ now, rng: seededRng(1), settings: { rounds: 2 }, players: P, joinOrder: P, starter: null, content: snap(P, 19) })).toBeNull();
    const h = mk(P, snap(P, 5));
    const live = h.run(h.live, pl('p0'), { type: 'next' });
    expect(live.state.exhausted).toBe(true);
    expect(quiplashGame.contentExhausted!(live.state)).toBe(true);
  });

  it('identical answer texts keep their own ids and authors', () => {
    const P = ['p1', 'p2', 'p3'];
    const h = mk(P);
    let live = h.run(h.live, pl('p1'), { type: 'next' });
    for (const p of P) {
      const own = live.state.matchups.filter((m) => m.authors.includes(p));
      live = h.run(live, pl(p), { type: 'submit', payload: { answers: Object.fromEntries(own.map((m) => [m.id, { text: 'SAME' }])) } });
    }
    live = h.tick(live, 3500);
    const m = live.state.matchups[live.state.mIndex]!;
    expect(m.answers[0]!.id).not.toBe(m.answers[1]!.id);
    const voter = P.find((p) => !m.authors.includes(p))!;
    const target = m.answers.find((a) => a.author === m.authors[1])!;
    live = h.run(live, pl(voter), { type: 'submit', payload: { answer: target.id } });
    live = h.tick(live, 3500);
    expect(live.scores[m.authors[1]]).toBe(1250);
    expect(live.scores[m.authors[0]]).toBe(0);
  });
});
