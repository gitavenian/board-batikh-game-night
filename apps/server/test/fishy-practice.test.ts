import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { testOnlySettingsOn } from '../src/modules/engine/settings';
import { FISHY_SETTINGS, PRACTICE_QUESTIONS, fishyGame, type FishyState } from '../src/modules/games/fishy/fishy';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/** Sounds Fishy spoiler-safe practice mode (owner brief 2026-12-12). SYNTHETIC data only. */
describe('Sounds Fishy practice mode (Test Nights only)', () => {
  const P = ['p1', 'p2', 'p3', 'p4', 'p5'];
  let now = 5_000_000;
  const q = (i: number): SnapshotCard => ({ id: `q${i}`, cardId: `SY-Q${i}`, game: 'fishy', cardType: 'question', language: 'en', tone: null, fields: { text: `Synthetic deck question ${i}?`, answer: `DECK-ANSWER-${i}` }, fillTiming: null, translationAr: null, slots: [] });
  const content: ContentSnapshot = { game: 'fishy', playthroughId: 'pt', players: P.map((id) => ({ id, names: { en: `Name-${id}` }, pronoun: 'he' })), cards: Array.from({ length: 20 }, (_, i) => q(i)), restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy: {}, askedAbout: {} };
  const deps = () => ({ now, rng: seededRng(11), content });
  const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
  const run = (live: LiveGame<FishyState>, actor: Actor, cmd: EngineCommand) => {
    const r = dispatch(fishyGame, live, actor, cmd, deps());
    if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
    return r.live;
  };
  const ga = (live: LiveGame<FishyState>, p: string, action: unknown) => run(live, pl(p), { type: 'gameAction', action });
  const lead = (live: LiveGame<FishyState>) => live.state.guessers[0]!;
  const start = (isTest: boolean, settings: Record<string, unknown> = { practice: true }) =>
    createLiveGame(fishyGame, { players: P, joinOrder: P, starter: 'p1', settings: { thinkSeconds: 15, writeSeconds: 30, options: 2, showExample: true, scoreboardEvery: '1', ...settings }, isTest }, deps());
  const views = (live: LiveGame<FishyState>) => buildViews(fishyGame, live, { now, players: live.players.map((id) => ({ id }) as never) });
  const g = (live: LiveGame<FishyState>, p: string) => views(live).players[p]!.game!.game as Record<string, unknown>;
  const kipperOf = (s: FishyState) => Object.keys(s.roles).find((p) => s.roles[p] === 'kipper')!;
  /** pick → think → everyone speaks → Stop & bank → result → scoreboard → Next */
  const playRound = (live: LiveGame<FishyState>, drawId: string) => {
    live = ga(live, lead(live), { type: 'pick', drawId });
    now += 15_100;
    live = run(live, { kind: 'system' }, { type: 'tick' });
    for (const f of live.state.fish) live = ga(live, lead(live), { type: 'speak', player: f });
    live = ga(live, lead(live), { type: 'startRemoving' });
    live = ga(live, lead(live), { type: 'stop' });
    live = run(live, pl(lead(live)), { type: 'next' });
    return live.state.stage === 'scoreboard' ? run(live, pl(lead(live)), { type: 'next' }) : live;
  };

  it('is a Test-Night-only setting (default off; the normal option count stays 2)', () => {
    expect(FISHY_SETTINGS.practice).toMatchObject({ kind: 'bool', default: false, testNightOnly: true });
    expect(FISHY_SETTINGS.options.default).toBe(2);
    expect(testOnlySettingsOn(FISHY_SETTINGS, { practice: true })).toEqual(['practice']);
    expect(testOnlySettingsOn(FISHY_SETTINGS, { practice: false })).toEqual([]);
    // a Real Night can never switch it on, whatever the settings say
    expect(start(false).state.practice).toBe(false);
    expect(start(true, { practice: false }).state.practice).toBe(false);
  });

  it('every Guesser gets exactly the same three synthetic questions, repeatable across rounds; the deck is never touched', () => {
    let live = start(true);
    live = run(live, pl(lead(live)), { type: 'next' });
    const ids = PRACTICE_QUESTIONS.map((x) => x.id);
    expect(ids).toHaveLength(3);
    const guessers: string[] = [];
    for (let r = 0; r < P.length; r += 1) {
      expect(live.state.stage).toBe('choosing');
      guessers.push(lead(live));
      const opts = g(live, lead(live)).options as { drawId: string; text: string }[];
      expect(opts.map((o) => o.drawId)).toEqual(ids); // same three every time
      // the other phones never get the options
      for (const p of P.filter((x) => x !== lead(live))) expect(g(live, p).options).toEqual([]);
      live = playRound(live, ids[0]!); // the SAME question picked again and again
    }
    expect(new Set(guessers).size).toBe(P.length); // different Guessers
    expect(Object.keys(live.state.deck!.draws)).toHaveLength(0); // no real card drawn → no Seen / shown / name history
    expect(live.state.log.every((l) => l.question.text.startsWith('Practice question'))).toBe(true);
  });

  it('practice question is marked in the views; roles and the answer stay private until the reveal', () => {
    let live = start(true);
    live = run(live, pl(lead(live)), { type: 'next' });
    live = ga(live, lead(live), { type: 'pick', drawId: 'practice:b' });
    const pv = views(live).projector.game!.game as Record<string, unknown>;
    expect(pv.settings).toMatchObject({ practice: true });
    expect(pv.question).toMatchObject({ practice: true });
    const answer = PRACTICE_QUESTIONS[1]!.answer;
    expect(JSON.stringify(views(live).projector)).not.toContain(answer);
    expect(g(live, lead(live)).answer).toBeNull();
    const kipper = kipperOf(live.state);
    for (const f of live.state.fish) {
      const v = g(live, f);
      expect(v.role).toBe(f === kipper ? 'kipper' : 'herring');
      expect(v.answer).toBe(answer);
      expect(JSON.stringify(v.fish)).not.toContain('kipper'); // nobody's role leaks through the fish list
    }
  });

  it('Skip keeps the same three options for the same Guesser; restart recovery keeps practice', () => {
    let live = start(true);
    live = run(live, pl(lead(live)), { type: 'next' });
    const first = lead(live);
    live = ga(live, first, { type: 'pick', drawId: 'practice:c' });
    live = run(live, { kind: 'host' }, { type: 'skipRound' });
    expect(lead(live)).toBe(first);
    expect(live.state.stage).toBe('choosing');
    expect((g(live, first).options as { drawId: string }[]).map((o) => o.drawId)).toEqual(PRACTICE_QUESTIONS.map((x) => x.id));
    live = ga(live, first, { type: 'pick', drawId: 'practice:c' }); // the same question again after Skip
    const back = restoreAfterCrash(JSON.parse(JSON.stringify(live)), fishyGame);
    expect(back.state.practice).toBe(true);
    expect(back.state.question).toMatchObject({ kind: 'practice', drawId: 'practice:c' });
    // a real card id is not accepted in practice
    let again = run(live, { kind: 'host' }, { type: 'skipRound' });
    again = restoreAfterCrash(JSON.parse(JSON.stringify(again)), fishyGame);
    expect(dispatch(fishyGame, again, pl(first), { type: 'gameAction', action: { type: 'pick', drawId: 'q1' } }, deps()).ok).toBe(false);
  });

  it('the Personal path still works in practice (no card, nothing stored)', () => {
    let live = start(true);
    live = run(live, pl(lead(live)), { type: 'next' });
    live = ga(live, lead(live), { type: 'personal' });
    expect(live.state.stage).toBe('writing');
    const writer = live.state.writer!;
    live = run(live, pl(writer), { type: 'submit', payload: { question: 'Synthetic personal practice question?', answer: 'Synthetic answer' } });
    now += 4_000; // the shared 3…2…1 after the last submission
    live = run(live, { kind: 'system' }, { type: 'tick' });
    expect(live.state.stage).toBe('thinking');
    expect(live.state.question).toMatchObject({ kind: 'personal' });
    expect(Object.keys(live.state.deck!.draws)).toHaveLength(0);
  });

  it('tiebreaker uses a practice question (nothing drawn from the deck)', () => {
    let live = start(true);
    live = run(live, pl(lead(live)), { type: 'next' });
    // everyone banks immediately → every Guesser 0 points in their own round; force a tie with score edits
    for (let r = 0; r < P.length; r += 1) {
      live = ga(live, lead(live), { type: 'pick', drawId: 'practice:a' });
      now += 15_100;
      live = run(live, { kind: 'system' }, { type: 'tick' });
      for (const f of live.state.fish) live = ga(live, lead(live), { type: 'speak', player: f });
      live = ga(live, lead(live), { type: 'startRemoving' });
      live = ga(live, lead(live), { type: 'stop' });
      if (r === P.length - 1) {
        // make p1 and p2 the tied leaders before the last Next
        for (const p of P) live = run(live, { kind: 'host' }, { type: 'editScore', scoreKey: p, delta: -(live.scores[p] ?? 0) + (p === 'p1' || p === 'p2' ? 9 : 0) });
      }
      live = run(live, pl(lead(live)), { type: 'next' });
      if (live.state.stage === 'scoreboard') live = run(live, pl(lead(live)), { type: 'next' });
    }
    expect(live.state.tiebreak).toBe(true);
    expect(live.state.guessers.sort()).toEqual(['p1', 'p2']);
    expect(live.state.question).toMatchObject({ kind: 'practice' });
    expect(Object.keys(live.state.deck!.draws)).toHaveLength(0);
  });

  it('normal mode: an empty Personal writing timer returns the Guesser to FRESH options (not an empty list)', () => {
    let live = start(false, { practice: false });
    live = run(live, pl(lead(live)), { type: 'next' });
    live = ga(live, lead(live), { type: 'personal' });
    now += 31_000;
    live = run(live, { kind: 'system' }, { type: 'tick' });
    expect(live.state.stage).toBe('choosing');
    expect((g(live, lead(live)).options as unknown[]).length).toBe(2);
  });
});
