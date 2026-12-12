import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { cahGame, type CahState } from '../src/modules/games/cah/cah';
import { pickOf } from '../src/modules/games/cah/cah-rules';
import { resolvePlay, withPlayIds } from '../src/modules/games/judge/plays';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/**
 * Owner review 2026-12-12 — CAH scoring investigation ("the point and the next-judge role went to a
 * different player than the one whose card was picked"). Reproduces the round with SYNTHETIC players
 * and cards: identical answers by different players, Pick 1 and Pick 2, many shuffle orders, rapid
 * flips, repeated confirmation, an answer leaving mid-reading, restart mid-reading. The confirmed
 * winning author must get exactly one point and become the next judge.
 */
describe('CAH winner attribution (stable play ids)', () => {
  let now = 5_000_000;
  const black = (i: number, text: string): SnapshotCard => ({ id: `b${i}`, cardId: `SY-B${i}`, game: 'cah', cardType: 'black', language: 'en', tone: 'general', fields: { text, pick: pickOf(text) }, fillTiming: null, translationAr: null, slots: [] }) as SnapshotCard;
  const white = (i: number): SnapshotCard => ({ id: `w${i}`, cardId: `SY-W${i}`, game: 'cah', cardType: 'white', language: 'en', tone: 'general', fields: { text: `Synthetic white ${i}.` }, fillTiming: null, translationAr: null, slots: [] }) as SnapshotCard;
  const players = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
  const snap = (ids: string[]): ContentSnapshot => ({
    game: 'cah',
    playthroughId: 'pt',
    players: ids.map((id) => ({ id, names: { en: `Name-${id}`, ar: `اسم-${id}` }, pronoun: 'he' })),
    cards: [...Array.from({ length: 8 }, (_, i) => black(i, `Synthetic black ${i} ___.`)), ...Array.from({ length: 8 }, (_, i) => black(50 + i, `Synthetic ___ meets ___ ${i}.`)), ...Array.from({ length: 140 }, (_, i) => white(i))],
    restrictions: EMPTY_RESTRICTIONS,
    recentShown: [],
    shownTonight: [],
    nameHistory: {},
    seenBy: {},
    askedAbout: {},
  });
  const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
  const HOST: Actor = { kind: 'host' };
  const SYS: Actor = { kind: 'system' };

  function harness(n: number, seed: number) {
    const P = players(n);
    const content = snap(P);
    const rng = seededRng(seed);
    const deps = () => ({ now, rng, content });
    const run = (live: LiveGame<CahState>, actor: Actor, cmd: EngineCommand) => {
      const r = dispatch(cahGame, live, actor, cmd, deps());
      if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
      return r.live;
    };
    const code = (live: LiveGame<CahState>, actor: Actor, cmd: EngineCommand) => {
      const r = dispatch(cahGame, live, actor, cmd, deps());
      return r.ok ? 'ok' : r.code;
    };
    const views = (live: LiveGame<CahState>) => buildViews(cahGame, live, { now, players: live.players.map((id) => ({ id }) as never) });
    const judgeView = (live: LiveGame<CahState>) => views(live).players[live.state.judge]!.game!.game as { plays: { id?: string; flipped: boolean; author?: string }[] };
    const start = () => createLiveGame(cahGame, { players: P, joinOrder: P, starter: 'p1', settings: { target: 9, handSize: 7, pickSeconds: 60, writeSeconds: 60, options: 4, swapHand: false, swaps: 0, writeMode: 'slot', blankCards: 5, showExample: false } }, deps());
    const toPlaying = (live: LiveGame<CahState>, pick: 1 | 2) => {
      if (live.state.stage === 'intro' || live.state.stage === 'result') live = run(live, pl(live.state.judge), { type: 'next' });
      const opts = views(live).players[live.state.judge]!.game!.game as { options: { drawId: string; pick: number }[] };
      const choice = opts.options.find((o) => o.pick === pick);
      if (!choice) return null;
      return run(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'pick', drawId: choice.drawId } });
    };
    /** Everyone writes the SAME answer text (identical answers by different players). */
    const playSame = (live: LiveGame<CahState>) => {
      const pick = live.state.black!.pick;
      for (const p of live.state.players.filter((x) => x !== live.state.judge)) {
        live = run(live, pl(p), { type: 'submit', payload: { cards: Array.from({ length: pick }, () => ({ write: 'Same synthetic answer.' })) } });
      }
      now += 3100;
      return run(live, SYS, { type: 'tick' });
    };
    const flipAllById = (live: LiveGame<CahState>, order: number[]) => {
      for (const i of order) live = run(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'flip', playId: judgeView(live).plays[i]!.id } });
      return live;
    };
    return { P, run, code, views, judgeView, start, toPlaying, playSame, flipAllById, rng };
  }

  it('play ids are random, unique per round, and resolve only by id (an unknown id is stale, a bare index is refused)', () => {
    const plays = withPlayIds([{ author: 'a' }, { author: 'b' }, { author: 'c' }], seededRng(3));
    expect(new Set(plays.map((p) => p.id)).size).toBe(3);
    expect(plays.every((p) => /^[a-z2-9]{10}$/.test(p.id) && !p.id.includes(p.author))).toBe(true);
    expect(resolvePlay(plays, { playId: plays[1]!.id })).toEqual({ ok: true, index: 1 });
    expect(resolvePlay(plays, { playId: 'gone' })).toEqual({ ok: false, code: 'stalePhase' });
    expect(resolvePlay(plays, { index: 1 })).toEqual({ ok: false, code: 'invalidPayload' });
    // legacy saved plays (no ids) keep working by position after a crash-resume
    expect(resolvePlay([{}, {}], { index: 1 })).toEqual({ ok: true, index: 1 });
    expect(resolvePlay([{}, {}], { playId: 'legacy-0' })).toEqual({ ok: true, index: 0 });
  });

  for (const pick of [1, 2] as const) {
    it(`Pick ${pick}: across 24 shuffle orders with identical answers, exactly the confirmed author gets +1 and judges next`, () => {
      let checked = 0;
      for (let seed = 1; seed <= 24; seed += 1) {
        const n = 4 + (seed % 5); // 4–8 players
        const h = harness(n, seed);
        let live = h.toPlaying(h.start(), pick);
        if (!live) continue;
        live = h.playSame(live);
        expect(live.state.stage).toBe('reading');
        // projector, judge phone and server agree on the order; ids are unique; nobody sees an author
        const jv = h.judgeView(live);
        const proj = h.views(live).projector.game!.game as { plays: unknown[] };
        expect(jv.plays).toHaveLength(live.state.plays.length);
        expect(proj.plays).toHaveLength(live.state.plays.length);
        expect(jv.plays.map((p) => p.id)).toEqual(live.state.plays.map((p) => p.id));
        expect(new Set(jv.plays.map((p) => p.id)).size).toBe(jv.plays.length);
        expect(JSON.stringify(h.views(live))).not.toMatch(/"author"/);
        // ids are judge-only: never on the projector or another phone
        const ids = live.state.plays.map((p) => p.id!);
        for (const p of h.P.filter((x) => x !== live!.state.judge)) expect(ids.some((id) => JSON.stringify(h.views(live!).players[p]!.game).includes(id))).toBe(false);
        expect(ids.some((id) => JSON.stringify(proj).includes(id))).toBe(false);
        // rapid flips in a random order, some repeated (the projector focus follows the id)
        const order = [...jv.plays.keys()].sort(() => h.rng.next() - 0.5);
        live = h.flipAllById(live, [...order, order[0]!, order[order.length - 1]!]);
        // the judge picks a random card BY ITS ID
        const target = Math.floor(h.rng.next() * live.state.plays.length);
        const chosenId = h.judgeView(live).plays[target]!.id!;
        const author = live.state.plays.find((p) => p.id === chosenId)!.author;
        const before = { ...live.scores };
        const phase = live.phaseId;
        live = h.run(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'winner', playId: chosenId }, phaseId: phase });
        expect(live.state.roundWinner).toBe(author);
        for (const p of h.P) expect(live.scores[p] ?? 0).toBe((before[p] ?? 0) + (p === author ? 1 : 0));
        // the result view marks the same author as the winner
        const rv = h.views(live).projector.game!.game as { plays: { author: string; winner: boolean }[]; nextJudge: string };
        expect(rv.plays.filter((p) => p.winner).map((p) => p.author)).toEqual([author]);
        expect(rv.nextJudge).toBe(author);
        // a repeated confirmation (double tap / stale phone) is refused and scores nothing more
        expect(h.code(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'winner', playId: chosenId }, phaseId: phase })).toBe('stalePhase');
        expect(h.code(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'winner', playId: chosenId } })).toBe('wrongPhase');
        expect(live.scores[author]).toBe((before[author] ?? 0) + 1);
        // Next: the winning author judges the next round
        live = h.run(live, pl(live.state.judge), { type: 'next' });
        expect(live.state.judge).toBe(author);
        checked += 1;
      }
      expect(checked).toBeGreaterThanOrEqual(20);
    });
  }

  it('an answer leaving mid-reading: the selection made before still names the same author (the old positional index would have shifted)', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      const h = harness(6, seed);
      let live = h.toPlaying(h.start(), 1)!;
      live = h.playSame(live);
      live = h.flipAllById(live, [...h.judgeView(live).plays.keys()]);
      // the judge has the LAST card selected on the phone; a player whose card sits before it is removed
      const plays = live.state.plays;
      const k = plays.length - 1;
      const chosenId = plays[k]!.id!;
      const chosenAuthor = plays[k]!.author;
      const leaver = plays[0]!.author;
      const shiftedInto = plays[k - 1]!.author; // what a stale index k-1 / old index would now point to
      live = h.run(live, HOST, { type: 'kick', playerId: leaver, scope: 'game' });
      expect(live.state.stage).toBe('reading');
      expect(live.state.plays.map((p) => p.author)).not.toContain(leaver);
      // HAZARD (before the fix): the old positional index k no longer exists / k-1 is a different author
      expect(live.state.plays[k - 1]!.author).toBe(plays[k]!.author);
      expect(shiftedInto).not.toBe(chosenAuthor);
      // a bare positional index is refused outright now
      expect(h.code(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'winner', index: k - 1 } })).toBe('invalidPayload');
      // the removed player's id is stale (nobody scores)
      expect(h.code(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'winner', playId: plays[0]!.id } })).toBe('stalePhase');
      expect(Object.values(live.scores).every((v) => v === 0)).toBe(true);
      // confirming by id awards exactly the chosen author
      live = h.run(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'winner', playId: chosenId } });
      expect(live.state.roundWinner).toBe(chosenAuthor);
      expect(live.scores[chosenAuthor]).toBe(1);
      expect(Object.entries(live.scores).filter(([, v]) => v > 0).map(([p]) => p)).toEqual([chosenAuthor]);
      live = h.run(live, pl(live.state.judge), { type: 'next' });
      expect(live.state.judge).toBe(chosenAuthor);
    }
  });

  it('restart mid-reading: ids, order and flips survive; the confirmed author still wins exactly once', () => {
    const h = harness(5, 7);
    let live = h.toPlaying(h.start(), 2)!;
    live = h.playSame(live);
    live = h.flipAllById(live, [...h.judgeView(live).plays.keys()]);
    const before = live.state.plays.map((p) => ({ id: p.id, author: p.author }));
    const saved = JSON.parse(JSON.stringify(live)) as LiveGame<CahState>;
    let back = restoreAfterCrash(saved, cahGame);
    expect(back.state.plays.map((p) => ({ id: p.id, author: p.author }))).toEqual(before);
    back = h.run(back, pl(back.state.judge), { type: 'resume' });
    expect(back.paused).toBeNull();
    const chosen = before[1]!;
    back = h.run(back, pl(back.state.judge), { type: 'gameAction', action: { type: 'winner', playId: chosen.id } });
    expect(back.state.roundWinner).toBe(chosen.author);
    expect(back.scores[chosen.author]).toBe(1);
    expect(Object.values(back.scores).reduce((a, b) => a + b, 0)).toBe(1);
  });
});
