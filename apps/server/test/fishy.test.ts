import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { fishyGame, scoreRound, topScorers, type FishyState } from '../src/modules/games/fishy/fishy';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/** Sounds Fishy (decisions.md §9 + owner brief 2026-12-10). SYNTHETIC questions and answers only. */
describe('Sounds Fishy scoring (full original rules)', () => {
  // exhaustive: every fish count 2..8, every removal order prefix, compared with an independent calculation
  it('matches the rules for every number of removed herrings / Kipper / stop', () => {
    for (let fishN = 2; fishN <= 8; fishN += 1) {
      const fish = Array.from({ length: fishN }, (_, i) => `f${i}`);
      for (let k = 0; k < fishN; k += 1) {
        const roles = Object.fromEntries(fish.map((f, i) => [f, i === k ? 'kipper' : 'herring'])) as Record<string, 'kipper' | 'herring'>;
        const herrings = fish.filter((f) => roles[f] === 'herring');
        for (let removedHerrings = 0; removedHerrings <= herrings.length; removedHerrings += 1) {
          for (const kipperToo of [false, true]) {
            if (kipperToo && removedHerrings === herrings.length) continue; // round already ended (all herrings)
            const removed = [...herrings.slice(0, removedHerrings), ...(kipperToo ? [fish[k]!] : [])];
            const { points, outcome } = scoreRound('g', roles, removed);
            const allHerrings = removedHerrings === herrings.length;
            expect(points.g).toBe(kipperToo ? 0 : removedHerrings + (allHerrings ? 1 : 0));
            for (const h of herrings) expect(points[h]).toBe(removed.includes(h) ? 0 : removed.length);
            expect(points[fish[k]!]).toBe(kipperToo ? fishN - removed.length : 0);
            expect(outcome).toBe(kipperToo ? 'kipperCaught' : allHerrings ? 'allHerrings' : 'stopped');
          }
        }
      }
    }
  });
  it('the approved example: 8 fish, 4 herrings removed, then the Kipper → Guesser 0, Kipper +3, standing herrings +5', () => {
    const roles = { a: 'herring', b: 'herring', c: 'herring', d: 'herring', e: 'herring', f: 'herring', g2: 'herring', k: 'kipper' } as const;
    const { points } = scoreRound('g', roles, ['a', 'b', 'c', 'd', 'k']);
    expect(points).toMatchObject({ g: 0, k: 3, e: 5, f: 5, g2: 5, a: 0 });
  });
  it('top scorers: single winner or the tied group', () => {
    expect(topScorers(['a', 'b', 'c'], { a: 5, b: 3, c: 5 })).toEqual(['a', 'c']);
    expect(topScorers(['a', 'b'], { a: 2, b: 1 })).toEqual(['a']);
  });
});

