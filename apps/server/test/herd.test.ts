import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { herdGame, mergeController, type HerdState } from '../src/modules/games/herd/herd';
import { groupAnswers, herdWinner, normalizeAnswer, scoreRound } from '../src/modules/games/herd/herd-rules';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/**
 * Herd Mentality (decisions.md §8 + owner answers 2026-12-09) — pure rules and the module inside the
 * shared engine. SYNTHETIC players and questions only.
 */
describe('Herd rules: normalisation, grouping, scoring, winner', () => {
  it('ignores case, punctuation, spaces, simple plurals; normalises Arabic + Armenian; never merges typos', () => {
    expect(normalizeAnswer('  Pizza!! ')).toBe(normalizeAnswer('pizzas'));
    expect(normalizeAnswer('Boxes')).toBe(normalizeAnswer('box'));
    expect(normalizeAnswer('SOCK')).toBe(normalizeAnswer('socks.'));
    expect(normalizeAnswer('glass')).toBe('glass'); // not a plural
    expect(normalizeAnswer('أحمد')).toBe(normalizeAnswer('احمد'));
    expect(normalizeAnswer('إبرة')).toBe(normalizeAnswer('ابره'));
    expect(normalizeAnswer('كِتَاب')).toBe(normalizeAnswer('كتاب'));
    expect(normalizeAnswer('Կատու!')).toBe(normalizeAnswer('կատու'));
    expect(normalizeAnswer('piza')).not.toBe(normalizeAnswer('pizza'));
    const groups = groupAnswers([
      { playerId: 'a', text: 'Pizza' },
      { playerId: 'b', text: 'pizzas!' },
      { playerId: 'c', text: 'piza' },
    ]);
    expect(groups.map((g) => g.members)).toEqual([['a', 'b'], ['c']]);
    expect(groups[0]!.answers).toEqual(['Pizza', 'pizzas!']); // originals kept for display
  });

  const g = (id: string, members: string[]) => ({ id, answers: [id], members });
  it('Classic: unique biggest +1 · tie for biggest → nobody · all different → nobody', () => {
    expect(scoreRound([g('a', ['p1', 'p2', 'p3']), g('b', ['p4', 'p5']), g('c', ['p6'])], 'classic').awards).toEqual({ p1: 1, p2: 1, p3: 1 });
    expect(scoreRound([g('a', ['p1', 'p2']), g('b', ['p3', 'p4']), g('c', ['p5'])], 'classic').awards).toEqual({});
    expect(scoreRound([g('a', ['p1']), g('b', ['p2'])], 'classic').awards).toEqual({});
  });
  it('Ranked: +2 biggest, +1 unique second (≥2), tied seconds nothing, tie for biggest → nobody at all, singles never', () => {
    expect(scoreRound([g('a', ['p1', 'p2', 'p3']), g('b', ['p4', 'p5']), g('c', ['p6'])], 'ranked').awards).toEqual({ p1: 2, p2: 2, p3: 2, p4: 1, p5: 1 });
    expect(scoreRound([g('a', ['p1', 'p2', 'p3']), g('b', ['p4', 'p5']), g('c', ['p6', 'p7'])], 'ranked').awards).toEqual({ p1: 2, p2: 2, p3: 2 });
    expect(scoreRound([g('a', ['p1', 'p2']), g('b', ['p3', 'p4']), g('c', ['p5', 'p6', 'p7'].slice(0, 1))], 'ranked').awards).toEqual({});
    expect(scoreRound([g('a', ['p1', 'p2']), g('b', ['p3'])], 'ranked').awards).toEqual({ p1: 2, p2: 2 });
  });
  it('reveal order smallest → largest; the herd flag only on a unique biggest group; exactly one alone', () => {
    const r = scoreRound([g('big', ['p1', 'p2', 'p3']), g('one', ['p4']), g('two', ['p5', 'p6'])], 'classic');
    expect(r.groups.map((x) => x.id)).toEqual(['one', 'two', 'big']);
    expect(r.groups.map((x) => x.herd)).toEqual([false, false, true]);
    expect(r.aloneOne).toBe('p4');
    expect(scoreRound([g('a', ['p1']), g('b', ['p2']), g('c', ['p3', 'p4'])], 'classic').aloneOne).toBeNull();
    expect(scoreRound([g('a', ['p1', 'p2']), g('b', ['p3', 'p4'])], 'classic').groups.some((x) => x.herd)).toBe(false);
  });
  it('winner: target without the pink cow; highest wins; a tie at the top plays on', () => {
    expect(herdWinner({ a: 8, b: 3 }, 8, null, true)).toBe('a');
    expect(herdWinner({ a: 8, b: 3 }, 8, 'a', true)).toBeNull(); // can't win while holding the cow
    expect(herdWinner({ a: 8, b: 3 }, 8, 'a', false)).toBe('a'); // pink cow off → no restriction
    expect(herdWinner({ a: 9, b: 8 }, 8, null, true)).toBe('a');
    expect(herdWinner({ a: 9, b: 9 }, 8, null, true)).toBeNull(); // tie → another round
    expect(herdWinner({ a: 9, b: 8 }, 8, 'a', true)).toBe('b');
  });
});

