import { describe, expect, it } from 'vitest';
import { createLiveGame, buildViews, dispatch, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { herdGame, type HerdState } from '../src/modules/games/herd/herd';
import { herdWinner } from '../src/modules/games/herd/herd-rules';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/**
 * HM-LOGIC-01 (owner 2026-12-16): winner eligibility with the pink cow, reached through NORMAL rounds
 * (answers → groups → reveal → the reader's Next), Classic and Ranked. Target 3; p3 holds the pink cow.
 * Approved rule: the cow holder is excluded; a single highest eligible player at/above the target wins;
 * tied eligible leaders at/above the target play on; no extra-round limit; Finish → Leader wins = shared,
 * cow ignored. SYNTHETIC players and questions only.
 */
const P = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
let now = 5_000_000;
const q = (i: number): SnapshotCard => ({ id: `c${i}`, cardId: `HM-SY-${i}`, game: 'herd', cardType: 'question', language: 'en', tone: 'general', fields: { text: `Synthetic herd question ${i}?` }, fillTiming: null, translationAr: null, slots: [] });
const content: ContentSnapshot = { game: 'herd', playthroughId: 'pt', players: P.map((id) => ({ id, names: { en: `Name-${id}` }, pronoun: 'he' })), cards: Array.from({ length: 40 }, (_, i) => q(i)), restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy: {}, askedAbout: {} } as unknown as ContentSnapshot;
const deps = () => ({ now, rng: seededRng(11), content });
const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
const HOST: Actor = { kind: 'host' };
const run = (live: LiveGame<HerdState>, actor: Actor, cmd: EngineCommand) => {
  const r = dispatch(herdGame, live, actor, cmd, deps());
  if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
  return r.live;
};

/** One complete normal round with these answers; the reader's Next applies points + cow and checks the winner. */
function playRound(live: LiveGame<HerdState>, answers: Record<string, string>): LiveGame<HerdState> {
  if (live.state.stage === 'intro') live = run(live, pl(live.state.starter), { type: 'next' });
  if (live.state.stage === 'scoreboard') live = run(live, pl(live.state.reader), { type: 'next' });
  live = run(live, pl(live.state.reader), { type: 'gameAction', action: { type: 'pick', drawId: live.state.offers[0] } });
  for (const [p, a] of Object.entries(answers)) live = run(live, pl(p), { type: 'submit', payload: a });
  now += 3100;
  live = run(live, { kind: 'system' }, { type: 'tick' });
  expect(live.state.stage).toBe('merging');
  live = run(live, pl(live.state.starter), { type: 'gameAction', action: { type: 'done', rev: 0 } }); // no merges
  expect(live.state.stage).toBe('reveal');
  return run(live, pl(live.state.reader), { type: 'next' });
}

/**
 * Answers giving p1..p3 exactly these round points through the real scoring (Classic: herd +1;
 * Ranked: herd +2, unique second group +1). Fillers p4–p8 keep the herd the unique biggest group and
 * make sure the cow does NOT move (never exactly one player alone).
 */
function answersFor(delta: [number, number, number], scoring: 'classic' | 'ranked'): Record<string, string> {
  const top = scoring === 'ranked' ? 2 : 1;
  const a: Record<string, string> = { p4: 'herd', p5: 'herd', p6: 'herd' };
  const alone: string[] = [];
  delta.forEach((d, i) => {
    const id = `p${i + 1}`;
    if (d === top) a[id] = 'herd';
    else if (d === 1 && scoring === 'ranked') a[id] = 'second';
    else if (d === 0) { a[id] = `alone-${id}`; alone.push(id); }
    else throw new Error('unsupported delta');
  });
  if (Object.values(a).includes('second')) a.p7 = 'second';
  else { a.p7 = 'alone-p7'; alone.push('p7'); }
  // exactly one player alone would take the cow: add a second lonely answer, otherwise join the herd
  a.p8 = alone.length === 1 ? 'alone-p8' : 'herd';
  return a;
}

function setup(scoring: 'classic' | 'ranked'): LiveGame<HerdState> {
  let live = createLiveGame(herdGame, { players: P, joinOrder: P, starter: 'p1', settings: { scoring, target: 3, answerSeconds: 30, writeSeconds: 60, options: 4, pinkCow: true, showExample: true, scoreboardEvery: 'never' }, adminPlayers: [] }, deps());
  // round 1: p3 is the only one alone → takes the pink cow (everyone else in one herd)
  live = playRound(live, Object.fromEntries(P.map((p) => [p, p === 'p3' ? 'lonely' : 'herd'])));
  expect(live.state.cow).toBe('p3');
  expect(live.finished).toBeNull();
  return live;
}

/** Mid-game standings before the deciding round (set directly: a below-target / tied state, no winner). */
function withScores(live: LiveGame<HerdState>, s: [number, number, number]): LiveGame<HerdState> {
  live.scores = { ...Object.fromEntries(P.map((p) => [p, 0])), p1: s[0], p2: s[1], p3: s[2] };
  expect(herdWinner(live.scores, 3, 'p3', true)).toBeNull(); // nobody has won before the round
  return live;
}

const EXAMPLES: { final: [number, number, number]; winner: string | null }[] = [
  { final: [3, 2, 2], winner: 'p1' },
  { final: [3, 3, 2], winner: null },
  { final: [3, 2, 3], winner: 'p1' },
  { final: [3, 2, 5], winner: 'p1' },
  { final: [4, 4, 6], winner: null },
  { final: [5, 4, 6], winner: 'p1' },
  { final: [2, 2, 3], winner: null },
];
// the deciding round's points per scoring mode (pre-round standings = final − points, always no winner)
const DELTAS: Record<'classic' | 'ranked', [number, number, number][]> = {
  classic: [[1, 0, 0], [1, 1, 0], [1, 0, 0], [1, 0, 0], [1, 1, 0], [1, 0, 0], [0, 0, 1]],
  ranked: [[2, 0, 0], [2, 2, 0], [2, 0, 0], [2, 0, 0], [2, 2, 0], [2, 1, 0], [0, 0, 2]],
};

describe('HM-LOGIC-01 · Herd winner with the pink cow through normal rounds (target 3, p3 holds the cow)', () => {
  it('pure rule: the seven owner examples', () => {
    for (const e of EXAMPLES) expect(herdWinner({ p1: e.final[0], p2: e.final[1], p3: e.final[2] }, 3, 'p3', true)).toBe(e.winner);
  });

  for (const scoring of ['classic', 'ranked'] as const) {
    EXAMPLES.forEach((e, i) => {
      it(`${scoring}: ${e.final.join(', ')} → ${e.winner ?? 'continue'}`, () => {
        const d = DELTAS[scoring][i]!;
        let live = withScores(setup(scoring), [e.final[0] - d[0], e.final[1] - d[1], e.final[2] - d[2]]);
        live = playRound(live, answersFor(d, scoring));
        expect(live.state.cow).toBe('p3'); // still the holder after the deciding round
        expect([live.scores.p1, live.scores.p2, live.scores.p3]).toEqual(e.final); // reached by normal scoring
        if (e.winner) expect(live.finished?.winners).toEqual([e.winner]);
        else {
          expect(live.finished).toBeNull();
          expect(live.state.stage).toBe('choosing'); // a normal next round starts
        }
      });
    });
  }

  it('tied leaders at/above the target keep playing until one is ahead — no extra-round limit', () => {
    let live = withScores(setup('classic'), [3, 3, 2]);
    for (let r = 0; r < 12; r++) {
      live = playRound(live, answersFor([1, 1, 0], 'classic')); // both leaders score together every round
      expect(live.finished).toBeNull();
    }
    expect([live.scores.p1, live.scores.p2]).toEqual([15, 15]);
    // HM-UI-10 (wording only): the projector explains the tie on the result (incl. this round) and on Cow Count,
    // never while answering; the views never change the rule
    const views = (l: LiveGame<HerdState>) => buildViews(herdGame, l, { now, players: l.state.players.map((id) => ({ id }) as never) }).projector.game!.game as unknown as { stage: string; tiedLead: string[] };
    let t = live;
    t = run(t, pl(t.state.reader), { type: 'gameAction', action: { type: 'pick', drawId: t.state.offers[0] } });
    expect(views(t).tiedLead).toEqual([]); // answering: no note
    for (const [p, an] of Object.entries(answersFor([1, 1, 0], 'classic'))) t = run(t, pl(p), { type: 'submit', payload: an });
    now += 3100;
    t = run(t, { kind: 'system' }, { type: 'tick' });
    t = run(t, pl(t.state.starter), { type: 'gameAction', action: { type: 'done', rev: 0 } });
    expect(views(t).stage).toBe('reveal');
    expect([...views(t).tiedLead].sort()).toEqual(['p1', 'p2']); // 16 v 16 after this round
    // the cow holder (p3) far ahead is never "a leader"; a single eligible leader → no note (the game ends instead)
    let solo = withScores(setup('classic'), [2, 1, 9]);
    solo = run(solo, pl(solo.state.reader), { type: 'gameAction', action: { type: 'pick', drawId: solo.state.offers[0] } });
    for (const [p, an] of Object.entries(answersFor([1, 0, 0], 'classic'))) solo = run(solo, pl(p), { type: 'submit', payload: an });
    now += 3100;
    solo = run(solo, { kind: 'system' }, { type: 'tick' });
    solo = run(solo, pl(solo.state.starter), { type: 'gameAction', action: { type: 'done', rev: 0 } });
    expect(views(solo).tiedLead).toEqual([]);
    live = playRound(live, answersFor([0, 1, 0], 'classic')); // p2 alone in the herd with the fillers → ahead
    expect(live.finished?.winners).toEqual(['p2']);
  });

  it('the cow holder far ahead never blocks a single eligible leader; the cow moving makes the holder eligible', () => {
    let live = withScores(setup('classic'), [2, 1, 9]);
    live = playRound(live, answersFor([1, 0, 0], 'classic'));
    expect(live.finished?.winners).toEqual(['p1']);
  });

  it('Finish → Leader wins keeps the shared rule and ignores the pink cow', () => {
    let a = withScores(setup('ranked'), [2, 1, 5]);
    a = run(a, HOST, { type: 'endGame', mode: 'leaderWins' });
    expect(a.finished).toMatchObject({ winners: ['p3'], reason: 'leaderWins' }); // the cow holder may win here
    let b = withScores(setup('classic'), [2, 2, 1]);
    b = run(b, HOST, { type: 'endGame', mode: 'leaderWins' });
    expect(b.finished?.winners).toEqual(['p1', 'p2']); // tied leaders share
  });
});
