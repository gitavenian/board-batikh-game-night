import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { quiplashGame, type QuiplashState } from '../src/modules/games/quiplash/quiplash';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/** Owner corrections 2026-12-13 (QL-UI-09…12). SYNTHETIC prompts and Safety Quips only. */
const card = (i: number, quips = [`SAFE-${i}-A`, `SAFE-${i}-B`]): SnapshotCard => ({ id: `c${i}`, cardId: `SY-QC${i}`, game: 'quiplash', cardType: 'prompt', language: 'en', tone: null, fields: { text: `Synthetic prompt ${i}`, safetyQuips: quips }, fillTiming: null, translationAr: null, slots: [] });
const snap = (players: string[], cards: SnapshotCard[]): ContentSnapshot => ({ game: 'quiplash', playthroughId: 'pt', players: players.map((id) => ({ id, names: { en: `Name-${id}` }, pronoun: 'he' })), cards, restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy: {}, askedAbout: {} });
const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
const SYS: Actor = { kind: 'system' };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose test access to view objects
type View = Record<string, any>;

function harness(n: number, cards = Array.from({ length: 80 }, (_, i) => card(i)), settings: Record<string, unknown> = {}) {
  const players = Array.from({ length: n }, (_, i) => `p${i + 1}`);
  let now = 9_000_000;
  const content = snap(players, cards);
  const deps = () => ({ now, rng: seededRng(n * 13), content });
  const res = (l: LiveGame<QuiplashState>, a: Actor, c: EngineCommand) => dispatch(quiplashGame, l, a, c, deps());
  const run = (l: LiveGame<QuiplashState>, a: Actor, c: EngineCommand) => {
    const r = res(l, a, c);
    if (!r.ok) throw new Error(`refused ${c.type}: ${r.code}`);
    return r.live;
  };
  const tick = (l: LiveGame<QuiplashState>, ms: number) => ((now += ms), run(l, SYS, { type: 'tick' }));
  const live = createLiveGame(quiplashGame, { players, joinOrder: players, starter: null, settings: { rounds: 1, writeSeconds: 90, voteSeconds: 15, finalVotes: 3, resultSeconds: 7, bonus: true, showExample: true, ...settings } }, deps());
  const g = (l: LiveGame<QuiplashState>, p: string) => buildViews(quiplashGame, l, { now, players: l.players.map((id) => ({ id }) as never) }).players[p]!.game!.game as View;
  /** plays round 1 with everyone voting for the first answer → the final round */
  const toFinal = (l: LiveGame<QuiplashState>) => {
    l = run(l, pl(players[0]!), { type: 'next' });
    for (const p of players) l = run(l, pl(p), { type: 'submit', payload: { answers: Object.fromEntries((g(l, p).prompts as { id: string }[]).map((x) => [x.id, { text: `A-${p}-${x.id}` }])) } });
    l = tick(l, 3500);
    while (l.state.stage === 'vote' || l.state.stage === 'reveal') l = l.state.stage === 'vote' ? tick(l, 15_100) : tick(l, 9_200);
    return tick(l, 7_100);
  };
  return { players, live, run, res, tick, g, toFinal };
}

describe('QL-UI-09/10 — four to nine players, exactly two prompts each', () => {
  for (const n of [4, 5, 6, 7, 8, 9])
    it(`${n} players → ${n} two-author matchups, everyone exactly 2 prompts, nobody pairs with themself`, () => {
      const h = harness(n);
      const l = h.run(h.live, pl('p1'), { type: 'next' });
      expect(l.state.matchups).toHaveLength(n);
      for (const p of h.players) expect((h.g(l, p).prompts as unknown[]).length).toBe(2);
      for (const m of l.state.matchups) expect(m.authors[0]).not.toBe(m.authors[1]);
    });
  it('fewer than four players → setup refused (server)', () => {
    const P = ['a', 'b', 'c'];
    expect(quiplashGame.checkSetup!({ now: 0, rng: seededRng(1), settings: {}, players: P, joinOrder: P, starter: null })).toBe('notAllowed');
    expect(quiplashGame.checkSetup!({ now: 0, rng: seededRng(1), settings: {}, players: [...P, 'd'], joinOrder: [...P, 'd'], starter: null })).toBeNull();
  });
  it('the prompts-per-player setting no longer exists', () => {
    expect('perPlayer' in quiplashGame.settingsSpec).toBe(false);
  });
});

