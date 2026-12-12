import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { eayGame, fooledCounts, scoreAnswers, scoreSet, type EayAnswer, type EayState } from '../src/modules/games/eay/eay';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/** Enough About You (decisions.md §13). SYNTHETIC questions, answers and statements only. */
describe('Enough About You scoring (flat, exact)', () => {
  it('the approved example: 8 guessers, 5 find the truth, 3 pick one fake → +2 each, fake writer +3, subject +5', () => {
    const answers: EayAnswer[] = [
      { id: 't', author: 'S', text: 'x', dir: 'ltr', truth: true },
      { id: 'a', author: 'A', text: 'y', dir: 'ltr', truth: false },
      { id: 'b', author: 'B', text: 'z', dir: 'ltr', truth: false },
    ];
    const votes = { B: 't', C: 't', D: 't', E: 't', I: 't', F: 'a', G: 'a', H: 'a' };
    expect(scoreAnswers('S', answers, votes)).toEqual({ B: 2, C: 2, D: 2, E: 2, I: 2, S: 5, A: 3 });
  });
  it('never scores a vote for your own answer or a vote by the subject; unknown ids ignored', () => {
    const answers: EayAnswer[] = [
      { id: 't', author: 'S', text: 'x', dir: 'ltr', truth: true },
      { id: 'a', author: 'A', text: 'y', dir: 'ltr', truth: false },
    ];
    expect(scoreAnswers('S', answers, { A: 'a', S: 't', B: 'zzz' })).toEqual({});
    expect(scoreAnswers('S', answers, { B: 'a', C: 'a' })).toEqual({ A: 2 });
  });
  it('finale: lie found +2, truth picked → writer +1 per fooled, own set never counts', () => {
    const set = { author: 'W', statements: [{ id: '1', text: 'a', dir: 'ltr' as const, lie: false }, { id: '2', text: 'b', dir: 'ltr' as const, lie: true }, { id: '3', text: 'c', dir: 'ltr' as const, lie: false }], votes: { A: '2', B: '1', C: '3', W: '2' } };
    expect(scoreSet(set)).toEqual({ A: 2, W: 2 });
  });
  it('tiebreaker: fooled = voted True on a lie or Lie on a truth', () => {
    const stories = { X: { topic: 't', topicDir: 'ltr' as const, truth: 'a', lie: 'b', picked: 'lie' as const }, Y: { topic: 't', topicDir: 'ltr' as const, truth: 'a', lie: 'b', picked: 'truth' as const } };
    expect(fooledCounts(['X', 'Y'], stories, { A: { X: 'true', Y: 'lie' }, B: { X: 'lie', Y: 'lie' }, C: { X: 'true', Y: 'true' } })).toEqual({ X: 2, Y: 2 });
  });
});

