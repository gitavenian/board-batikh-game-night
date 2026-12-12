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

  it('everyone tied after the last round → one more complete Guesser rotation (scores kept), then the normal rules', () => {
    let live = start(content, P, 'p2', { scoreboardEvery: 'never' });
    live = run(live, pl('p2'), { type: 'next' });
    for (let r = 0; r < 5; r += 1) {
      live = toResult(live);
      live = run(live, pl(lead(live)), { type: 'next' });
    }
    // 0 : 0 : 0 : 0 : 0 → an extra rotation instead of a five-way shared win
    expect(live.finished).toBeNull();
    expect(live.state.extraRotation).toBe(true);
    expect(live.state.stage).toBe('choosing');
    expect(live.state.round).toBe(6);
    for (let r = 0; r < 5; r += 1) {
      live = toResult(live);
      live = run(live, pl(lead(live)), { type: 'next' });
    }
    expect(live.finished?.winners.sort()).toEqual([...P].sort()); // still all tied → shared win (pending owner rule)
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