describe('Sounds Fishy module in the shared engine', () => {
  const P = ['p1', 'p2', 'p3', 'p4', 'p5'];
  let now = 9_000_000;
  const q = (i: number, extra: Partial<SnapshotCard> = {}): SnapshotCard => ({ id: `q${i}`, cardId: `SY-Q${i}`, game: 'fishy', cardType: 'question', language: 'en', tone: null, fields: { text: `Synthetic question ${i}?`, answer: `SECRET-ANSWER-${i}` }, fillTiming: null, translationAr: { text: `سؤال ${i}؟`, answer: `جواب-سري-${i}` }, slots: [], ...extra });
  const snap = (cards: SnapshotCard[], seenBy: Record<string, string[]> = {}, players = P): ContentSnapshot => ({ game: 'fishy', playthroughId: 'pt', players: players.map((id) => ({ id, names: { en: `Name-${id}` }, pronoun: 'he' })), cards, restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy, askedAbout: {} });
  const content = snap(Array.from({ length: 30 }, (_, i) => q(i)));
  const deps = (c: ContentSnapshot = content) => ({ now, rng: seededRng(5), content: c });
  const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
  const HOST: Actor = { kind: 'host' };
  const SYS: Actor = { kind: 'system' };
  const run = (live: LiveGame<FishyState>, actor: Actor, cmd: EngineCommand, c?: ContentSnapshot) => {
    const r = dispatch(fishyGame, live, actor, cmd, deps(c));
    if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
    return r.live;
  };
  const code = (live: LiveGame<FishyState>, actor: Actor, cmd: EngineCommand, c?: ContentSnapshot) => {
    const r = dispatch(fishyGame, live, actor, cmd, deps(c));
    return r.ok ? 'ok' : r.code;
  };
  const tick = (live: LiveGame<FishyState>, ms: number, c?: ContentSnapshot) => {
    now += ms;
    return run(live, SYS, { type: 'tick' }, c);
  };
  const start = (c: ContentSnapshot = content, players = P, starter = 'p2', settings: Record<string, unknown> = {}) =>
    createLiveGame(fishyGame, { players, joinOrder: players, starter, settings: { thinkSeconds: 15, writeSeconds: 30, options: 2, showExample: true, scoreboardEvery: '1', ...settings } }, deps(c));
  const views = (live: LiveGame<FishyState>) => buildViews(fishyGame, live, { now, players: live.players.map((id) => ({ id }) as never) });
  const g = (live: LiveGame<FishyState>, p: string) => views(live).players[p]!.game!.game as Record<string, unknown>;
  const ga = (live: LiveGame<FishyState>, p: string, action: unknown, c?: ContentSnapshot) => run(live, pl(p), { type: 'gameAction', action }, c);
  const lead = (live: LiveGame<FishyState>) => live.state.guessers[0]!;
  /** choose the first option → think (timer) → everyone speaks → removing */
  const toRemoving = (live: LiveGame<FishyState>, c?: ContentSnapshot) => {
    if (live.state.stage === 'intro') live = run(live, pl(lead(live)), { type: 'next' }, c);
    live = ga(live, lead(live), { type: 'pick', drawId: live.state.offers[0] }, c);
    live = tick(live, 15_100, c);
    for (const f of live.state.fish) live = ga(live, lead(live), { type: 'speak', player: f }, c);
    return ga(live, lead(live), { type: 'startRemoving' }, c);
  };
  const kipperOf = (s: FishyState) => Object.keys(s.roles).find((p) => s.roles[p] === 'kipper')!;

  it('Guesser order = join order from the rotating starter; everyone guesses once (rounds = players)', () => {
    const live = start();
    expect(live.state.order).toEqual(['p2', 'p3', 'p4', 'p5', 'p1']);
    expect(views(live).projector.game!.game).toMatchObject({ rounds: 5 });
  });

  it('choosing: options only for the Guesser, never the answer; only the picked question becomes Seen; roles + answer privacy', () => {
    let live = run(start(), pl('p2'), { type: 'next' });
    expect(live.state.stage).toBe('choosing');
    const opts = g(live, 'p2').options as { drawId: string; text: string }[];
    expect(opts).toHaveLength(2);
    const all = JSON.stringify(views(live));
    expect(all).not.toContain('SECRET-ANSWER'); // nobody has an answer while choosing
    for (const p of ['p1', 'p3', 'p4', 'p5']) expect(JSON.stringify(g(live, p))).not.toContain('Synthetic question');
    expect(JSON.stringify(views(live).projector)).not.toContain('Synthetic question');
    const [chosen, other] = live.state.offers;
    live = ga(live, 'p2', { type: 'pick', drawId: chosen });
    const seen = live.state.deck!.seenAdded;
    expect(seen).toHaveLength(1);
    expect(seen[0]!.players.sort()).toEqual([...P].sort()); // everyone playing
    expect(seen[0]!.card).toBe(live.state.deck!.draws[chosen!]!.card);
    expect(live.state.deck!.draws[other!]?.status ?? 'released').toBe('released'); // the unselected option goes back to the pool unseen
    // fish: 1 Kipper + 3 herrings, roles private, answer for fish only
    expect(live.state.fish).toHaveLength(4);
    expect(Object.values(live.state.roles).filter((r) => r === 'kipper')).toHaveLength(1);
    const v = views(live);
    expect(JSON.stringify(v.projector)).not.toMatch(/SECRET-ANSWER|kipper|herring/);
    expect(JSON.stringify(g(live, 'p2'))).not.toContain('SECRET-ANSWER'); // the Guesser never
    for (const f of live.state.fish) {
      const mine = g(live, f);
      expect(mine.role).toBe(live.state.roles[f]);
      expect(mine.answer).toMatch(/^SECRET-ANSWER-/);
      expect(mine.answerAr).toMatch(/^جواب/);
      for (const other2 of live.state.fish.filter((x) => x !== f)) expect(JSON.stringify((mine.fish as { id: string; role: unknown }[]).find((x) => x.id === other2))).toContain('"role":null');
    }
  });

  it('answers: Guesser picks speakers, each once; removal only after everyone spoke; duplicates refused; exact points once', () => {
    let live = run(start(), pl('p2'), { type: 'next' });
    live = ga(live, 'p2', { type: 'pick', drawId: live.state.offers[0] });
    expect(code(live, pl('p2'), { type: 'gameAction', action: { type: 'speak', player: live.state.fish[0] } })).toBe('wrongPhase'); // thinking
    live = tick(live, 15_100);
    expect(live.state.stage).toBe('answers');
    expect(code(live, pl('p3'), { type: 'gameAction', action: { type: 'speak', player: live.state.fish[0] } })).toBe('notYourTurn');
    live = ga(live, 'p2', { type: 'speak', player: live.state.fish[0] });
    expect(code(live, pl('p2'), { type: 'gameAction', action: { type: 'speak', player: live.state.fish[0] } })).toBe('invalidPayload');
    expect(code(live, pl('p2'), { type: 'gameAction', action: { type: 'startRemoving' } })).toBe('wrongPhase'); // not everyone spoke
    for (const f of live.state.fish.slice(1)) live = ga(live, 'p2', { type: 'speak', player: f });
    live = ga(live, 'p2', { type: 'startRemoving' });
    const k = kipperOf(live.state);
    const herrings = live.state.fish.filter((f) => f !== k);
    live = ga(live, 'p2', { type: 'remove', player: herrings[0] });
    expect(code(live, pl('p2'), { type: 'gameAction', action: { type: 'remove', player: herrings[0] } })).toBe('invalidPayload'); // already caught
    expect(views(live).projector.game!.game).toMatchObject({ runningPoints: 1 });
    live = ga(live, 'p2', { type: 'stop' });
    expect(live.state.stage).toBe('result');
    expect(live.scores.p2).toBe(1);
    for (const h of herrings.slice(1)) expect(live.scores[h]).toBe(1); // standing: +1 per fish removed
    expect(live.scores[herrings[0]!] ?? 0).toBe(0);
    expect(live.scores[k] ?? 0).toBe(0);
    expect(JSON.stringify(views(live).projector)).toContain('SECRET-ANSWER'); // public only now
    expect(code(live, pl('p2'), { type: 'gameAction', action: { type: 'stop' } })).toBe('wrongPhase'); // no second award
    live = run(live, pl('p2'), { type: 'next' });
    expect(live.state.stage).toBe('scoreboard');
    live = run(live, pl('p2'), { type: 'next' });
    expect(live.state.guessers).toEqual(['p3']); // next in the fixed order (not the round winner)
  });

  it('removing every herring ends the round with the bonus; hitting the Kipper early → Guesser 0', () => {
    let live = toRemoving(run(start(), pl('p2'), { type: 'next' }));
    const k = kipperOf(live.state);
    for (const h of live.state.fish.filter((f) => f !== k)) live = ga(live, 'p2', { type: 'remove', player: h });
    expect(live.state.outcome).toBe('allHerrings');
    expect(live.scores.p2).toBe(4); // 3 herrings + bonus
    let live2 = toRemoving(run(start(), pl('p2'), { type: 'next' }));
    const k2 = kipperOf(live2.state);
    const h2 = live2.state.fish.filter((f) => f !== k2);
    live2 = ga(live2, 'p2', { type: 'remove', player: h2[0] });
    live2 = ga(live2, 'p2', { type: 'remove', player: k2 });
    expect(live2.state.outcome).toBe('kipperCaught');
    expect(live2.scores.p2 ?? 0).toBe(0);
    expect(live2.scores[k2]).toBe(2); // 2 still standing
    expect(live2.scores[h2[1]!]).toBe(2); // 2 removed (incl. the Kipper)
  });

  it('strict Seen: a question the Guesser has seen is never offered; fewer options when few remain; Personal always works', () => {
    const cards = [q(1), q(2), q(3)];
    const c = snap(cards, { p2: ['q1', 'q2'] });
    const live = run(start(c), pl('p2'), { type: 'next' }, c);
    expect(live.state.offers).toHaveLength(1);
    expect(live.state.deck!.draws[live.state.offers[0]!]!.card).toBe('q3');
    const c0 = snap(cards, { p2: ['q1', 'q2', 'q3'] });
    let none = run(start(c0), pl('p2'), { type: 'next' }, c0);
    expect(none.state.offers).toHaveLength(0);
    expect(none.state.stage).toBe('choosing');
    // Personal: a random non-Guesser writes question + answer; temporary; never Seen
    none = ga(none, 'p2', { type: 'personal' }, c0);
    const w = none.state.writer!;
    expect(w).not.toBe('p2');
    expect(g(none, w).isWriter).toBe(true);
    expect(code(none, pl('p3' === w ? 'p4' : 'p3'), { type: 'submit', payload: { question: 'x?', answer: 'y' } }, c0)).toBe('notYourTurn');
    none = run(none, pl(w), { type: 'submit', payload: { question: 'What did Name-p1 eat today?', answer: 'PERSONAL-SECRET' } }, c0);
    none = tick(none, 3100, c0);
    expect(none.state.stage).toBe('thinking');
    expect(none.state.question!.kind).toBe('personal');
    expect(none.state.deck!.seenAdded).toHaveLength(0);
    expect(JSON.stringify(g(none, 'p2'))).not.toContain('PERSONAL-SECRET');
    expect(Object.keys(none.state.roles)).toContain(w); // the writer is a fish too
    // writing timer ends with nothing → back to the options
    let empty = ga(run(start(c0), pl('p2'), { type: 'next' }, c0), 'p2', { type: 'personal' }, c0);
    empty = tick(empty, 30_100, c0);
    expect(empty.state.stage).toBe('choosing');
    void live;
  });

  it('restart keeps question, secret roles, speakers and removals (no re-randomising); points never doubled', () => {
    let live = toRemoving(run(start(), pl('p2'), { type: 'next' }));
    const h = live.state.fish.find((f) => live.state.roles[f] === 'herring')!;
    live = ga(live, 'p2', { type: 'remove', player: h });
    const back = restoreAfterCrash(JSON.parse(JSON.stringify(live)), fishyGame);
    expect(back.state.roles).toEqual(live.state.roles);
    expect(back.state.question).toEqual(live.state.question);
    expect(back.state.removed).toEqual([h]);
    expect(back.paused?.reason).toBe('crashRecovery');
    let r = run(back, pl('p3'), { type: 'resume' });
    r = ga(r, 'p2', { type: 'stop' });
    const after = restoreAfterCrash(JSON.parse(JSON.stringify(r)), fishyGame);
    expect(after.scores).toEqual(r.scores);
    expect(after.state.completed).toEqual(['r1']);
  });

  it('skip: unfinished → same Guesser, fresh options, nobody scores; completed → next Guesser exactly once', () => {
    let live = toRemoving(run(start(), pl('p2'), { type: 'next' }));
    live = ga(live, 'p2', { type: 'remove', player: live.state.fish.find((f) => live.state.roles[f] === 'herring') });
    live = run(live, HOST, { type: 'skipRound' });
    expect(live.state.stage).toBe('choosing');
    expect(live.state.guessers).toEqual(['p2']);
    expect(Object.values(live.scores).every((v) => v === 0)).toBe(true);
    live = toRemoving(live);
    live = ga(live, 'p2', { type: 'stop' });
    live = run(live, HOST, { type: 'skipRound' });
    expect(live.state.guessers).toEqual(['p3']);
    expect(live.state.completed).toEqual(['r1']);
  });

  it('tiebreak: tied players guess together on a question unseen by all of them; picks hidden until all locked; right ones win, all right / all wrong → all win', () => {
    const P3 = ['a', 'b', 'c', 'd', 'e'];
    const c = snap([q(1), q(2), q(3), q(4), q(5), q(6), q(7)], { a: ['q1'], b: ['q2'] }, P3);
    const playAll = () => {
      let live = start(c, P3, 'a');
      live = run(live, pl('a'), { type: 'next' }, c);
      // 5 rounds; everyone stops immediately (nobody scores) → then edit scores so a + b tie at the top
      for (let i = 0; i < 5; i += 1) {
        live = toRemoving(live, c);
        live = ga(live, lead(live), { type: 'stop' }, c);
        if (i === 4) {
          live = run(live, HOST, { type: 'editScore', scoreKey: 'a', delta: 3 }, c);
          live = run(live, HOST, { type: 'editScore', scoreKey: 'b', delta: 3 }, c);
        }
        live = run(live, pl(lead(live)), { type: 'next' }, c);
        if (live.state.stage === 'scoreboard') live = run(live, pl(lead(live)), { type: 'next' }, c);
      }
      return live;
    };
    let live = playAll();
    expect(live.finished).toBeNull();
    expect(live.state.tiebreak).toBe(true);
    expect(live.state.guessers).toEqual(['a', 'b']);
    expect(live.state.fish.sort()).toEqual(['c', 'd', 'e']);
    const card = live.state.question!.drawId ? live.state.deck!.draws[live.state.question!.drawId]!.card : null;
    expect(['q1', 'q2']).not.toContain(card); // unseen by every tied player
    live = tick(live, 15_100, c);
    for (const f of live.state.fish) live = ga(live, 'a', { type: 'speak', player: f }, c);
    live = ga(live, 'a', { type: 'startRemoving' }, c);
    expect(live.state.stage).toBe('picking');
    const k = kipperOf(live.state);
    const wrong = live.state.fish.find((f) => f !== k)!;
    live = run(live, pl('a'), { type: 'submit', payload: { kipper: k } }, c);
    expect(JSON.stringify(views(live).players.b!.game)).not.toContain(`"myPick":"${k}"`); // b cannot see a's pick
    expect(views(live).projector.game!.game).toMatchObject({ picks: null });
    live = run(live, pl('b'), { type: 'submit', payload: { kipper: wrong } }, c);
    live = tick(live, 3100, c);
    expect(live.state.stage).toBe('tiebreakResult');
    expect(views(live).projector.game!.game).toMatchObject({ picks: { a: k, b: wrong } });
    live = run(live, pl('a'), { type: 'next' }, c);
    expect(live.finished?.winners).toEqual(['a']);
    // all wrong → both win
    let l2 = playAll();
    l2 = tick(l2, 15_100, c);
    for (const f of l2.state.fish) l2 = ga(l2, 'a', { type: 'speak', player: f }, c);
    l2 = ga(l2, 'a', { type: 'startRemoving' }, c);
    const k2 = kipperOf(l2.state);
    const w2 = l2.state.fish.find((f) => f !== k2)!;
    l2 = run(l2, pl('a'), { type: 'submit', payload: { kipper: w2 } }, c);
    l2 = run(l2, pl('b'), { type: 'submit', payload: { kipper: w2 } }, c);
    l2 = run(tick(l2, 3100, c), pl('a'), { type: 'next' }, c);
    expect(l2.finished?.winners?.sort()).toEqual(['a', 'b']);
  });

  it('a single top scorer after every round wins; Guesser leaving mid-round → next Guesser; no-limit thinking ends by the Guesser', () => {
    let live = start(content, ['p1', 'p2', 'p3'], 'p1', { thinkSeconds: 'noLimit' });
    live = run(live, pl('p1'), { type: 'next' });
    live = ga(live, 'p1', { type: 'pick', drawId: live.state.offers[0] });
    expect(live.timer.kind).toBe('noLimit');
    now += 3_600_000;
    expect(code(live, SYS, { type: 'tick' })).not.toBe('ok');
    expect(code(live, pl('p2'), { type: 'addTime' })).not.toBe('ok');
    live = run(live, pl('p1'), { type: 'next' });
    expect(live.state.stage).toBe('answers');
    live = run(live, pl('p1'), { type: 'leave' });
    expect(live.state.guessers).toEqual(['p2']);
    expect(live.state.stage).toBe('choosing');
  });

  // ── Game length, periodic scoreboards and Score Check (owner 2026-12-13) ────────────────────────────────────
  /** Plays the current regular round to its result: the Guesser removes nobody and banks straight away (0 points). */
  const toResult = (live: LiveGame<FishyState>, c?: ContentSnapshot) => ga(toRemoving(live, c), lead(live), { type: 'stop' }, c);

  it('game length: everyone guesses twice (equal turns); default halfway standings appear once, timed', () => {
    let live = start(content, P, 'p2', { rotations: 2, scoreboardEvery: 'half' });
    live = run(live, pl('p2'), { type: 'next' });
    const guessers: string[] = [];
    let boards = 0;
    for (let r = 0; r < 10; r += 1) {
      guessers.push(lead(live));
      live = toResult(live);
      live = run(live, pl(lead(live)), { type: 'next' });
      if (live.state.stage === 'scoreboard') {
        boards += 1;
        expect(live.state.log.filter((l) => !l.tiebreak)).toHaveLength(5); // halfway of 10 turns
        live = tick(live, 10_100);
      }
    }
    expect(boards).toBe(1);
    for (const p of P) expect(guessers.filter((x) => x === p)).toHaveLength(2);
    expect(guessers.slice(0, 5)).toEqual(guessers.slice(5)); // same order in both rotations
  });

  /** one regular round where the Guesser stops at once (nobody scores) → Next */
  const zeroRound = (live: LiveGame<FishyState>, c?: ContentSnapshot) => run(toResult(live, c), pl(lead(live)), { type: 'next' }, c);

  it('SF-1/SF-2: everyone tied → another COMPLETE Guesser rotation, repeated while all tied, scores kept, equal turns', () => {
    let live = start(content, P, 'p2', { scoreboardEvery: 'never' });
    live = run(live, pl('p2'), { type: 'next' });
    const turns: Record<string, number> = {};
    for (let r = 0; r < 15; r += 1) {
      turns[lead(live)] = (turns[lead(live)] ?? 0) + 1;
      live = zeroRound(live);
    }
    // 0 : 0 : 0 : 0 : 0 after three rotations → no shared win, a fourth rotation
    expect(live.finished).toBeNull();
    expect(live.state.extraRotations).toBe(3);
    expect(live.state.round).toBe(16);
    expect(Object.values(turns)).toEqual([3, 3, 3, 3, 3]);
    // p4 takes the lead early in the rotation: the rotation still finishes, then p4 wins
    live = toResult(live);
    live = run(live, HOST, { type: 'editScore', scoreKey: 'p4', delta: 2 });
    expect(live.finished).toBeNull();
    live = run(live, pl(lead(live)), { type: 'next' });
    for (let r = 0; r < 4; r += 1) {
      expect(live.finished).toBeNull();
      live = zeroRound(live);
    }
    expect(live.finished?.winners).toEqual(['p4']);
  });

  it('halfway standings are rounded DOWN: 5 rounds → after round 2 (9 → 4); fixed intervals unchanged', () => {
    let live = start(content, P, 'p2', { scoreboardEvery: 'half' });
    live = run(live, pl('p2'), { type: 'next' });
    const boards: number[] = [];
    for (let r = 1; r <= 5; r += 1) {
      live = run(toResult(live), pl(lead(live)), { type: 'next' });
      if (live.state.stage === 'scoreboard') {
        boards.push(r);
        live = run(live, pl(lead(live)), { type: 'next' });
      }
    }
    expect(boards).toEqual([2]);
  });

  it('SF-4 target mode: checked only when a rotation ends; crossing mid-rotation finishes the rotation; nobody there → another rotation', () => {
    let live = start(content, P, 'p2', { scoreboardEvery: 'never', lengthMode: 'target', targetScore: 6, rotations: 2 });
    expect(views(live).projector.game!.game).toMatchObject({ lengthMode: 'target', target: 6, rounds: 5 });
    live = run(live, pl('p2'), { type: 'next' });
    for (let r = 0; r < 5; r += 1) live = zeroRound(live); // nobody reached 6 → another rotation (not a tie stop)
    expect(live.finished).toBeNull();
    expect(live.state.extraRotations).toBe(1);
    // round 7 (2nd of the rotation): p3 jumps past the target — the other Guessers still get their turn
    live = zeroRound(live);
    live = toResult(live);
    live = run(live, HOST, { type: 'editScore', scoreKey: 'p3', delta: 7 });
    live = run(live, pl(lead(live)), { type: 'next' });
    for (let r = 0; r < 3; r += 1) {
      expect(live.finished).toBeNull();
      live = zeroRound(live);
    }
    expect(live.finished?.winners).toEqual(['p3']);
    // the setting range is 6–20 (default 10); the module clamps anything else
    expect(fishyGame.settingsSpec.targetScore).toMatchObject({ default: 10, min: 6, max: 20 });
    expect(start(content, P, 'p2', { lengthMode: 'target', targetScore: 25 }).state.target).toBe(20);
    expect(start(content, P, 'p2', {}).state.lengthMode).toBe('rotations');
  });

  it('SF-4 target mode: tied leaders at/over the target → the normal tie rules; everyone tied → another rotation', () => {
    let live = start(content, P, 'p2', { scoreboardEvery: 'never', lengthMode: 'target', targetScore: 6 });
    live = run(live, pl('p2'), { type: 'next' });
    for (let r = 0; r < 4; r += 1) live = zeroRound(live);
    live = toResult(live);
    for (const p of P) live = run(live, HOST, { type: 'editScore', scoreKey: p, delta: 6 });
    live = run(live, pl(lead(live)), { type: 'next' });
    expect(live.finished).toBeNull();
    expect(live.state.extraRotations).toBe(1); // all tied at 6 → another rotation
    for (let r = 0; r < 4; r += 1) live = zeroRound(live);
    live = toResult(live);
    live = run(live, HOST, { type: 'editScore', scoreKey: 'p1', delta: 1 });
    live = run(live, HOST, { type: 'editScore', scoreKey: 'p2', delta: 1 });
    live = run(live, pl(lead(live)), { type: 'next' });
    expect(live.state.tiebreak).toBe(true); // p1 & p2 tied on 7, three others → the normal tiebreaker
    expect([...live.state.guessers].sort()).toEqual(['p1', 'p2']);
  });

  /** play the regular game to its end with p1–p4 tied on 2 and p5 on 0 → the SF-3 special round */
  const toSpecial = (c: ContentSnapshot = content) => {
    let live = start(c, P, 'p2', { scoreboardEvery: 'never' });
    live = run(live, pl('p2'), { type: 'next' }, c);
    for (let r = 0; r < 4; r += 1) live = zeroRound(live, c);
    live = toResult(live, c);
    for (const p of ['p1', 'p2', 'p3', 'p4']) live = run(live, HOST, { type: 'editScore', scoreKey: p, delta: 2 }, c);
    return run(live, pl(lead(live)), { type: 'next' }, c);
  };

  it('SF-3: exactly one non-tied player → they guess one normal round; the tied players are the fish (random Kipper)', () => {
    const live = toSpecial();
    expect(live.finished).toBeNull();
    expect(live.state.stage).toBe('choosing');
    expect(live.state.guessers).toEqual(['p5']);
    expect([...live.state.special!].sort()).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(live.state.tiebreak).toBe(false);
    // options only on the Guesser's phone
    expect((g(live, 'p5').options as unknown[]).length).toBeGreaterThan(0);
    expect(g(live, 'p1').options ?? []).toEqual([]);
    const dealt = ga(live, 'p5', { type: 'pick', drawId: live.state.offers[0] });
    expect(Object.keys(dealt.state.roles).sort()).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(Object.values(dealt.state.roles).filter((r) => r === 'kipper')).toHaveLength(1);
    // each fish sees only their own role; the projector sees no role yet
    for (const p of ['p1', 'p2', 'p3', 'p4']) expect(g(dealt, p).myRole ?? g(dealt, p).role).toBe(dealt.state.roles[p]);
    const proj = views(dealt).projector.game!.game as { fish: { role: unknown }[]; special: string[] };
    expect(proj.fish.every((f) => f.role === null)).toBe(true);
    expect(proj.special.sort()).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(g(dealt, 'p5').role ?? null).toBeNull();
  });

  it('SF-3 scoring: ordinary round points decide among the tied only; totals unchanged; the Guesser cannot win; equal → shared', () => {
    let live = toSpecial();
    const before = { ...live.scores };
    live = toRemoving(live);
    const herrings = live.state.fish.filter((f) => live.state.roles[f] === 'herring');
    live = ga(live, 'p5', { type: 'remove', player: herrings[0] });
    live = ga(live, 'p5', { type: 'stop' });
    expect(live.state.stage).toBe('result');
    expect(live.scores).toEqual(before); // the special round does not change the totals
    const n1 = run(live, pl('p5'), { type: 'next' });
    // independent check: the two herrings still standing earned +1 each (1 fish removed); Kipper 0; removed herring 0
    expect(n1.finished!.winners.sort()).toEqual(herrings.slice(1).sort());
    expect(n1.finished!.winners).not.toContain('p5');
    // duplicate Next after the end is refused; nothing changes
    expect(code(n1, pl('p5'), { type: 'next' })).not.toBe('ok');
    expect(n1.scores).toEqual(before);

    // Kipper caught first → Kipper +3 (three fish standing), herrings +1 → the Kipper wins alone
    let k = toRemoving(toSpecial());
    const kipper = kipperOf(k.state);
    k = ga(k, 'p5', { type: 'remove', player: kipper });
    k = run(k, pl('p5'), { type: 'next' });
    expect(k.finished!.winners).toEqual([kipper]);

    // stop at once → every tied fish earned 0 → all four share (approved)
    let z = toRemoving(toSpecial());
    z = ga(z, 'p5', { type: 'stop' });
    z = run(z, pl('p5'), { type: 'next' });
    expect(z.finished!.winners.sort()).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  it('SF-3: options are unseen by the Guesser; crash restore keeps the special round and its secret roles', () => {
    const seen = snap(Array.from({ length: 30 }, (_, i) => q(i)), { p5: Array.from({ length: 27 }, (_, i) => `q${i}`) });
    let live = toSpecial(seen);
    const offered = (g(live, 'p5').options as { text: string }[]).map((o) => o.text);
    for (const t of offered) expect(Number(t.match(/\d+/)![0])).toBeGreaterThanOrEqual(27);
    live = ga(live, 'p5', { type: 'pick', drawId: live.state.offers[0] }, seen);
    const restored = restoreAfterCrash(JSON.parse(JSON.stringify(live)) as LiveGame<FishyState>, fishyGame);
    expect(restored.paused).toBeTruthy(); // crash resume → paused (shared rule)
    expect(restored.state.special).toEqual(live.state.special);
    expect(restored.state.roles).toEqual(live.state.roles);
  });

  it('SF-3: a tied fish leaving restarts the tie check; the special Guesser leaving → all tied → another rotation', () => {
    let live = toRemoving(toSpecial());
    const kipper = kipperOf(live.state);
    live = run(live, HOST, { type: 'kick', playerId: kipper, scope: 'game' } as EngineCommand);
    expect(live.state.special?.includes(kipper) ?? false).toBe(false);
    expect(live.state.guessers).toEqual(['p5']); // three tied left + p5 → a fresh special round
    let g2 = toSpecial();
    g2 = run(g2, HOST, { type: 'kick', playerId: 'p5', scope: 'game' } as EngineCommand);
    expect(g2.state.special ?? null).toBeNull();
    expect(g2.state.extraRotations).toBe(1); // only tied players left → another complete rotation
  });

  it('host ends early while players are tied: Leader wins → tied leaders share; Cancel → nobody', () => {
    for (const mode of ['leaderWins', 'cancel'] as const) {
      let live = start(content, P, 'p2', { scoreboardEvery: 'never' });
      live = run(live, pl('p2'), { type: 'next' });
      live = run(live, HOST, { type: 'editScore', scoreKey: 'p1', delta: 3 });
      live = run(live, HOST, { type: 'editScore', scoreKey: 'p3', delta: 3 });
      live = run(live, HOST, { type: 'endGame', mode });
      expect(live.finished!.winners.sort()).toEqual(mode === 'cancel' ? [] : ['p1', 'p3']);
    }
  });

  it('Score Check: the current Guesser on a completed regular result; view-only; others refused', () => {
    let live = start(content, P, 'p2', { scoreboardEvery: 'never' });
    live = run(live, pl('p2'), { type: 'next' });
    live = toResult(live);
    const id = fishyGame.phase(live.state).id;
    expect(code(live, pl('p3'), { type: 'gameAction', action: { type: 'scoreCheck', open: true } })).toBe('notYourTurn');
    live = ga(live, lead(live), { type: 'scoreCheck', open: true });
    expect((views(live).projector.game!.game as { scoreCheck: Record<string, number> | null }).scoreCheck).not.toBeNull();
    expect(fishyGame.phase(live.state).id).toBe(id);
    expect(live.state.stage).toBe('result');
    live = ga(live, lead(live), { type: 'scoreCheck', open: false });
    const before = live.state.turn;
    live = run(live, pl(lead(live)), { type: 'next' });
    expect(live.state.stage).toBe('choosing'); // one tap → the next Guesser
    expect(live.state.turn).toBe(before + 1);
  });
});
