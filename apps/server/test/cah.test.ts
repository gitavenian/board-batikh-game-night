import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { cahGame, type CahState } from '../src/modules/games/cah/cah';
import { cahWinner, customBlackIssue, fillBlack, pickOf } from '../src/modules/games/cah/cah-rules';
import { EMPTY_RESTRICTIONS, type CompiledRestrictions, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/**
 * Cards Against Humanity (decisions.md §7 + owner brief 2026-12-09) — pure rules and the module in the
 * shared engine. SYNTHETIC players and cards only (no real content).
 */
describe('CAH rules', () => {
  it('pick = number of blanks; blanks fill in order; a card without a blank takes the answer after it', () => {
    expect(pickOf('Synthetic ___.')).toBe(1);
    expect(pickOf('No blank?')).toBe(1);
    expect(pickOf('___ and ___.')).toBe(2);
    expect(fillBlack('A ___ and a ___.', ['Alpha.', 'Beta.'])).toEqual([
      { kind: 'black', text: 'A ' },
      { kind: 'answer', text: 'Alpha' },
      { kind: 'black', text: ' and a ' },
      { kind: 'answer', text: 'Beta.' },
      { kind: 'black', text: '.' },
    ]);
    expect(fillBlack('Why?', ['Because.'])).toEqual([{ kind: 'black', text: 'Why?' }, { kind: 'black', text: ' ' }, { kind: 'answer', text: 'Because.' }]);
    expect(customBlackIssue('Three ___ ___ ___ blanks', 4)).toBe('blanks');
    expect(customBlackIssue('{player} wrote ___', 4)).toBeNull();
    expect(customBlackIssue('{player5} too many', 4)).toBe('slots');
  });
  it('winner: single highest at/above the target; a tie at the top plays on', () => {
    expect(cahWinner({ a: 5, b: 3 }, 5, ['a', 'b'])).toBe('a');
    expect(cahWinner({ a: 5, b: 5 }, 5, ['a', 'b'])).toBeNull();
    expect(cahWinner({ a: 4 }, 5, ['a'])).toBeNull();
  });
});

describe('CAH module in the shared engine', () => {
  const P = ['p1', 'p2', 'p3', 'p4'];
  let now = 2_000_000;
  const black = (i: number, text: string, extra: Partial<SnapshotCard> = {}): SnapshotCard => ({ id: `b${i}`, cardId: `SY-B${i}`, game: 'cah', cardType: 'black', language: 'en', tone: 'general', fields: { text, pick: pickOf(text) }, fillTiming: null, translationAr: { text: `أسود ${i} ___` }, slots: [], ...extra });
  const white = (i: number, extra: Partial<SnapshotCard> = {}): SnapshotCard => ({ id: `w${i}`, cardId: `SY-W${i}`, game: 'cah', cardType: 'white', language: 'en', tone: 'general', fields: { text: `Synthetic white ${i}.` }, fillTiming: null, translationAr: { text: `أبيض ${i}` }, slots: [], ...extra });
  const snap = (cards: SnapshotCard[], restrictions: CompiledRestrictions = EMPTY_RESTRICTIONS, players = P): ContentSnapshot => ({ game: 'cah', playthroughId: 'pt', players: players.map((id) => ({ id, names: { en: `Name-${id}`, ar: `اسم-${id}` }, pronoun: id === 'p2' ? 'she' : 'he' })), cards, restrictions, recentShown: [], shownTonight: [], nameHistory: {}, seenBy: {}, askedAbout: {} });
  const pick1 = Array.from({ length: 6 }, (_, i) => black(i, `Synthetic black ${i} ___.`));
  const content = snap([...pick1, black(90, 'Synthetic ___ meets ___.'), ...Array.from({ length: 80 }, (_, i) => white(i))]);
  const deps = (c: ContentSnapshot = content) => ({ now, rng: seededRng(11), content: c });
  const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
  const HOST: Actor = { kind: 'host' };
  const SYS: Actor = { kind: 'system' };
  const run = (live: LiveGame<CahState>, actor: Actor, cmd: EngineCommand, c?: ContentSnapshot) => {
    const r = dispatch(cahGame, live, actor, cmd, deps(c));
    if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
    return r.live;
  };
  const code = (live: LiveGame<CahState>, actor: Actor, cmd: EngineCommand, c?: ContentSnapshot) => {
    const r = dispatch(cahGame, live, actor, cmd, deps(c));
    return r.ok ? 'ok' : r.code;
  };
  const tick = (live: LiveGame<CahState>, ms = 3100, c?: ContentSnapshot) => {
    now += ms;
    return run(live, SYS, { type: 'tick' }, c);
  };
  const start = (settings: Record<string, unknown> = {}, c: ContentSnapshot = content, players = P) =>
    createLiveGame(cahGame, { players, joinOrder: players, starter: 'p1', settings: { target: 2, handSize: 7, pickSeconds: 60, writeSeconds: 60, options: 4, swapHand: true, swaps: 2, writeMode: 'slot', blankCards: 5, showExample: true, ...settings } }, deps(c));
  /** intro → Begin → judge picks the option whose text matches. */
  const toPlaying = (live: LiveGame<CahState>, want: (t: string) => boolean = (t) => !t.includes('meets'), c?: ContentSnapshot) => {
    if (live.state.stage === 'intro') live = run(live, pl(live.state.starter), { type: 'next' }, c);
    const opts = buildViews(cahGame, live, { now, players: live.players.map((id) => ({ id }) as never) }).players[live.state.judge]!.game!.game as { options: { drawId: string; text: string }[] };
    const choice = opts.options.find((o) => want(o.text)) ?? opts.options[0]!;
    return run(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'pick', drawId: choice.drawId } }, c);
  };
  const handOf = (live: LiveGame<CahState>, p: string) => live.state.hands[p]!.filter((h) => h.kind === 'card').map((h) => h.id);
  const playAll = (live: LiveGame<CahState>, c?: ContentSnapshot) => {
    for (const p of live.state.players.filter((x) => x !== live.state.judge)) {
      const pick = live.state.black!.pick;
      live = run(live, pl(p), { type: 'submit', payload: { cards: handOf(live, p).slice(0, pick).map((card) => ({ card })) } }, c);
    }
    return tick(live, 3100, c); // the shared 3…2…1 after everyone submitted
  };
  const flipAll = (live: LiveGame<CahState>) => {
    for (let i = 0; i < live.state.plays.length; i += 1) live = run(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'flip', playId: live.state.plays[i]!.id } });
    return live;
  };

  it('hands dealt at the intro (private); the starter judges first; options are judge-only; Pick 1 round to result', () => {
    let live = start();
    expect(P.every((p) => live.state.hands[p]!.length === 7)).toBe(true);
    const all = new Set(P.flatMap((p) => handOf(live, p).map((id) => live.state.deck!.draws[id]!.card)));
    expect(all.size).toBe(28); // no card in two hands
    live = run(live, pl('p1'), { type: 'next' });
    expect(live.state.stage).toBe('choosing');
    expect(live.state.judge).toBe('p1');
    const v = buildViews(cahGame, live, { now, players: P.map((id) => ({ id }) as never) });
    expect(JSON.stringify(v.players.p1!.game)).toContain('Synthetic black');
    for (const o of ['p2', 'p3', 'p4']) expect(JSON.stringify(v.players[o]!.game)).not.toContain('Synthetic black');
    expect(JSON.stringify(v.projector)).not.toMatch(/Synthetic (black|white)/);
    // other players never see anyone else's hand
    const p2Hand = handOf(live, 'p2').map((id) => live.state.deck!.draws[id]!.display.text!);
    expect(JSON.stringify(v.players.p3!.game)).not.toContain(p2Hand[0]!);
    live = toPlaying(live);
    expect(live.state.stage).toBe('playing');
    expect(code(live, pl('p1'), { type: 'submit', payload: { cards: [{ card: handOf(live, 'p1')[0] }] } })).toBe('notYourTurn'); // judge
    expect(code(live, pl('p2'), { type: 'submit', payload: { cards: [{ card: handOf(live, 'p3')[0] }] } })).toBe('invalidPayload'); // not in hand
    live = playAll(live);
    expect(live.state.stage).toBe('reading');
    expect(live.state.plays).toHaveLength(3);
    expect(live.state.hands.p2).toHaveLength(6);
  });

  it('anonymous reading: no author, order or hidden card leaks before the winner is confirmed; flips mirror on the projector', () => {
    let live = playAll(toPlaying(start()));
    let v = buildViews(cahGame, live, { now, players: P.map((id) => ({ id }) as never) });
    expect(JSON.stringify(v.projector.game)).not.toMatch(/"author"/);
    expect((v.projector.game as { game: { plays: { flipped: boolean }[] } }).game.plays.every((p) => !p.flipped)).toBe(true);
    expect(code(live, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[0]!.id } })).toBe('wrongPhase'); // flip all first
    expect(code(live, pl('p2'), { type: 'gameAction', action: { type: 'flip', playId: live.state.plays[0]!.id } })).toBe('notYourTurn');
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'flip', playId: live.state.plays[1]!.id } });
    v = buildViews(cahGame, live, { now, players: P.map((id) => ({ id }) as never) });
    const pv = (v.projector.game as { game: { plays: { flipped: boolean; parts?: { text: string }[] }[]; focus: number } }).game;
    expect(pv.plays[1]!.flipped).toBe(true);
    expect(pv.plays[1]!.parts![0]!.text).toMatch(/Synthetic white/);
    expect(pv.focus).toBe(1);
    expect(JSON.stringify(v.players.p2!.game)).not.toMatch(/"author"/);
    live = flipAll(live);
    const winnerAuthor = live.state.plays[2]!.author;
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[2]!.id } });
    expect(live.state.stage).toBe('result');
    expect(live.scores[winnerAuthor]).toBe(1);
    expect(live.state.wins[winnerAuthor]![0]!.segments.some((s) => s.kind === 'answer')).toBe(true);
    // hands refilled, authors revealed now
    expect(P.filter((p) => p !== 'p1').every((p) => live.state.hands[p]!.length === 7)).toBe(true);
    v = buildViews(cahGame, live, { now, players: P.map((id) => ({ id }) as never) });
    expect(JSON.stringify(v.projector.game)).toContain('"author"');
    // THIS round's judge taps Next (decisions.md §7, 2026-12-05) — immediately; the winner judges next
    expect(code(live, pl(winnerAuthor), { type: 'next' })).toBe('notYourTurn');
    live = run(live, pl('p1'), { type: 'next' });
    expect(live.state.judge).toBe(winnerAuthor);
    expect(live.state.stage).toBe('choosing');
    expect(live.countdown).toBeNull();
  });

  it('ordered Pick 2: the order is kept on the card; Pick 1 payloads are refused on Pick 2', () => {
    const c2 = snap([black(90, 'Synthetic ___ meets ___.'), black(91, 'Synthetic ___ then ___.'), ...Array.from({ length: 40 }, (_, i) => white(i))]);
    let live = toPlaying(start({}, c2), () => true, c2);
    expect(live.state.black!.pick).toBe(2);
    const [a, b] = handOf(live, 'p2');
    expect(code(live, pl('p2'), { type: 'submit', payload: { cards: [{ card: a }] } }, c2)).toBe('invalidPayload');
    expect(code(live, pl('p2'), { type: 'submit', payload: { cards: [{ card: a }, { card: a }] } }, c2)).toBe('invalidPayload');
    live = run(live, pl('p2'), { type: 'submit', payload: { cards: [{ card: b }, { card: a }] } }, c2);
    const textA = live.state.deck!.draws[a!]!.display.text;
    const textB = live.state.deck!.draws[b!]!.display.text;
    for (const p of ['p3', 'p4']) live = run(live, pl(p), { type: 'submit', payload: { cards: handOf(live, p).slice(0, 2).map((card) => ({ card })) } }, c2);
    live = tick(live, 3100, c2);
    const mine = live.state.plays.find((p) => p.author === 'p2')!;
    expect(mine.parts.map((x) => x.text)).toEqual([textB, textA]);
  });

  it('write your own: always-on slot (both answers on Pick 2) with Add player; judge writes a custom black card with blanks', () => {
    let live = run(start(), pl('p1'), { type: 'next' });
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'write' } });
    expect(live.state.stage).toBe('writing');
    expect(code(live, pl('p1'), { type: 'submit', payload: { text: 'a ___ b ___ c ___' } })).toBe('invalidPayload');
    live = run(live, pl('p1'), { type: 'submit', payload: { text: '{player} ___ meets ___.' } });
    live = tick(live);
    expect(live.state.stage).toBe('playing');
    expect(live.state.black).toMatchObject({ kind: 'custom', pick: 2 });
    expect(live.state.black!.text).toMatch(/^Name-p\d ___ meets ___\.$/);
    live = run(live, pl('p2'), { type: 'submit', payload: { cards: [{ write: 'My own {player:hero|heroine}' }, { write: 'second written' }] } });
    for (const p of ['p3', 'p4']) live = run(live, pl(p), { type: 'submit', payload: { cards: handOf(live, p).slice(0, 2).map((card) => ({ card })) } });
    live = tick(live);
    const mine = live.state.plays.find((p) => p.author === 'p2')!;
    expect(mine.parts[0]!.text).toMatch(/^My own hero(ine)?$/);
    expect(mine.parts[1]!.kind).toBe('written');
    expect(live.state.hands.p2).toHaveLength(7); // written answers use no hand card
  });

  it('blank cards in the deck: only blank cards in your hand can carry a written answer', () => {
    let live = start({ writeMode: 'blanks', blankCards: 20 });
    const withBlank = P.find((p) => live.state.hands[p]!.some((h) => h.kind === 'blank') && p !== 'p1');
    live = toPlaying(live);
    const p = withBlank ?? 'p2';
    expect(code(live, pl(p), { type: 'submit', payload: { cards: [{ write: 'no blank used' }] } })).toBe('invalidPayload');
    if (withBlank) {
      const blank = live.state.hands[p]!.find((h) => h.kind === 'blank')!;
      live = run(live, pl(p), { type: 'submit', payload: { cards: [{ write: 'on a blank', blank: blank.id }] } });
      expect(live.submissions[p]).toBeDefined();
    }
  });

  it('swap hand: a fresh hand, limited swaps, never after submitting, never the judge; swapped cards never come back', () => {
    let live = toPlaying(start({ swaps: 1 }));
    const before = handOf(live, 'p2').map((id) => live.state.deck!.draws[id]!.card);
    live = run(live, pl('p2'), { type: 'gameAction', action: { type: 'swap' } });
    const after = handOf(live, 'p2').map((id) => live.state.deck!.draws[id]!.card);
    expect(after).toHaveLength(7);
    expect(after.some((c) => before.includes(c))).toBe(false);
    expect(before.every((c) => live.state.deck!.excluded.includes(c))).toBe(true);
    expect(code(live, pl('p2'), { type: 'gameAction', action: { type: 'swap' } })).toBe('notAllowed');
    expect(code(live, pl('p1'), { type: 'gameAction', action: { type: 'swap' } })).toBe('notYourTurn');
    live = run(live, pl('p3'), { type: 'submit', payload: { cards: [{ card: handOf(live, 'p3')[0] }] } });
    expect(code(live, pl('p3'), { type: 'gameAction', action: { type: 'swap' } })).toBe('alreadySubmitted');
  });

  it('timeout: the highlighted draft is played; nothing selected → a random legal card; edit after submit', () => {
    let live = toPlaying(createLiveGame(cahGame, { players: P, joinOrder: P, starter: 'p1', settings: { target: 2, handSize: 7, pickSeconds: 60, writeSeconds: 60, options: 4, swapHand: true, swaps: 2, writeMode: 'slot', blankCards: 5, showExample: true }, engine: { allowEdits: true } }, deps()));
    const draftCard = handOf(live, 'p2')[3]!;
    live = run(live, pl('p2'), { type: 'draft', payload: { cards: [{ card: draftCard }] } });
    live = run(live, pl('p3'), { type: 'submit', payload: { cards: [{ card: handOf(live, 'p3')[0] }] } });
    live = run(live, pl('p3'), { type: 'edit' });
    expect(live.editing).toContain('p3');
    live = tick(live, 61_000);
    expect(live.state.stage).toBe('reading');
    expect(live.state.plays).toHaveLength(3);
    expect(live.state.hands.p2!.some((h) => h.id === draftCard)).toBe(false);
    expect(live.state.plays.every((p) => p.parts.length === 1)).toBe(true);
  });

  it('private restrictions: the complete Pick 2 display is validated before accepting; a refusal changes nothing', () => {
    // two personal white cards dealt with names; the configured pair p2|p3 may never be the only two people on a display
    const r: CompiledRestrictions = { ...EMPTY_RESTRICTIONS, pairs: ['p2|p3'] };
    const personalBlack = black(1, '{player} and ___ and ___.', { slots: [1] });
    const cards = [personalBlack, white(1, { fields: { text: 'With {player}.' }, slots: [1] }), white(2, { fields: { text: 'Also {player}.' }, slots: [1] }), ...Array.from({ length: 40 }, (_, i) => white(10 + i))];
    const c = snap(cards, r);
    let live = start({}, c);
    live = run(live, pl('p1'), { type: 'next' }, c);
    const opt = live.state.offers[0]!;
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'pick', drawId: opt } }, c);
    expect(live.state.black!.pick).toBe(2);
    const blackName = live.state.deck!.draws[opt]!.names![1];
    // build a forbidden display: whoever holds the personal cards, force names so the display = exactly the pair
    for (const p of ['p2', 'p3', 'p4']) {
      const personal = handOf(live, p).filter((id) => live.state.deck!.draws[id]!.card === 'w1' || live.state.deck!.draws[id]!.card === 'w2');
      for (const id of personal) {
        const rec = live.state.deck!.draws[id]!;
        const other = blackName === 'p2' ? 'p3' : blackName === 'p3' ? 'p2' : null;
        if (!other) continue;
        rec.names = { 1: other };
        const filler = handOf(live, p).find((x) => !personal.includes(x))!;
        const before = JSON.stringify(live.state);
        expect(code(live, pl(p), { type: 'submit', payload: { cards: [{ card: id }, { card: filler }] } }, c)).toBe('combinationNotAllowed');
        expect(JSON.stringify(live.state)).toBe(before);
      }
    }
    // a valid display is accepted
    const ok = handOf(live, 'p4').filter((id) => !['w1', 'w2'].includes(live.state.deck!.draws[id]!.card)).slice(0, 2);
    live = run(live, pl('p4'), { type: 'submit', payload: { cards: ok.map((card) => ({ card })) } }, c);
    expect(live.submissions.p4).toBeDefined();
  });

  it('Arabic: stored translations ride along to phones only (black + hand); the projector never gets them', () => {
    const live = toPlaying(start());
    const v = buildViews(cahGame, live, { now, players: P.map((id) => ({ id }) as never) });
    const g = v.players.p2!.game!.game as { black: { translationAr: string }; hand: { translationAr: string }[] };
    expect(g.black.translationAr).toMatch(/أسود/);
    expect(g.hand[0]!.translationAr).toMatch(/أبيض/);
    expect(JSON.stringify(v.projector)).not.toMatch(/أسود|أبيض/);
  });

  it('skip round: unfinished → same judge, fresh options, nobody scores; a completed round moves on once; win records never duplicate', () => {
    let live = playAll(toPlaying(start({ target: 5 })));
    live = run(live, HOST, { type: 'skipRound' });
    expect(live.state.stage).toBe('choosing');
    expect(live.state.judge).toBe('p1');
    expect(Object.values(live.scores).every((s) => s === 0)).toBe(true);
    expect(P.filter((p) => p !== 'p1').every((p) => live.state.hands[p]!.length === 7)).toBe(true);
    live = flipAll(playAll(toPlaying(live)));
    const w = live.state.plays[0]!.author;
    const phase = live.phaseId;
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[0]!.id }, phaseId: phase });
    expect(code(live, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[0]!.id }, phaseId: phase })).toBe('stalePhase');
    live = run(live, HOST, { type: 'skipRound' });
    expect(live.state.judge).toBe(w);
    expect(live.scores[w]).toBe(1);
    expect(live.state.wins[w]).toHaveLength(1);
  });

  it('pause and restart: the saved game resumes paused mid-reading with the same cards, flips and hands', () => {
    let live = playAll(toPlaying(start()));
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'flip', playId: live.state.plays[0]!.id } });
    live = run(live, HOST, { type: 'pause' });
    expect(code(live, pl('p1'), { type: 'gameAction', action: { type: 'flip', playId: live.state.plays[1]!.id } })).toBe('paused');
    const saved = JSON.parse(JSON.stringify(live)) as LiveGame<CahState>;
    const back = restoreAfterCrash(saved);
    expect(back.paused).toEqual({ reason: 'crashRecovery' });
    expect(back.state.plays).toEqual(live.state.plays);
    expect(back.state.flipped).toEqual([0]);
    expect(back.state.hands).toEqual(live.state.hands);
  });

  it('judge disconnects with "continue": the role passes on and the unfinished round restarts for the new judge', () => {
    let live = toPlaying(start());
    live = run(live, SYS, { type: 'disconnected', playerId: 'p1' });
    live = run(live, pl('p2'), { type: 'disconnectChoice', choice: 'skip' });
    expect(live.state.judge).toBe('p2');
    expect(live.state.stage).toBe('choosing');
    expect(live.state.offers.length).toBeGreaterThan(0);
  });

  it('first to the target wins; nine players get distinct hands', () => {
    let live = start({ target: 1 });
    live = flipAll(playAll(toPlaying(live)));
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[1]!.id } });
    // owner 2026-12-15: the deciding result stays up — no winner yet, nothing new dealt, the views say it is the final round
    const author = live.state.plays[1]!.author;
    expect(live.finished).toBeFalsy();
    expect(live.state.stage).toBe('result');
    expect(live.scores[author]).toBe(1);
    const v = buildViews(cahGame, live, { now, players: P.map((id) => ({ id }) as never) });
    expect((v.projector.game!.game as { final: boolean }).final).toBe(true);
    for (const p of P) expect((v.players[p]!.game!.game as { final: boolean }).final).toBe(true);
    expect(code(live, pl('p2'), { type: 'next' })).toBe('notYourTurn'); // only the judge advances
    const round = live.state.round;
    live = run(live, pl('p1'), { type: 'next' });
    expect(live.finished?.winners).toEqual([author]);
    expect(live.state.round).toBe(round); // no new round was dealt
    const nine = Array.from({ length: 9 }, (_, i) => `n${i}`);
    const c9 = snap([...pick1, ...Array.from({ length: 80 }, (_, i) => white(i))], EMPTY_RESTRICTIONS, nine);
    const g9 = start({}, c9, nine);
    const cardsIn = nine.flatMap((p) => g9.state.hands[p]!.map((h) => g9.state.deck!.draws[h.id]!.card));
    expect(cardsIn).toHaveLength(63);
    expect(new Set(cardsIn).size).toBe(63);
  });

  it('content exhaustion: setup refuses too little content; an empty black pool mid-game pauses for the laptop host only', () => {
    const few = snap([black(1, 'Synthetic only ___.'), ...Array.from({ length: 2 }, (_, i) => white(i))]);
    const check = (c: ContentSnapshot, writeMode: string) => cahGame.checkSetup!({ now, rng: seededRng(1), settings: { writeMode }, players: P, joinOrder: P, starter: 'p1', content: c } as never);
    expect(check(snap(Array.from({ length: 40 }, (_, i) => white(i))), 'slot')).toBe('contentExhausted'); // no black card
    expect(check(few, 'off')).toBe('contentExhausted'); // 2 whites < 3 answering players
    expect(check(few, 'slot')).toBeNull(); // the write-your-own slot supplies answers
    const one = snap([black(1, 'Synthetic only ___.'), ...Array.from({ length: 80 }, (_, i) => white(i))]);
    let live = flipAll(playAll(toPlaying(start({ target: 5 }, one), () => true, one), one));
    live = run(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[0]!.id } }, one);
    expect(live.state.stage).toBe('result');
    live = run(live, pl(live.state.judge), { type: 'next' }, one);
    expect(live.state.exhausted).toBe(true);
    expect(live.state.offers).toEqual([]);
    expect(live.paused?.reason).toBe('contentExhausted');
    expect(live.finished).toBeFalsy();
    for (const p of P) expect(code(live, pl(p), { type: 'resume' }, one)).toBe('contentExhausted'); // no phone gets around it
    const v = buildViews(cahGame, live, { now, players: P.map((id) => ({ id }) as never) });
    for (const p of P) expect((v.players[p]!.game as { engine: { canResume: boolean; inGame: boolean } }).engine).toMatchObject({ canResume: false, inGame: true });
  });
});