describe('QL-UI-11 — Safety Quips are never duplicated on one prompt', () => {
  it('regular prompts: the two authors get the two different stored quips; timeouts use them', () => {
    const h = harness(4);
    let l = h.run(h.live, pl('p1'), { type: 'next' });
    for (const m of l.state.matchups) {
      const q = m.authors.map((a) => (h.g(l, a).prompts as { id: string; quip: string }[]).find((x) => x.id === m.id)!.quip);
      expect(q[0]).toBeTruthy();
      expect(q[0]).not.toBe(q[1]);
    }
    l = h.tick(l, 91_000); // nobody wrote → every answer is the author's own reserved quip
    for (const m of l.state.matchups) expect(new Set(m.answers.map((a) => a.text)).size).toBe(2);
  });
  it('shared final prompt: reservations are distinct, idempotent, restart-safe; no quip left → refused, never duplicated', () => {
    const h = harness(5);
    let l = h.toFinal(h.live);
    expect(l.state.stage).toBe('finalWrite');
    l = h.run(l, pl('p1'), { type: 'gameAction', action: { type: 'safetyQuip' } });
    const q1 = h.g(l, 'p1').prompts[0].quip;
    l = h.run(l, pl('p1'), { type: 'gameAction', action: { type: 'safetyQuip' } }); // repeated request → same quip
    expect(h.g(l, 'p1').prompts[0].quip).toBe(q1);
    l = restoreAfterCrash(JSON.parse(JSON.stringify(l)), quiplashGame);
    l = h.run(l, pl('p2'), { type: 'resume' });
    expect(h.g(l, 'p1').prompts[0].quip).toBe(q1); // kept across a restart
    expect(h.g(l, 'p3').prompts[0].quip).toBeNull(); // never another author's quip
    l = h.run(l, pl('p2'), { type: 'gameAction', action: { type: 'safetyQuip' } });
    const q2 = h.g(l, 'p2').prompts[0].quip;
    expect(q2).toBeTruthy();
    expect(q2).not.toBe(q1);
    expect(h.res(l, pl('p3'), { type: 'gameAction', action: { type: 'safetyQuip' } })).toMatchObject({ ok: false, code: 'contentExhausted' });
    expect(h.g(l, 'p3').prompts[0].quipsLeft).toBe(false);
    expect(h.res(l, pl('p3'), { type: 'submit', payload: { safety: true } })).toMatchObject({ ok: false }); // no reservation → refused
    l = h.run(l, pl('p1'), { type: 'submit', payload: { safety: true } });
    l = h.run(l, pl('p2'), { type: 'draft', payload: { text: 'TYPED-DRAFT-P2' } }); // a usable typed draft beats the quip
    l = h.run(l, pl('p4'), { type: 'submit', payload: { text: 'TYPED-P4' } });
    l = h.tick(l, 91_000); // p2 typed → their reserved quip is released; p3 + p5 wrote nothing → one of them gets it, the other has no answer
    const texts = l.state.final!.answers.map((a) => a.text);
    expect(new Set(texts).size).toBe(texts.length); // never duplicated
    expect(texts).toContain('TYPED-DRAFT-P2');
    expect(texts).toContain(q1);
    expect(l.state.final!.answers.filter((a) => a.safety).map((a) => a.text).sort()).toEqual([q1, q2].sort());
    expect(l.state.final!.answers).toHaveLength(4); // 5 authors, 2 distinct quips: one author has no answer
  });
  it('identical stored quips (normalised: case / spaces) count once', () => {
    const cards = Array.from({ length: 80 }, (_, i) => card(i, [`Same  Quip ${i}`, `same quip ${i}`]));
    const h = harness(4, cards);
    let l = h.toFinal(h.live);
    l = h.run(l, pl('p1'), { type: 'gameAction', action: { type: 'safetyQuip' } });
    expect(h.res(l, pl('p2'), { type: 'gameAction', action: { type: 'safetyQuip' } })).toMatchObject({ ok: false, code: 'contentExhausted' });
  });
});

describe('QL-UI-12 — every winning line reaches the winner’s phone', () => {
  it('three QUIPLASHES → three QUIPLASH lines (+ the final line), each once, in the personal recap', () => {
    const h = harness(4, undefined, { rounds: 2 });
    let l = h.run(h.live, pl('p1'), { type: 'next' });
    for (let round = 1; round <= 2; round++) {
      for (const p of h.players) l = h.run(l, pl(p), { type: 'submit', payload: { answers: Object.fromEntries((h.g(l, p).prompts as { id: string }[]).map((x) => [x.id, { text: `A-${p}-r${round}-${x.id}` }])) } });
      l = h.tick(l, 3500);
      while (l.state.stage === 'vote' || l.state.stage === 'reveal') {
        if (l.state.stage === 'reveal') {
          l = h.tick(l, 9_200);
          continue;
        }
        const m = l.state.matchups[l.state.mIndex]!;
        // p1 wins every matchup they are in, unanimously
        const fav = m.authors.includes('p1') ? m.answers.find((a) => a.author === 'p1')! : m.answers[0]!;
        for (const v of h.players.filter((p) => !m.authors.includes(p))) l = h.run(l, pl(v), { type: 'submit', payload: { answer: fav.id } });
        l = h.tick(l, 3500);
      }
      l = h.tick(l, 7_100);
    }
    const mine = h.g(l, 'p1');
    expect(mine.myQuiplashes).toBe(4); // p1 is in 2 matchups per round × 2 rounds, all unanimous
    const lines = mine.myWins as { quiplash: boolean; text: string }[];
    expect(lines.filter((w) => w.quiplash)).toHaveLength(4);
    expect(new Set(lines.map((w) => w.text)).size).toBe(lines.length);
  });
});

