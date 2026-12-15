import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { memeGame, type MemeState } from '../src/modules/games/meme/meme';
import { EMPTY_RESTRICTIONS, type CompiledRestrictions, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';

/**
 * What Do You Meme (decisions.md §11 + design.md Topic 10 + owner brief 2026-12-10) — the module in the
 * shared engine. SYNTHETIC players, captions and photo ids only.
 */
describe('What Do You Meme module in the shared engine', () => {
  const P = ['p1', 'p2', 'p3', 'p4'];
  let now = 5_000_000;
  const caption = (i: number, extra: Partial<SnapshotCard> = {}): SnapshotCard => ({ id: `c${i}`, cardId: `SY-C${i}`, game: 'meme', cardType: 'caption', language: 'en', tone: 'general', fields: { text: `Synthetic caption ${i}` }, fillTiming: null, translationAr: { text: `تعليق ${i}` }, slots: [], ...extra });
  const photo = (i: number): SnapshotCard => ({ id: `ph${i}`, cardId: `SY-PH${i}`, game: 'meme', cardType: 'photo', language: null, tone: null, fields: { photo: `aaaaaaaaaaaaaaaaaaaa${String(1000 + i)}` }, fillTiming: null, translationAr: null, slots: [] });
  const snap = (cards: SnapshotCard[], restrictions: CompiledRestrictions = EMPTY_RESTRICTIONS, players = P): ContentSnapshot => ({ game: 'meme', playthroughId: 'pt', players: players.map((id) => ({ id, names: { en: `Name-${id}`, ar: `اسم-${id}` }, pronoun: id === 'p2' ? 'she' : 'he' })), cards, restrictions, recentShown: [], shownTonight: [], nameHistory: {}, seenBy: {}, askedAbout: {} });
  const content = snap([...Array.from({ length: 10 }, (_, i) => photo(i)), ...Array.from({ length: 80 }, (_, i) => caption(i))]);
  const deps = (c: ContentSnapshot = content) => ({ now, rng: seededRng(7), content: c });
  const pl = (id: string): Actor => ({ kind: 'player', playerId: id });
  const SYS: Actor = { kind: 'system' };
  const HOST: Actor = { kind: 'host' };
  const run = (live: LiveGame<MemeState>, actor: Actor, cmd: EngineCommand, c?: ContentSnapshot) => {
    const r = dispatch(memeGame, live, actor, cmd, deps(c));
    if (!r.ok) throw new Error(`refused ${cmd.type}: ${r.code}`);
    return r.live;
  };
  const code = (live: LiveGame<MemeState>, actor: Actor, cmd: EngineCommand, c?: ContentSnapshot) => {
    const r = dispatch(memeGame, live, actor, cmd, deps(c));
    return r.ok ? 'ok' : r.code;
  };
  const tick = (live: LiveGame<MemeState>, ms = 3100, c?: ContentSnapshot) => {
    now += ms;
    return run(live, SYS, { type: 'tick' }, c);
  };
  const start = (settings: Record<string, unknown> = {}, c: ContentSnapshot = content, players = P) =>
    createLiveGame(memeGame, { players, joinOrder: players, starter: 'p1', settings: { target: 2, handSize: 7, pickSeconds: 60, uploadSeconds: 60, options: 4, swapHand: true, swaps: 2, writeMode: 'slot', blankCards: 5, showExample: true, scoreboardEvery: '1', ...settings } }, deps(c));
  const views = (live: LiveGame<MemeState>) => buildViews(memeGame, live, { now, players: live.players.map((id) => ({ id }) as never) });
  const gameOf = (live: LiveGame<MemeState>, p: string) => views(live).players[p]!.game!.game as Record<string, unknown>;
  const toPlaying = (live: LiveGame<MemeState>, c?: ContentSnapshot) => {
    if (live.state.stage === 'intro') live = run(live, pl(live.state.starter), { type: 'next' }, c);
    const opts = gameOf(live, live.state.judge).options as { drawId: string }[];
    return run(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'pick', drawId: opts[0]!.drawId } }, c);
  };
  const handOf = (live: LiveGame<MemeState>, p: string) => live.state.hands[p]!.filter((h) => h.kind === 'card').map((h) => h.id);
  const playAll = (live: LiveGame<MemeState>, c?: ContentSnapshot) => {
    for (const p of live.state.players.filter((x) => x !== live.state.judge)) live = run(live, pl(p), { type: 'submit', payload: { cards: [{ card: handOf(live, p)[0] }] } }, c);
    return tick(live, 3100, c);
  };
  const flipAll = (live: LiveGame<MemeState>) => {
    for (let i = 0; i < live.state.plays.length; i += 1) live = run(live, pl(live.state.judge), { type: 'gameAction', action: { type: 'flip', playId: live.state.plays[i]!.id } });
    return live;
  };
  const TEMP = 'TempUploadRef_0123456789abcdef';

  it('caption hands dealt at the intro; photo options only on the judge phone; players never get a photo', () => {
    let live = start();
    expect(P.every((p) => live.state.hands[p]!.length === 7)).toBe(true);
    live = run(live, pl('p1'), { type: 'next' });
    expect(live.state.stage).toBe('choosing');
    const v = views(live);
    const judge = JSON.stringify(v.players.p1!.game);
    expect(judge).toContain('photoRef');
    expect((gameOf(live, 'p1').options as unknown[]).length).toBe(4);
    for (const o of ['p2', 'p3', 'p4']) expect(JSON.stringify(v.players[o]!.game)).not.toContain('photoRef');
    expect(JSON.stringify(v.projector)).not.toContain('photoRef');
    live = toPlaying(live);
    expect(live.state.stage).toBe('playing');
    const v2 = views(live);
    expect(JSON.stringify(v2.projector)).toMatch(/"photoRef":"p:aaaa/); // projector: the photo, the whole round
    for (const p of P) expect(JSON.stringify(v2.players[p]!.game)).not.toContain('photoRef'); // judge too, once confirmed
  });

  it('a round: one caption each, shuffled + anonymous reading, winner +1, result → scoreboard (judge taps Next) → winner judges', () => {
    let live = toPlaying(start());
    expect(code(live, pl('p1'), { type: 'submit', payload: { cards: [{ card: handOf(live, 'p1')[0] }] } })).toBe('notYourTurn');
    expect(code(live, pl('p2'), { type: 'submit', payload: { cards: [{ card: handOf(live, 'p2')[0] }, { card: handOf(live, 'p2')[1] }] } })).toBe('invalidPayload'); // one caption only
    live = playAll(live);
    expect(live.state.stage).toBe('reading');
    const pv = JSON.stringify(views(live).projector);
    expect(pv).not.toMatch(/"author"/);
    expect(gameOf(live, 'p2').captions).toEqual([]); // non-judges: only counts + their own caption
    expect(code(live, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[0]!.id } })).toBe('wrongPhase'); // flip all first
    live = flipAll(live);
    const winner = live.state.plays[1]!.author;
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[1]!.id } });
    expect(live.state.stage).toBe('result');
    expect(live.scores[winner]).toBe(1);
    expect(views(live).projector.game!.game).toMatchObject({ roundWinner: winner, nextJudge: winner });
    expect(code(live, pl(winner), { type: 'next' })).toBe('notYourTurn'); // THIS round's judge taps Next
    live = run(live, pl('p1'), { type: 'next' });
    expect(live.state.stage).toBe('scoreboard');
    live = run(live, pl('p1'), { type: 'next' });
    expect(live.state.stage).toBe('choosing');
    expect(live.state.judge).toBe(winner);
    expect(P.filter((p) => p !== 'p1').every((p) => live.state.hands[p]!.length === 7)).toBe(true); // refilled
    // the win is recorded once with its library photo; phones get the caption only
    expect(live.state.wins[winner]).toHaveLength(1);
    expect(live.state.wins[winner]![0]!.photo).toMatch(/^aaaa/);
    expect(JSON.stringify(gameOf(live, winner).myWins)).not.toContain('photo');
  });

  it('upload: judge only, previewed then confirmed; the state keeps only a reference; timer end uses a previewed upload, else back to options', () => {
    let live = run(start(), pl('p1'), { type: 'next' });
    expect(code(live, pl('p2'), { type: 'gameAction', action: { type: 'upload' } })).toBe('notYourTurn');
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'upload' } });
    expect(live.state.stage).toBe('uploading');
    expect(live.timer.kind).toBe('running');
    expect(code(live, pl('p2'), { type: 'gameAction', action: { type: 'server:uploaded', temp: TEMP } })).toBe('notYourTurn');
    expect(code(live, pl('p1'), { type: 'gameAction', action: { type: 'server:uploaded', temp: '../../etc' } })).toBe('invalidPayload');
    expect(code(live, pl('p1'), { type: 'gameAction', action: { type: 'usePhoto' } })).toBe('wrongPhase'); // nothing uploaded yet
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'server:uploaded', temp: TEMP } });
    expect(memeGame.tempPhotos!(live.state)).toEqual([TEMP]);
    expect(JSON.stringify(gameOf(live, 'p1').preview)).toContain(`t:${TEMP}`); // the judge previews it
    for (const o of ['p2', 'p3', 'p4']) expect(JSON.stringify(gameOf(live, o))).not.toContain(TEMP);
    expect(JSON.stringify(views(live).projector)).not.toContain(TEMP); // not before it is confirmed
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'usePhoto' } });
    expect(live.state.stage).toBe('playing');
    expect(JSON.stringify(views(live).projector)).toContain(`t:${TEMP}`);
    expect(JSON.stringify(live)).not.toMatch(/data:image|base64/);
    // the win of an uploaded round never keeps the photo
    live = flipAll(playAll(live));
    const w = live.state.plays[0]!.author;
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[0]!.id } });
    // owner 2026-12-10: the winning upload keeps its in-memory reference for the recap
    expect(live.state.wins[w]![0]).toMatchObject({ photo: null, temp: TEMP, uploaded: true });
    live = run(run(live, pl('p1'), { type: 'next' }), pl('p1'), { type: 'next' });
    expect(memeGame.tempPhotos!(live.state)).toEqual([TEMP]); // next round: still kept until the game is left
    expect(JSON.stringify(views(live).projector)).toContain(`t:${TEMP}`); // recap data (projector only)
    for (const p of P) expect(JSON.stringify(gameOf(live, p))).not.toContain(TEMP); // phones: never
    // a server restart later loses the bytes: the earlier win keeps its caption + reference (the bridge then
    // resolves the missing upload to a placeholder); nothing about it is persisted as an image
    const crashed = restoreAfterCrash(JSON.parse(JSON.stringify(live)), memeGame);
    expect(crashed.state.wins[w]![0]).toMatchObject({ temp: TEMP, caption: live.state.wins[w]![0]!.caption });
    expect(memeGame.tempPhotos!(crashed.state)).toEqual([]);
    // timeouts
    let t = run(start(), pl('p1'), { type: 'next' });
    t = run(t, pl('p1'), { type: 'gameAction', action: { type: 'upload' } });
    t = tick(t, 61_000);
    expect(t.state.stage).toBe('choosing'); // nothing uploaded
    t = run(t, pl('p1'), { type: 'gameAction', action: { type: 'upload' } });
    t = run(t, pl('p1'), { type: 'gameAction', action: { type: 'server:uploaded', temp: TEMP } });
    t = tick(t, 61_000);
    expect(t.state.stage).toBe('playing');
    expect(t.state.photo).toEqual({ kind: 'temp', temp: TEMP });
  });

  it('restart: an upload in preview is gone → options; a confirmed upload is lost → re-upload the same photo or restart the round (scores kept)', () => {
    let live = run(start(), pl('p1'), { type: 'next' });
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'upload' } });
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'server:uploaded', temp: TEMP } });
    let back = restoreAfterCrash(JSON.parse(JSON.stringify(live)), memeGame);
    expect(back.paused?.reason).toBe('crashRecovery');
    expect(back.state.stage).toBe('choosing');
    expect(back.state.pendingUpload).toBeNull();
    expect(back.timer.kind).not.toBe('running');
    // confirmed upload, mid-playing, one point already scored this game
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'usePhoto' } });
    live = run(live, HOST, { type: 'editScore', scoreKey: 'p3', delta: 1 });
    back = restoreAfterCrash(JSON.parse(JSON.stringify(live)), memeGame);
    expect(back.state.stage).toBe('playing');
    expect(back.state.photoLost).toBe(true);
    expect(memeGame.tempPhotos!(back.state)).toEqual([]);
    expect(JSON.stringify(views(back).projector)).not.toContain('photoRef');
    back = run(back, pl('p2'), { type: 'resume' });
    // re-upload the same photo
    const NEW = 'ReUploadRef_abcdefghijklmnop';
    const re = run(back, pl('p1'), { type: 'gameAction', action: { type: 'server:uploaded', temp: NEW } });
    expect(re.state.photoLost).toBe(false);
    expect(re.state.photo).toEqual({ kind: 'temp', temp: NEW });
    // …or restart the round with another photo: same judge, fresh options, completed scores kept
    expect(code(back, pl('p2'), { type: 'gameAction', action: { type: 'restartRound' } })).toBe('notYourTurn');
    const rr = run(back, pl('p1'), { type: 'gameAction', action: { type: 'restartRound' } });
    expect(rr.state.stage).toBe('choosing');
    expect(rr.state.judge).toBe('p1');
    expect(rr.scores.p3).toBe(1);
    // a library photo survives a restart untouched
    const lib = toPlaying(start());
    expect(restoreAfterCrash(JSON.parse(JSON.stringify(lib)), memeGame).state.photoLost).toBe(false);
  });

  it('deciding round (owner 2026-12-15): the result stays up until the judge taps Next, then the winner; a normal result is not final', () => {
    let live = flipAll(playAll(toPlaying(start({ target: 2 }))));
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[0]!.id } });
    expect((views(live).projector.game!.game as { final: boolean }).final).toBe(false);
    live = run(live, pl('p1'), { type: 'next' });
    expect(live.finished).toBeFalsy();
    expect(live.state.stage).not.toBe('result');
    let w = flipAll(playAll(toPlaying(start({ target: 1 }))));
    w = run(w, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: w.state.plays[0]!.id } });
    const author = w.state.plays[0]!.author;
    expect(w.finished).toBeFalsy();
    expect(w.state.stage).toBe('result');
    const v = views(w);
    expect((v.projector.game!.game as { final: boolean }).final).toBe(true);
    for (const p of P) expect((v.players[p]!.game!.game as { final: boolean }).final).toBe(true);
    const round = w.state.round;
    for (const p of P.filter((x) => x !== 'p1')) expect(code(w, pl(p), { type: 'next' })).toBe('notYourTurn'); // only this round's judge reveals the winner
    expect(w.finished).toBeFalsy();
    w = run(w, pl('p1'), { type: 'next' });
    expect(w.finished?.winners).toEqual([author]);
    expect(w.state.round).toBe(round);
  });

  it('skip round: unfinished → same judge, fresh options, nobody scores; completed (result / scoreboard) → next judge once', () => {
    let live = playAll(toPlaying(start()));
    live = run(live, HOST, { type: 'skipRound' });
    expect(live.state.stage).toBe('choosing');
    expect(live.state.judge).toBe('p1');
    expect(Object.values(live.scores).every((v) => v === 0)).toBe(true);
    live = flipAll(playAll(toPlaying(live)));
    const w = live.state.plays[0]!.author;
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'winner', playId: live.state.plays[0]!.id } });
    live = run(live, HOST, { type: 'skipRound' });
    expect(live.state.stage).toBe('choosing');
    expect(live.state.judge).toBe(w);
    expect(live.scores[w]).toBe(1);
    expect(live.state.wins[w]).toHaveLength(1);
  });

  it('no photos available → the judge can still upload; timeout plays a random caption; swap hand; Arabic only on phones', () => {
    const noPhotos = snap(Array.from({ length: 60 }, (_, i) => caption(i)));
    let live = run(start({}, noPhotos), pl('p1'), { type: 'next' }, noPhotos);
    expect(live.state.stage).toBe('choosing');
    expect(live.state.offers).toEqual([]);
    expect(live.state.exhausted).toBe(false);
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'upload' } }, noPhotos);
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'server:uploaded', temp: TEMP } }, noPhotos);
    live = run(live, pl('p1'), { type: 'gameAction', action: { type: 'usePhoto' } }, noPhotos);
    // swap
    const before = handOf(live, 'p2');
    live = run(live, pl('p2'), { type: 'gameAction', action: { type: 'swap' } }, noPhotos);
    expect(handOf(live, 'p2').some((id) => before.includes(id))).toBe(false);
    expect(JSON.stringify(gameOf(live, 'p2').hand)).toContain('تعليق');
    // p2 submits, p3 + p4 time out → random captions
    live = run(live, pl('p2'), { type: 'submit', payload: { cards: [{ card: handOf(live, 'p2')[0] }] } }, noPhotos);
    live = tick(live, 61_000, noPhotos);
    expect(live.state.stage).toBe('reading');
    expect(live.state.plays).toHaveLength(3);
    expect(JSON.stringify(views(live).projector)).not.toContain('تعليق');
  });

  it('personal captions: fill-at-reveal names are given at acceptance, never the restricted player; written captions with Add player', () => {
    const personal = caption(500, { fields: { text: '{player} after one more cookie' }, slots: [1], fillTiming: 'dealt', tone: 'personal' });
    const restr: CompiledRestrictions = { ...EMPTY_RESTRICTIONS, notNamed: { c500: ['p2', 'p3'] } };
    const c = snap([photo(1), photo(2), photo(3), photo(4), personal, ...Array.from({ length: 50 }, (_, i) => caption(i))], restr);
    let live = toPlaying(start({}, c), c);
    // a written caption with an Add player chip: the name is picked at random when it is accepted
    live = run(live, pl('p2'), { type: 'submit', payload: { cards: [{ write: '{player} at the buffet' }] } }, c);
    live = run(live, pl('p3'), { type: 'submit', payload: { cards: [{ card: handOf(live, 'p3')[0] }] } }, c);
    live = run(live, pl('p4'), { type: 'submit', payload: { cards: [{ card: handOf(live, 'p4')[0] }] } }, c);
    live = tick(live, 3100, c);
    const written = live.state.plays.find((p) => p.author === 'p2')!.caption;
    expect(written.kind).toBe('written');
    expect(written.text).toMatch(/^Name-p\d at the buffet$/);
    // the restricted card never names p2/p3 when it is shown
    const names = new Set<string>();
    for (let seed = 0; seed < 12; seed += 1) {
      const g = createLiveGame(memeGame, { players: P, joinOrder: P, starter: 'p1', settings: { target: 2, handSize: 7, pickSeconds: 60, uploadSeconds: 60, options: 2, swapHand: true, swaps: 2, writeMode: 'slot', blankCards: 5, showExample: true } }, { now, rng: seededRng(100 + seed), content: c });
      for (const p of P) for (const h of g.state.hands[p]!) {
        const rec = g.state.deck!.draws[h.id];
        if (rec?.card === 'c500' && rec.display.text) names.add(rec.display.text);
      }
    }
    for (const n of names) expect(n).not.toMatch(/Name-p2|Name-p3/);
  });

  it('content exhaustion at setup: too few captions for the answering players → contentExhausted (the write slot needs only one)', () => {
    const check = (c: ContentSnapshot, writeMode: string) => memeGame.checkSetup!({ now: 0, rng: seededRng(1), settings: { writeMode }, players: P, joinOrder: P, starter: 'p1', content: c } as never);
    const two = snap([photo(1), caption(1), caption(2)]);
    expect(check(two, 'off')).toBe('contentExhausted'); // 2 captions < 3 answering players
    expect(check(snap([photo(1), caption(1), caption(2), caption(3)]), 'off')).toBeNull();
    expect(check(snap([photo(1)]), 'slot')).toBe('contentExhausted'); // not one caption
    expect(check(two, 'slot')).toBeNull();
  });
});