describe('Herd module in the shared engine', () => {
  const P = ['p1', 'p2', 'p3', 'p4'];
  let now = 1_000_000;
  const q = (i: number, extra: Partial<SnapshotCard> = {}): SnapshotCard => ({ id: `c${i}`, cardId: `HM-SY-${i}`, game: 'herd', cardType: 'question', language: 'en', tone: 'general', fields: { text: `Synthetic herd question ${i}?` }, fillTiming: null, translationAr: { text: `سؤال اصطناعي ${i}؟` }, slots: [], ...extra });
  const snap = (cards: SnapshotCard[]): ContentSnapshot => ({ game: 'herd', playthroughId: 'pt', players: P.map((id) => ({ id, names: { en: `Name-${id}`, ar: `اسم-${id}` }, pronoun: id === 'p2' ? 'she' : 'he' })), cards, restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy: {}, askedAbout: {} });
  const content = snap(Array.from({ length: 12 }, (_, i) => q(i)));
  const deps = (c: ContentSnapshot = content) => ({ now, rng: seededRng(7), content: c });
  const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
  const HOST: Actor = { kind: 'host' };
  const run = (live: LiveGame<HerdState>, actor: Actor, cmd: EngineCommand, c?: ContentSnapshot) => {
    const r = dispatch(herdGame, live, actor, cmd, deps(c));
    if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
    return r.live;
  };
  const tick = (live: LiveGame<HerdState>, ms = 3100) => {
    now += ms;
    return run(live, { kind: 'system' }, { type: 'tick' });
  };
  /** Next → the phase changes immediately (owner 2026-12-09: no 3…2…1 for manual Next). */
  const next = (live: LiveGame<HerdState>, who: string) => run(live, pl(who), { type: 'next' });
  const start = (settings: Record<string, unknown> = {}, admin: string[] = ['p3']) =>
    createLiveGame(herdGame, { players: P, joinOrder: P, starter: 'p1', settings: { scoring: 'classic', target: 3, answerSeconds: 30, writeSeconds: 60, options: 4, pinkCow: true, showExample: true, ...settings }, adminPlayers: admin }, deps());
  const toAnswering = (live: LiveGame<HerdState>) => {
    if (live.state.stage === 'intro') live = next(live, live.state.starter);
    const drawId = live.state.offers[0]!;
    return run(live, pl(live.state.reader), { type: 'gameAction', action: { type: 'pick', drawId } });
  };
  const answerAll = (live: LiveGame<HerdState>, answers: Record<string, string>) => {
    for (const [p, a] of Object.entries(answers)) live = run(live, pl(p), { type: 'submit', payload: a });
    return tick(live);
  };

  it('reader options are private; projector shows "choosing" without questions; Translate only on the phone', () => {
    let live = start();
    live = next(live, 'p1');
    expect(live.state.stage).toBe('choosing');
    const v = buildViews(herdGame, live, { now, players: P.map((id) => ({ id }) as never) });
    const readerView = JSON.stringify(v.players.p1!.game);
    expect(readerView).toContain('Synthetic herd question');
    for (const other of ['p2', 'p3', 'p4']) expect(JSON.stringify(v.players[other]!.game)).not.toContain('Synthetic herd question');
    expect(JSON.stringify(v.projector.game)).not.toContain('Synthetic herd question');
    expect((v.players.p1!.game!.game as { options: unknown[] }).options).toHaveLength(4);
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'pick', drawId: live.state.offers[1] } });
    const after = buildViews(herdGame, live, { now, players: P.map((id) => ({ id }) as never) });
    expect((after.players.p2!.game!.game as { question: { translationAr: string } }).question.translationAr).toMatch(/سؤال/);
    expect(JSON.stringify(after.projector.game)).not.toMatch(/سؤال/); // translation never on the projector
    expect(dispatch(herdGame, live, pl('p2'), { type: 'gameAction', action: { type: 'pick', drawId: 'd1' } }, deps()).ok).toBe(false);
  });

  it('full round: answers → merge check (admin) → reveal → scores + pink cow → scoreboard → next reader', () => {
    let live = toAnswering(start());
    expect(live.state.stage).toBe('answering');
    live = answerAll(live, { p1: 'Pizza', p2: 'pizzas', p3: 'Soup', p4: 'Bread' });
    expect(live.state.stage).toBe('merging');
    expect(mergeController(live.state)).toBe('p3'); // the designated admin player
    // only the controller may merge; stale revisions are refused
    expect(dispatch(herdGame, live, pl('p1'), { type: 'gameAction', action: { type: 'merge', groups: ['g2', 'g3'], rev: 0 } }, deps())).toMatchObject({ ok: false, code: 'notYourTurn' });
    live = run(live, pl('p3'), { type: 'gameAction', action: { type: 'merge', groups: ['g2', 'g3'], rev: 0 } });
    expect(dispatch(herdGame, live, pl('p3'), { type: 'gameAction', action: { type: 'merge', groups: ['g1', 'g2'], rev: 0 } }, deps())).toMatchObject({ ok: false, code: 'stalePhase' });
    live = run(live, pl('p3'), { type: 'gameAction', action: { type: 'split', group: 'g2', rev: 1 } }); // undo
    live = run(live, pl('p3'), { type: 'gameAction', action: { type: 'done', rev: 2 } });
    expect(live.state.stage).toBe('reveal');
    expect(live.state.result!.awards).toEqual({ p1: 1, p2: 1 });
    expect(live.scores).toEqual({ p1: 0, p2: 0, p3: 0, p4: 0 }); // no points before the reader's Next
    expect(live.state.result!.cowTo).toBeNull(); // two players alone → the cow stays (with nobody)
    live = next(live, 'p1');
    expect(live.state.stage).toBe('scoreboard');
    expect(live.scores).toMatchObject({ p1: 1, p2: 1 });
    live = next(live, 'p1');
    expect(live.state.reader).toBe('p2'); // rotates in join order
    expect(live.state.stage).toBe('choosing');
  });

  it('pink cow: exactly one alone takes it; the holder can score but cannot win; wins once it moves', () => {
    let live = start({ target: 2 });
    live = toAnswering(live);
    live = answerAll(live, { p1: 'a', p2: 'a', p3: 'a', p4: 'z' });
    live = run(live, pl('p3'), { type: 'gameAction', action: { type: 'done', rev: 0 } });
    expect(live.state.result!.cowTo).toBe('p4');
    live = next(live, 'p1');
    expect(live.state.cow).toBe('p4');
    // p4 reaches the target while holding the cow → no winner (laptop score edit checked at once)
    live = run(live, HOST, { type: 'editScore', scoreKey: 'p4', delta: 5 });
    expect(live.finished).toBeNull();
    live = next(live, 'p1');
    live = toAnswering(live);
    live = answerAll(live, { p1: 'x', p2: 'y', p3: 'y', p4: 'y' });
    live = run(live, pl('p3'), { type: 'gameAction', action: { type: 'done', rev: 0 } });
    expect(live.state.result!.cowTo).toBe('p1');
    live = next(live, 'p2');
    expect(live.finished?.winners).toEqual(['p4']); // the cow moved → p4 (score 6) is the single highest eligible
  });

  it('no answer sits the round out; admin absent → the starter controls the merge; tie at the top plays on', () => {
    let live = toAnswering(start({ target: 1 }, []));
    live = run(live, pl('p1'), { type: 'submit', payload: 'cat' });
    live = run(live, pl('p2'), { type: 'submit', payload: 'cat' });
    live = run(live, pl('p3'), { type: 'submit', payload: 'dog' });
    live = run(live, pl('p4'), { type: 'submit', payload: 'dog' });
    live = tick(live);
    expect(mergeController(live.state)).toBe('p1'); // no admin player in the game → the starter
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'done', rev: 0 } });
    expect(live.state.result!.awards).toEqual({}); // 2 vs 2 → nobody
    live = next(live, 'p1');
    live = next(live, 'p1'); // scoreboard → round 2 (reader p2)
    live = toAnswering(live);
    live = answerAll(live, { p1: 'tea', p2: 'tea', p3: 'milk', p4: 'juice' });
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'done', rev: 0 } });
    live = next(live, 'p2');
    expect(live.scores).toMatchObject({ p1: 1, p2: 1 });
    expect(live.finished).toBeNull(); // two reach the target together → tie at the top → play on
    live = run(live, HOST, { type: 'editScore', scoreKey: 'p2', delta: 1 });
    expect(live.finished?.winners).toEqual(['p2']); // ahead alone → wins
    // timeout with someone silent
    let t = toAnswering(start());
    t = run(t, pl('p1'), { type: 'submit', payload: 'x' });
    now += 31_000;
    t = run(t, { kind: 'system' }, { type: 'tick' });
    expect(t.state.stage).toBe('merging');
    expect(t.state.noAnswer).toEqual(['p2', 'p3', 'p4']);
  });

  it('custom question: written by the reader, placeholders filled when shown, never a card; empty timeout → options again', () => {
    let live = start();
    live = next(live, 'p1');
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'write' } });
    expect(live.state.stage).toBe('writing');
    expect(dispatch(herdGame, live, pl('p1'), { type: 'addTime' }, deps()).ok).toBe(false); // no +30 s while writing
    expect(dispatch(herdGame, live, pl('p1'), { type: 'submit', payload: { question: 'Bad {player' } }, deps()).ok).toBe(false);
    live = run(live, pl('p1'), { type: 'submit', payload: { question: 'What would {player} {player:eat|eat} first?' } });
    live = tick(live);
    expect(live.state.stage).toBe('answering');
    expect(live.state.question).toMatchObject({ kind: 'custom', drawId: null });
    expect(live.state.question!.text).toMatch(/^What would Name-p\d eat first\?$/);
    // empty writing timeout
    let w = start();
    w = next(w, 'p1');
    w = run(w, pl('p1'), { type: 'gameAction', action: { type: 'write' } });
    now += 61_000;
    w = run(w, { kind: 'system' }, { type: 'tick' });
    expect(w.state.stage).toBe('choosing');
  });

  it('reader leaves → next reader gets fresh options; skip round keeps the reader with new options; exhaustion pauses', () => {
    let live = start();
    live = next(live, 'p1');
    const before = [...live.state.offers];
    live = run(live, HOST, { type: 'kick', playerId: 'p1', scope: 'game' });
    expect(live.state.reader).toBe('p2');
    expect(live.state.offers.length).toBe(4);
    live = run(live, HOST, { type: 'skipRound' });
    expect(live.state.reader).toBe('p2');
    expect(live.state.offers.length).toBe(4);
    void before;
    const tiny = snap([q(1)]);
    let ex = createLiveGame(herdGame, { players: P, joinOrder: P, starter: 'p1', settings: { options: 4 } }, deps(tiny));
    ex = dispatch(herdGame, ex, pl('p1'), { type: 'next' }, deps(tiny)).live as LiveGame<HerdState>;
    expect(ex.state.offers.length).toBe(1); // fewer options when fewer are eligible
    ex = dispatch(herdGame, ex, pl('p1'), { type: 'gameAction', action: { type: 'pick', drawId: ex.state.offers[0] } }, deps(tiny)).live as LiveGame<HerdState>;
    for (const p of P) ex = dispatch(herdGame, ex, pl(p), { type: 'submit', payload: 'same' }, deps(tiny)).live as LiveGame<HerdState>;
    now += 3100;
    ex = dispatch(herdGame, ex, { kind: 'system' }, { type: 'tick' }, deps(tiny)).live as LiveGame<HerdState>;
    ex = dispatch(herdGame, ex, pl('p1'), { type: 'gameAction', action: { type: 'done', rev: 0 } }, deps(tiny)).live as LiveGame<HerdState>;
    ex = dispatch(herdGame, ex, pl('p1'), { type: 'next' }, deps(tiny)).live as LiveGame<HerdState>;
    ex = dispatch(herdGame, ex, pl('p1'), { type: 'next' }, deps(tiny)).live as LiveGame<HerdState>;
    expect(ex.state.exhausted).toBe(true);
    expect(ex.paused?.reason).toBe('contentExhausted');
  });

  it("Ranked through the module: +2 biggest, +1 unique second; pink cow off never moves", () => {
    let live = toAnswering(start({ scoring: "ranked", pinkCow: false, target: 10 }));
    live = answerAll(live, { p1: "a", p2: "a", p3: "b", p4: "c" });
    live = run(live, pl("p3"), { type: "gameAction", action: { type: "done", rev: 0 } });
    expect(live.state.result!.awards).toEqual({ p1: 2, p2: 2 }); // second-biggest is a single → nothing
    expect(live.state.result!.cowTo).toBeNull(); // two alone anyway
    live = next(live, "p1");
    live = next(live, "p1");
    live = toAnswering(live);
    live = answerAll(live, { p1: "x", p2: "x", p3: "x", p4: "lonely" });
    live = run(live, pl("p3"), { type: "gameAction", action: { type: "done", rev: 0 } });
    expect(live.state.result!.cowTo).toBeNull(); // exactly one alone, but the pink cow is switched off
    live = next(live, "p2");
    expect(live.state.cow).toBeNull();
    expect(live.scores).toMatchObject({ p1: 4, p2: 4, p3: 2, p4: 0 });
    const v = buildViews(herdGame, live, { now, players: P.map((id) => ({ id }) as never) });
    expect(JSON.stringify(v.projector.game)).not.toMatch(/"hasCow":true/);
  });

  it("restart recovery: the saved game (JSON) resumes mid-merge with the same groups, question and deck", () => {
    let live = toAnswering(start());
    live = answerAll(live, { p1: "Pizza", p2: "pizza", p3: "Soup", p4: "Bread" });
    live = run(live, pl("p3"), { type: "gameAction", action: { type: "merge", groups: ["g2", "g3"], rev: 0 } });
    const saved = JSON.parse(JSON.stringify(live)) as LiveGame<HerdState>;
    expect(saved.state).toEqual(live.state);
    expect(herdGame.deck!(saved.state)).toEqual(live.state.deck);
    const resumed = run(saved, pl("p3"), { type: "gameAction", action: { type: "done", rev: 1 } });
    expect(resumed.state.stage).toBe("reveal");
    expect(resumed.state.result!.groups).toHaveLength(2); // Pizza ×2 and the merged Soup = Bread ×2 survived the restart
    expect(resumed.state.result!.awards).toEqual({}); // tie for biggest → nobody
  });

  it("pause during answering freezes the timer and blocks submissions until resume", () => {
    let live = toAnswering(start());
    live = run(live, HOST, { type: "pause" });
    expect(live.paused).not.toBeNull();
    expect(dispatch(herdGame, live, pl("p1"), { type: "submit", payload: "x" }, deps()).ok).toBe(false);
    now += 60_000; // far past the 30 s answer timer
    const t = dispatch(herdGame, live, { kind: "system" }, { type: "tick" }, deps());
    if (t.ok) live = t.live;
    expect(live.state.stage).toBe("answering");
    live = run(live, pl("p2"), { type: "resume" });
    expect(live.paused).toBeNull();
    live = run(live, pl("p1"), { type: "submit", payload: "x" });
    expect(live.state.stage).toBe("answering");
  });

  // Owner bug report 2026-12-09: same reader twice after Skip round + duplicate round key on the phone.
  const playRound = (live: LiveGame<HerdState>) => {
    live = toAnswering(live);
    live = answerAll(live, { p1: 'cake', p2: 'cake', p3: 'cake', p4: 'pie' });
    return run(live, pl(mergeController(live.state)), { type: 'gameAction', action: { type: 'done', rev: live.state.mergeRev } });
  };
  it('skip during the reveal discards the round: no points, no winning moment, same reader, fresh options', () => {
    let live = playRound(start({ target: 10 }));
    expect(live.state.stage).toBe('reveal');
    live = run(live, HOST, { type: 'skipRound' });
    expect(live.state.stage).toBe('choosing');
    expect(live.state.reader).toBe('p1');
    expect(Object.values(live.scores).every((v) => v === 0)).toBe(true);
    expect(Object.values(live.state.moments).flat()).toHaveLength(0);
  });
  it('a completed round is never replayed: skip on the scoreboard moves on to the next reader exactly once', () => {
    let live = playRound(start({ target: 10 }));
    const phase = live.phaseId;
    live = run(live, pl('p1'), { type: 'next', phaseId: phase }); // reveal → scoreboard (points + moments)
    expect(live.state.stage).toBe('scoreboard');
    expect(dispatch(herdGame, live, pl('p1'), { type: 'next', phaseId: phase }, deps()).ok).toBe(false); // repeated tap
    expect(live.scores.p2).toBe(1);
    live = run(live, HOST, { type: 'skipRound' });
    expect(live.state.reader).toBe('p2');
    expect(live.state.round).toBe(2);
    expect(live.scores.p2).toBe(1);
    // round 2 completes: moments have one entry per completed round, unique ids
    live = playRound(live);
    live = run(live, pl('p2'), { type: 'next' });
    const ids = live.state.moments.p2!.map((m) => m.id);
    expect(ids).toEqual(['r1', 'r2']);
    expect(new Set(ids).size).toBe(ids.length);
    expect(live.state.moments.p2![0]!.question).toContain('Synthetic herd question');
    // restart (JSON round-trip) keeps exactly the same results
    const restored = JSON.parse(JSON.stringify(live)) as LiveGame<HerdState>;
    expect(restored.state.moments).toEqual(live.state.moments);
    expect(restored.scores).toEqual(live.scores);
  });
});