describe('Owner 2026-12-13 — final votes (clarification B) and hidden Safety Quips (QL-17)', () => {
  for (const n of [4, 5, 6, 7, 8, 9])
    for (const setting of [2, 3])
      it(`${n} players · setting ${setting} → ${n === 4 ? 2 : setting} votes each; all must be used; never your own`, () => {
        const h = harness(n, undefined, { finalVotes: setting });
        let l = h.toFinal(h.live);
        expect(l.state.stage).toBe('finalWrite');
        for (const p of h.players) l = h.run(l, pl(p), { type: 'submit', payload: { text: `FIN-${p}` } });
        l = h.tick(l, 3500);
        expect(l.state.stage).toBe('finalVote');
        const want = n === 4 ? 2 : setting;
        for (const p of h.players) {
          const v = h.g(l, p);
          expect(v.settings.finalVotes).toBe(want);
          const ids = (v.final.answers as { id: string }[]).map((a) => a.id);
          expect(ids).toHaveLength(n - 1); // all other players' answers, never my own
          const own = l.state.final!.answers.find((a) => a.author === p)!.id;
          expect(h.res(l, pl(p), { type: 'submit', payload: { votes: { [own]: want } } }).ok).toBe(false);
          expect(h.res(l, pl(p), { type: 'submit', payload: { votes: { [ids[0]!]: want + 1 } } }).ok).toBe(false);
          if (want > 1) expect(h.res(l, pl(p), { type: 'submit', payload: { votes: { [ids[0]!]: want - 1 } } }).ok).toBe(false);
          l = h.run(l, pl(p), { type: 'submit', payload: { votes: { [ids[0]!]: want } } }); // stacked on one answer
        }
      });

  it('the setting only offers 2 or 3 (default 3); anything else falls back to 3', () => {
    expect(quiplashGame.settingsSpec.finalVotes).toMatchObject({ default: 3, min: 2, max: 3 });
    expect(harness(5, undefined, { finalVotes: 5 }).live.state.finalVotes).toBe(3);
  });

  it('the count is set from the players at the final: 5 start, one leaves before the final → 2; a departure DURING the final vote keeps it', () => {
    const h = harness(5, undefined, { finalVotes: 3 });
    let l = h.run(h.live, { kind: 'host' }, { type: 'kick', playerId: 'p5', scope: 'game' } as EngineCommand);
    l = h.run(l, pl('p1'), { type: 'next' });
    for (const p of ['p1', 'p2', 'p3', 'p4']) l = h.run(l, pl(p), { type: 'submit', payload: { answers: Object.fromEntries((h.g(l, p).prompts as { id: string }[]).map((x) => [x.id, { text: `A-${p}-${x.id}` }])) } });
    l = h.tick(l, 3500);
    while (l.state.stage === 'vote' || l.state.stage === 'reveal') l = l.state.stage === 'vote' ? h.tick(l, 15_100) : h.tick(l, 9_200);
    l = h.tick(l, 7_100);
    expect(l.state.stage).toBe('finalWrite');
    expect(l.state.finalVotes).toBe(2);
    const h2 = harness(6, undefined, { finalVotes: 3 });
    let l2 = h2.toFinal(h2.live);
    for (const p of h2.players) l2 = h2.run(l2, pl(p), { type: 'submit', payload: { text: `FIN-${p}` } });
    l2 = h2.tick(l2, 3500);
    l2 = h2.run(l2, { kind: 'host' }, { type: 'kick', playerId: 'p6', scope: 'game' } as EngineCommand);
    expect(l2.state.finalVotes).toBe(3); // frozen while voting (5 players left anyway)
  });

  it('QL-17: no view (projector or phones) ever marks an answer as a Safety Quip; quips in one matchup are always distinct', () => {
    const h = harness(4);
    let l = h.run(h.live, pl('p1'), { type: 'next' });
    l = h.tick(l, 90_100 + 3500); // nobody writes → every answer is a stored Safety Quip
    const seen: string[] = [];
    while (l.state.stage === 'vote' || l.state.stage === 'reveal') {
      const m = l.state.matchups[l.state.mIndex]!;
      expect(m.answers[0]!.text.toLowerCase()).not.toBe(m.answers[1]!.text.toLowerCase());
      const views = buildViews(quiplashGame, l, { now: 0, players: l.players.map((id) => ({ id }) as never) });
      seen.push(JSON.stringify(views.projector.game), ...Object.values(views.players).map((v) => JSON.stringify(v.game)));
      l = l.state.stage === 'vote' ? h.tick(l, 15_100) : h.tick(l, 9_200);
    }
    for (const s of seen) {
      expect(s).not.toMatch(/"safety"\s*:/);
      expect(s).not.toMatch(/Safety Quip/i);
    }
  });
});