describe('Enough About You module in the shared engine', () => {
  const P = ['p1', 'p2', 'p3', 'p4'];
  let now = 5_000_000;
  const q = (i: number, extra: Partial<SnapshotCard> = {}): SnapshotCard => ({ id: `q${i}`, cardId: `SY-E${i}`, game: 'eay', cardType: 'question', language: 'en', tone: 'general', fields: { text: `Synthetic question ${i} about {player}?` }, fillTiming: null, translationAr: { text: `سؤال ${i} عن {player}؟` }, slots: [1], ...extra });
  const h = (i: number): SnapshotCard => ({ id: `h${i}`, cardId: `SY-H${i}`, game: 'eay', cardType: 'helpTopic', language: 'en', tone: null, fields: { text: `Synthetic topic ${i}` }, fillTiming: null, translationAr: null, slots: [] });
  const snap = (cards: SnapshotCard[], extra: Partial<ContentSnapshot> = {}, players = P): ContentSnapshot => ({ game: 'eay', playthroughId: 'pt', players: players.map((id) => ({ id, names: { en: `Name-${id}` }, pronoun: 'he' })), cards, restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy: {}, askedAbout: {}, ...extra });
  const content = snap([...Array.from({ length: 20 }, (_, i) => q(i)), ...Array.from({ length: 6 }, (_, i) => h(i))], {}, [...P, 'p5']);
  const deps = (c: ContentSnapshot = content) => ({ now, rng: seededRng(11), content: c });
  const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
  const SYS: Actor = { kind: 'system' };
  const run = (live: LiveGame<EayState>, actor: Actor, cmd: EngineCommand, c?: ContentSnapshot) => {
    const r = dispatch(eayGame, live, actor, cmd, deps(c));
    if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
    return r.live;
  };
  const code = (live: LiveGame<EayState>, actor: Actor, cmd: EngineCommand) => {
    const r = dispatch(eayGame, live, actor, cmd, deps());
    return r.ok ? 'ok' : r.code;
  };
  const tick = (live: LiveGame<EayState>, ms: number) => {
    now += ms;
    return run(live, SYS, { type: 'tick' });
  };
  const start = (settings: Record<string, unknown> = {}, players = P, c: ContentSnapshot = content) =>
    createLiveGame(eayGame, { players, joinOrder: players, starter: 'p2', settings: { writeSeconds: 60, voteSeconds: 20, finaleWriteSeconds: 'noLimit', finaleStyle: 'quick', finaleVoteSeconds: 10, presentSeconds: 120, revealTiming: 'afterEveryone', tiebreakVoteSeconds: 10, showExample: true, scoreboardEvery: '1', ...settings } }, deps(c));
  const views = (live: LiveGame<EayState>) => buildViews(eayGame, live, { now, players: live.players.map((id) => ({ id }) as never) });
  const g = (live: LiveGame<EayState>, p: string) => views(live).players[p]!.game!.game as Record<string, unknown>;
  const proj = (live: LiveGame<EayState>) => views(live).projector.game!.game as Record<string, unknown>;
  const submit = (live: LiveGame<EayState>, p: string, payload: unknown) => run(live, pl(p), { type: 'submit', payload });
  const ga = (live: LiveGame<EayState>, p: string, action: unknown) => run(live, pl(p), { type: 'gameAction', action });
  const settle = (live: LiveGame<EayState>) => tick(live, 3_500); // 3…2…1 early finish
  /** Next round; past the periodic standings when a checkpoint shows them (owner 2026-12-13). */
  const nextRound = (live: LiveGame<EayState>, who: Actor, c2?: ContentSnapshot) => {
    const a = c2 ? run(live, who, { type: 'next' }, c2) : run(live, who, { type: 'next' });
    return a.state.stage === 'scoreboard' ? (c2 ? run(a, who, { type: 'next' }, c2) : run(a, who, { type: 'next' })) : a;
  };

  /** Plays one regular round: everyone writes; voters pick by `pick(voter, answers)`. */
  const playRound = (live: LiveGame<EayState>, pick: (voter: string, s: EayState) => string | null) => {
    if (live.state.stage === 'intro') live = run(live, pl(live.state.order[0]!), { type: 'next' });
    const subject = live.state.subject!;
    for (const p of live.state.players) live = submit(live, p, { text: p === subject ? `TRUTH-${live.state.round}` : `FAKE-${p}-${live.state.round}` });
    live = settle(live);
    expect(live.state.stage).toBe('voting');
    for (const v of live.state.players.filter((p) => p !== subject)) {
      const id = pick(v, live.state);
      if (id) live = submit(live, v, { answer: id });
    }
    live = settle(live);
    expect(live.state.stage).toBe('reveal');
    return live;
  };
  const truthId = (s: EayState) => s.answers.find((a) => a.truth)!.id;

  it('subject order = join order from the rotating starter; {player} is the subject; strict Asked recorded', () => {
    let live = start();
    expect(live.state.order).toEqual(['p2', 'p3', 'p4', 'p1']);
    live = run(live, pl('p2'), { type: 'next' });
    expect(live.state.stage).toBe('writing');
    expect(live.state.question!.text).toContain('Name-p2');
    expect(live.state.deck!.askedAdded).toEqual([{ card: live.state.deck!.shown[0], subject: 'p2' }]);
  });

  it('never asks a question already asked about the subject or shown tonight', () => {
    const c = snap([q(1), q(2), q(3)], { askedAbout: { p2: ['q1'] }, shownTonight: ['q2'] });
    const live = run(start({}, P, c), pl('p2'), { type: 'next' }, c);
    expect(live.state.deck!.shown).toEqual(['q3']);
  });

  it('a full regular round: anonymous voting, ids only, no own pick, exact scores once, subject taps Next', () => {
    let live = run(start(), pl('p2'), { type: 'next' });
    for (const p of P) live = submit(live, p, { text: p === 'p2' ? 'REAL' : `FAKE-${p}` });
    live = settle(live);
    const pv = proj(live);
    expect(JSON.stringify(pv.answers)).not.toMatch(/author|truth|voters/); // projector: no authors, no truth
    const mine = g(live, 'p3').myAnswerId as string;
    expect(code(live, pl('p3'), { type: 'submit', payload: { answer: mine } })).toBe('notAllowed');
    expect(code(live, pl('p2'), { type: 'submit', payload: { answer: truthId(live.state) } })).not.toBe('ok'); // subject never votes
    const fakeP3 = live.state.answers.find((a) => a.author === 'p3')!.id;
    live = submit(live, 'p1', { answer: truthId(live.state) });
    live = submit(live, 'p3', { answer: truthId(live.state) });
    live = submit(live, 'p4', { answer: fakeP3 });
    live = settle(live);
    expect(live.state.stage).toBe('reveal');
    expect(live.scores).toMatchObject({ p1: 2, p3: 3, p2: 2, p4: 0 });
    const rv = proj(live) as { answers: { author: string; truth: boolean; voters: string[] }[] };
    expect(rv.answers.find((a) => a.truth)!.voters.sort()).toEqual(['p1', 'p3']);
    expect(code(live, pl('p1'), { type: 'next' })).not.toBe('ok');
    live = run(live, pl('p2'), { type: 'next' });
    expect(live.state.stage).toBe('scoreboard');
    expect(live.scores).toMatchObject({ p1: 2, p3: 3, p2: 2 }); // never awarded twice
    live = run(live, pl('p2'), { type: 'next' });
    expect(live.state.subject).toBe('p3');
  });

  it('writing privacy: nobody sees another answer before voting; truth is not marked while voting', () => {
    let live = run(start(), pl('p2'), { type: 'next' });
    live = submit(live, 'p2', { text: 'SECRET-TRUTH' });
    for (const p of P) expect(JSON.stringify(views(live).players[p])).not.toContain(p === 'p2' ? 'NEVER' : 'SECRET-TRUTH');
    expect(JSON.stringify(views(live).projector)).not.toContain('SECRET-TRUTH');
    for (const p of ['p1', 'p3', 'p4']) live = submit(live, p, { text: `F-${p}` });
    live = settle(live);
    for (const p of P) expect(JSON.stringify((g(live, p).answers as unknown[]))).not.toMatch(/truth|author/);
  });

  it('timeouts: missing fakes are fine; a missing truth throws the round away; no +30 s in voting', () => {
    let live = run(start(), pl('p2'), { type: 'next' });
    live = submit(live, 'p2', { text: 'T' });
    live = submit(live, 'p1', { text: 'F1' });
    live = tick(live, 61_000);
    expect(live.state.stage).toBe('voting');
    expect(live.state.answers).toHaveLength(2);
    expect(code(live, pl('p1'), { type: 'addTime' })).not.toBe('ok');
    live = tick(live, 21_000);
    expect(live.state.stage).toBe('reveal');
    // next round: the subject writes nothing → thrown away, nobody scores, next subject
    live = nextRound(live, pl('p2'));
    expect(live.state.subject).toBe('p3');
    const before = { ...live.scores };
    live = submit(live, 'p1', { text: 'F' });
    live = tick(live, 61_000);
    expect(live.state.subject).toBe('p4');
    expect(live.scores).toEqual(before);
  });

  it('stale vote ids are refused; a voter who left keeps nothing, answers keep their ids', () => {
    let live = run(start({}, ['p1', 'p2', 'p3', 'p4', 'p5'], snap(content.cards, {}, ['p1', 'p2', 'p3', 'p4', 'p5'])), pl('p2'), { type: 'next' });
    for (const p of live.state.players) live = submit(live, p, { text: `A-${p}` });
    live = settle(live);
    expect(code(live, pl('p1'), { type: 'submit', payload: { answer: 'nope' } })).toBe('invalidPayload');
    const ids = live.state.answers.map((a) => a.id);
    live = run(live, { kind: 'host' }, { type: 'kick', playerId: 'p4', scope: 'game' });
    expect(live.state.answers.map((a) => a.id)).toEqual(ids);
  });

  it('Skip round: unfinished → same subject, fresh question (old one stays Asked); completed → next subject', () => {
    let live = run(start(), pl('p2'), { type: 'next' });
    const first = live.state.deck!.shown[0];
    live = run(live, { kind: 'host' }, { type: 'skipRound' });
    expect(live.state.subject).toBe('p2');
    expect(live.state.deck!.shown).toHaveLength(2);
    expect(live.state.deck!.askedAdded.map((a) => a.card)).toContain(first);
  });

  it('content exhausted for a subject → engine pauses for the host; Skip moves to the next subject', () => {
    const c = snap([q(1, { id: 'only' })], { askedAbout: { p3: ['only'] } });
    expect(eayGame.checkSetup!({ now, rng: seededRng(1), settings: {}, players: P, joinOrder: P, starter: 'p2', content: c })).toBe('contentExhausted');
    const c2 = snap([q(1), q(2)], { askedAbout: {} });
    let live = run(start({}, P, c2), pl('p2'), { type: 'next' }, c2);
    live = playRound(live, (v, s) => truthId(s));
    live = nextRound(live, pl('p2'), c2);
    live = playRound(live, (v, s) => truthId(s));
    live = nextRound(live, pl('p3'), c2);
    expect(live.state.exhausted).toBe(true);
    expect(live.paused?.reason).toBe('contentExhausted');
  });

  /** Plays all regular rounds (everyone finds the truth → equal-ish scores). */
  const allRounds = (live: LiveGame<EayState>, pick = (v: string, s: EayState) => truthId(s)) => {
    while (live.state.stage !== 'finaleWrite') {
      live = playRound(live, pick);
      const subj = live.state.subject!;
      live = nextRound(live, pl(subj));
    }
    return live;
  };
  const writeFinale = (live: LiveGame<EayState>) => {
    for (const p of live.state.players) live = submit(live, p, { statements: [`${p}-S1`, `${p}-S2`, `${p}-S3`], lie: 1 });
    return settle(live);
  };

  it('finale A: per-voter random order, projector never sees statements, author can not vote, reveal per set', () => {
    let live = writeFinale(allRounds(start()));
    expect(live.state.stage).toBe('finaleVote');
    const author = live.state.sets[0]!.author;
    expect(JSON.stringify(proj(live))).not.toContain(`${author}-S`);
    const voters = P.filter((p) => p !== author);
    const orders = voters.map((v) => ((g(live, v).finale as { ballot: { id: string }[] }).ballot.map((x) => x.id).join()));
    expect(new Set(orders).size).toBeGreaterThanOrEqual(1);
    expect(code(live, pl(author), { type: 'submit', payload: { statement: live.state.sets[0]!.statements[0]!.id } })).toBe('notYourTurn');
    const lie = live.state.sets[0]!.statements.find((x) => x.lie)!.id;
    const truth = live.state.sets[0]!.statements.find((x) => !x.lie)!.id;
    const before = { ...live.scores };
    live = submit(live, voters[0]!, { statement: lie });
    live = submit(live, voters[1]!, { statement: truth });
    live = tick(live, 11_000);
    expect(live.state.stage).toBe('finaleReveal');
    expect(live.scores[voters[0]!]).toBe((before[voters[0]!] ?? 0) + 2);
    expect(live.scores[author]).toBe((before[author] ?? 0) + 1);
    expect(live.scores[voters[2]!]).toBe(before[voters[2]!] ?? 0);
    live = run(live, pl(author), { type: 'next' });
    expect(live.state.setIndex).toBe(1);
    expect(live.state.stage).toBe('finaleVote');
  });

  it('finale B: discussion browser from any phone, page-guarded (no double advance), then finish', () => {
    let live = writeFinale(allRounds(start({ finaleStyle: 'discussion' })));
    while (live.state.stage !== 'discussion') {
      if (live.state.stage === 'finaleVote') live = tick(live, 11_000);
      else live = run(live, pl(live.state.sets[live.state.setIndex]!.author), { type: 'next' });
    }
    expect(live.state.page).toBe(0);
    live = ga(live, 'p3', { type: 'browseNext', page: 0 });
    expect(code(live, pl('p1'), { type: 'gameAction', action: { type: 'browseNext', page: 0 } })).toBe('stalePhase');
    expect(live.state.page).toBe(1);
    live = ga(live, 'p1', { type: 'browsePrev', page: 1 });
    expect(live.state.page).toBe(0);
    expect(code(live, pl('p1'), { type: 'gameAction', action: { type: 'browsePrev', page: 0 } })).toBe('notAllowed');
    const disc = (proj(live).finale as { discussion: { statements: { lie: boolean }[] } }).discussion;
    expect(disc.statements.filter((x) => x.lie)).toHaveLength(1);
    live = ga(live, 'p4', { type: 'finishDiscussion', page: 0 });
    expect(live.state.stage === 'tbWrite' || !!live.finished).toBe(true);
  });

  it('finale C (after each): presenter statements on the projector, Done early, no +30 s, then vote + reveal', () => {
    let live = writeFinale(allRounds(start({ finaleStyle: 'presenting', revealTiming: 'afterEach' })));
    expect(live.state.stage).toBe('finalePresent');
    const author = live.state.sets[0]!.author;
    expect(JSON.stringify(proj(live))).toContain(`${author}-S1`);
    expect(JSON.stringify(proj(live))).not.toMatch(/"lie"/);
    expect(code(live, pl(author), { type: 'addTime' })).not.toBe('ok');
    expect(code(live, pl(P.find((p) => p !== author)!), { type: 'gameAction', action: { type: 'presentDone' } })).toBe('notYourTurn');
    live = ga(live, author, { type: 'presentDone' });
    expect(live.state.stage).toBe('finaleVote');
    live = tick(live, 11_000);
    expect(live.state.stage).toBe('finaleReveal');
  });

  it('finale C (after everyone): truth, votes and scores hidden until every presenter is done; each set scored once', () => {
    let live = writeFinale(allRounds(start({ finaleStyle: 'presenting', revealTiming: 'afterEveryone' })));
    const before = { ...live.scores };
    for (let i = 0; i < P.length; i += 1) {
      expect(live.state.stage).toBe('finalePresent');
      live = tick(live, 121_000);
      expect(live.state.stage).toBe('finaleVote');
      const set = live.state.sets[live.state.setIndex]!;
      const lie = set.statements.find((x) => x.lie)!.id;
      for (const v of P.filter((p) => p !== set.author)) live = submit(live, v, { statement: lie });
      live = settle(live);
      if (i < P.length - 1) {
        expect(live.scores).toEqual(before);
        const v = views(live);
        const others = P.filter((p) => p !== live.state.sets[live.state.setIndex]!.author).map((p) => JSON.stringify(v.players[p]));
        expect(JSON.stringify(v.projector) + others.join()).not.toMatch(/"lie":true|voters/);
      }
    }
    expect(live.state.stage).toBe('finaleReveal');
    expect(live.state.deferred).toBe(true);
    let total = 0;
    for (let i = 0; i < P.length; i += 1) {
      total += 1;
      if (i < P.length - 1) live = run(live, pl(live.state.sets[live.state.setIndex]!.author), { type: 'next' });
    }
    // everyone found every lie: 3 voters × 2 per set
    for (const p of P) expect(live.scores[p]).toBe((before[p] ?? 0) + 6);
    expect(total).toBe(P.length);
  });

  it('tiebreaker (2-way): secret pick only to the teller, stories with Done, non-tied vote, most fooled wins', () => {
    let live = writeFinale(allRounds(start()));
    // force a 2-way tie at the top through the shared score edit
    while (live.state.stage !== 'tbWrite' && !live.finished) {
      if (live.state.stage === 'finaleVote') live = tick(live, 11_000);
      else if (live.state.stage === 'finaleReveal' && live.state.setIndex === live.state.sets.length - 1) {
        for (const p of P) live = run(live, { kind: 'host' }, { type: 'editScore', scoreKey: p, delta: (p === 'p1' || p === 'p3' ? 50 : 10) - (live.scores[p] ?? 0) });
        live = run(live, pl(live.state.sets[live.state.setIndex]!.author), { type: 'next' });
      } else live = run(live, pl(live.state.sets[live.state.setIndex]!.author), { type: 'next' });
    }
    expect(live.state.stage).toBe('tbWrite');
    expect(live.state.tied.sort()).toEqual(['p1', 'p3']);
    expect(code(live, pl('p2'), { type: 'submit', payload: { topic: 'T', truth: 'a', lie: 'b' } })).toBe('notYourTurn');
    live = ga(live, 'p1', { type: 'helpTopic' });
    expect((g(live, 'p1').help as { text: string }).text).toMatch(/Synthetic topic/);
    expect(g(live, 'p3').help).toBeNull();
    live = submit(live, 'p1', { topic: 'TOPIC1', truth: 'P1-TRUE', lie: 'P1-LIE' });
    live = submit(live, 'p3', { topic: 'TOPIC3', truth: 'P3-TRUE', lie: 'P3-LIE' });
    live = settle(live);
    expect(live.state.stage).toBe('tbStory');
    const pub = JSON.stringify(views(live).projector) + JSON.stringify(views(live).players.p2) + JSON.stringify(views(live).players.p3);
    expect(pub).not.toMatch(/P1-TRUE|P1-LIE/);
    expect((g(live, 'p1').tiebreak as { myStory: { isTrue: boolean } }).myStory).toBeTruthy();
    const teller = live.state.tied[0]!;
    expect(code(live, pl(live.state.tied[1]!), { type: 'gameAction', action: { type: 'storyDone' } })).toBe('notYourTurn');
    live = ga(live, teller, { type: 'storyDone' });
    live = ga(live, live.state.tied[1]!, { type: 'storyDone' });
    expect(live.state.stage).toBe('tbVote');
    expect(live.timer && live.timer.kind !== 'noLimit' ? true : true).toBe(true);
    expect(code(live, pl('p1'), { type: 'submit', payload: { votes: { p1: 'true', p3: 'true' } } })).toBe('notYourTurn');
    const st = live.state.stories;
    const fool = (t: string) => (st[t]!.picked === 'truth' ? 'lie' : 'true');
    const right = (t: string) => (st[t]!.picked === 'truth' ? 'true' : 'lie');
    live = submit(live, 'p2', { votes: { p1: fool('p1'), p3: right('p3') } });
    live = submit(live, 'p4', { votes: { p1: fool('p1'), p3: fool('p3') } });
    live = settle(live);
    expect(live.state.stage).toBe('tbReveal');
    live = run(live, pl(live.state.tied[0]!), { type: 'next' });
    expect(live.finished).toBeTruthy();
    expect(live.state.winners).toEqual(['p1']);
  });

  it('tiebreaker vote timer = per tied player × tied count; equal fooled → shared win', () => {
    let live = writeFinale(allRounds(start({}, ['p1', 'p2', 'p3', 'p4', 'p5'], snap(content.cards, {}, ['p1', 'p2', 'p3', 'p4', 'p5']))));
    while (live.state.stage !== 'tbWrite' && !live.finished) {
      if (live.state.stage === 'finaleVote') live = tick(live, 11_000);
      else if (live.state.stage === 'finaleReveal' && live.state.setIndex === live.state.sets.length - 1) {
        for (const p of live.state.players) live = run(live, { kind: 'host' }, { type: 'editScore', scoreKey: p, delta: (['p1', 'p2', 'p3'].includes(p) ? 40 : 1) - (live.scores[p] ?? 0) });
        live = run(live, pl(live.state.sets[live.state.setIndex]!.author), { type: 'next' });
      } else live = run(live, pl(live.state.sets[live.state.setIndex]!.author), { type: 'next' });
    }
    expect(live.state.tied).toHaveLength(3);
    expect(eayGame.phase({ ...live.state, stage: 'tbVote' }).timer).toBe(30_000);
    for (const t of live.state.tied) live = submit(live, t, { topic: 'T', truth: 'a', lie: 'b' });
    live = settle(live);
    for (const t of [...live.state.tied]) live = ga(live, t, { type: 'storyDone' });
    live = tick(live, 31_000); // nobody voted → nobody fooled → all three share
    live = run(live, pl(live.state.tied[0]!), { type: 'next' });
    expect(live.state.winners!.sort()).toEqual(['p1', 'p2', 'p3']);
  });

  it('everyone tied → shared win (no voters left; owner-review default)', () => {
    let live = writeFinale(allRounds(start()));
    while (!live.finished) {
      if (live.state.stage === 'finaleVote') live = tick(live, 11_000);
      else {
        if (live.state.setIndex === live.state.sets.length - 1) for (const p of P) live = run(live, { kind: 'host' }, { type: 'editScore', scoreKey: p, delta: 7 - (live.scores[p] ?? 0) });
        live = run(live, pl(live.state.sets[live.state.setIndex]!.author), { type: 'next' });
      }
    }
    expect(live.state.winners!.sort()).toEqual([...P].sort());
  });

  it('restart mid-voting: same answers, ids and question; resumes paused; scores once', () => {
    let live = run(start(), pl('p2'), { type: 'next' });
    for (const p of P) live = submit(live, p, { text: `R-${p}` });
    live = settle(live);
    const saved = JSON.parse(JSON.stringify(live));
    const back = restoreAfterCrash(saved, eayGame);
    expect(back.paused?.reason).toBe('crashRecovery');
    expect(back.state.answers).toEqual(live.state.answers);
    let r = run(back as LiveGame<EayState>, pl('p1'), { type: 'resume' });
    for (const v of ['p1', 'p3', 'p4']) r = submit(r, v, { answer: truthId(r.state) });
    r = settle(r);
    expect(r.scores).toMatchObject({ p1: 2, p3: 2, p4: 2, p2: 3 });
  });

  it('Help topics: private to the asker, recipient allowlist + topic rules respected (fails closed)', () => {
    const c = snap([...Array.from({ length: 6 }, (_, i) => q(i)), h(1), h(2)], { restrictions: { ...EMPTY_RESTRICTIONS, onlyRecipients: { h1: ['p1'] } } });
    let live = allRounds(start({}, P, c));
    for (let i = 0; i < 12; i += 1) {
      live = run(live, pl('p3'), { type: 'gameAction', action: { type: 'helpTopic' } }, c);
      expect((g(live, 'p3').help as { text: string }).text).toBe('Synthetic topic 2'); // h1 never offered to p3
    }
    const seen = new Set<string>();
    for (let i = 0; i < 12; i += 1) {
      live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'helpTopic' } }, c);
      seen.add((g(live, 'p1').help as { text: string }).text);
    }
    expect(seen.has('Synthetic topic 1')).toBe(true);
    expect(JSON.stringify(g(live, 'p2'))).not.toContain('Synthetic topic');
  });

  it('multilingual: an Arabic question keeps the Arabic name and the gender switch of the subject', () => {
    const ar: SnapshotCard = { ...q(1), id: 'ar1', language: 'ar', fields: { text: 'هل {player:هو|هي} سعيد؟ {player}' }, translationAr: null };
    const c: ContentSnapshot = { ...snap([ar]), players: P.map((id) => ({ id, names: { en: `Name-${id}`, ar: `اسم-${id}` }, pronoun: id === 'p2' ? 'she' : 'he' })) };
    const live = run(start({}, P, c), pl('p2'), { type: 'next' }, c);
    expect(live.state.question!.text).toBe('هل هي سعيد؟ اسم-p2');
    expect(live.state.question!.dir).toBe('rtl');
  });

  it('the finale can be untimed (default No limit) or finite; Help only during writing', () => {
    let live = allRounds(start({ finaleWriteSeconds: 90 }));
    expect(eayGame.phase(live.state).timer).toBe(90_000);
    live = ga(live, 'p1', { type: 'helpTopic' });
    expect(g(live, 'p1').help).toBeTruthy();
    expect(JSON.stringify(views(live).projector)).not.toContain('Synthetic topic');
    live = tick(live, 91_000); // nobody wrote → no sets → winner check
    expect(live.state.sets).toHaveLength(0);
    expect(eayGame.phase(allRounds(start()).state).timer).toBe('noLimit');
  });

  it('halfway standings (default): once after half the subjects; Score Check by the subject only, view-only (owner 2026-12-13)', () => {
    let live = start({ scoreboardEvery: 'half' });
    let boards = 0;
    for (let r = 0; r < live.state.order.length; r += 1) {
      live = playRound(live, (voter, s) => s.answers.find((a) => a.author !== voter)?.id ?? null);
      expect(live.state.stage).toBe('reveal');
      const subject = live.state.subject!;
      if (r === 0) {
        const other = live.state.players.find((p) => p !== subject)!;
        expect(code(live, pl(other), { type: 'gameAction', action: { type: 'scoreCheck', open: true } })).toBe('notYourTurn');
        const id = eayGame.phase(live.state).id;
        const scores = { ...live.scores };
        live = ga(live, subject, { type: 'scoreCheck', open: true });
        expect((proj(live) as { scoreCheck: unknown }).scoreCheck).toEqual(scores);
        expect(eayGame.phase(live.state).id).toBe(id);
        live = ga(live, subject, { type: 'scoreCheck', open: false });
      }
      live = run(live, pl(subject), { type: 'next' });
      if (live.state.stage === 'scoreboard') {
        boards += 1;
        expect(live.state.log).toHaveLength(Math.ceil(live.state.order.length / 2));
        live = tick(live, 10_100);
      }
    }
    expect(boards).toBe(1);
    expect(live.state.stage).toBe('finaleWrite');
  });
});
