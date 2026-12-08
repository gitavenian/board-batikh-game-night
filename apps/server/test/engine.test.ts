import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, nextDeadline, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { EMPTY_RESTRICTIONS, type ContentSnapshot, type SnapshotCard } from '../src/modules/selection/types';
import { contentGame, type ContentGameState } from './engine/content-game';
import { sampleGame, type SampleState } from './engine/sample-game';

/** Shared engine — pure reducer tests with SYNTHETIC test games (no real game rules). */
const P = ['p1', 'p2', 'p3', 'p4'];
const HOST: Actor = { kind: 'host' };
const SYS: Actor = { kind: 'system' };
const ph = (id: string): Actor => ({ kind: 'player', playerId: id });
let now = 1_000_000;
const deps = () => ({ now, rng: seededRng(11) });

function newGame(engine: Partial<{ allowEdits: boolean }> = {}, settings: Record<string, unknown> = { writeSeconds: 60, target: 3 }) {
  now = 1_000_000;
  return createLiveGame(sampleGame, { players: P, joinOrder: P, starter: 'p1', settings: settings as never, engine }, deps());
}
function run(live: LiveGame<SampleState>, actor: Actor, cmd: EngineCommand) {
  const r = dispatch(sampleGame, live, actor, cmd, deps());
  if (!r.ok) throw new Error(`rejected ${r.code}`);
  return r;
}
const code = (live: LiveGame<SampleState>, actor: Actor, cmd: EngineCommand) => {
  const r = dispatch(sampleGame, live, actor, cmd, deps());
  return r.ok ? 'ok' : r.code;
};
/** intro → (Next by starter) → countdown → write phase */
function toWrite(engine: Partial<{ allowEdits: boolean }> = {}) {
  let live = newGame(engine);
  live = run(live, ph('p1'), { type: 'next' }).live;
  now += 3000;
  live = run(live, SYS, { type: 'tick' }).live;
  expect(live.state.stage).toBe('write');
  return live;
}

describe('authorization and phase flow', () => {
  it('only the right kind of actor may send each command', () => {
    const live = newGame();
    expect(code(live, HOST, { type: 'submit', payload: 'x' })).toBe('wrongDevice');
    expect(code(live, ph('p2'), { type: 'skipRound' })).toBe('notAllowed');
    expect(code(live, ph('p2'), { type: 'tick' })).toBe('notAllowed');
    expect(code(live, ph('stranger'), { type: 'next' })).toBe('notInGame');
    expect(code(live, ph('p2'), { type: 'next' })).toBe('notYourTurn'); // intro: the starter taps Begin
  });

  it('Next → 3…2…1 → the next phase starts with its own timer; ticks only when due', () => {
    let live = newGame();
    live = run(live, ph('p1'), { type: 'next' }).live;
    expect(code(live, ph('p1'), { type: 'next' })).toBe('alreadyTaken');
    expect(code(live, SYS, { type: 'tick' })).toBe('notAllowed'); // not due yet
    now += 3000;
    live = run(live, SYS, { type: 'tick' }).live;
    expect(live.timer).toEqual({ kind: 'running', endsAt: now + 60_000 });
    expect(nextDeadline(live)).toBe(now + 60_000);
  });
});

describe('submissions, early finish, timeouts', () => {
  it('duplicate / invalid / wrong player / stale phase are refused', () => {
    let live = toWrite();
    expect(code(live, ph('p1'), { type: 'submit', payload: 'x' })).toBe('notYourTurn'); // the judge doesn't write
    expect(code(live, ph('p2'), { type: 'submit', payload: '' })).toBe('invalidPayload');
    expect(code(live, ph('p2'), { type: 'submit', payload: 'a', phaseId: 'intro' })).toBe('stalePhase');
    live = run(live, ph('p2'), { type: 'submit', payload: 'a', phaseId: live.phaseId }).live;
    expect(code(live, ph('p2'), { type: 'submit', payload: 'b' })).toBe('alreadySubmitted');
  });

  it('everyone in → 3…2…1 → anonymous entries shuffled (stored canonically, never arrival order)', () => {
    let live = toWrite();
    for (const p of ['p4', 'p2', 'p3']) live = run(live, ph(p), { type: 'submit', payload: `ans-${p}` }).live;
    expect(Object.keys(live.submissions)).toEqual(['p2', 'p3', 'p4']);
    expect(live.countdown?.pending).toBe('phaseEnd');
    now += 3000;
    live = run(live, SYS, { type: 'tick' }).live;
    expect(live.state.stage).toBe('result');
    expect(live.state.answers.map((a) => a.playerId).sort()).toEqual(['p2', 'p3', 'p4']);
    expect(live.scores).toMatchObject({ p2: 1, p3: 1, p4: 1, p1: 0 });
  });

  it('timer end: drafts auto-submitted, missing listed; nothing accepted after the deadline', () => {
    let live = toWrite();
    live = run(live, ph('p2'), { type: 'draft', payload: 'typed' }).live;
    live = run(live, ph('p3'), { type: 'submit', payload: 'sent' }).live;
    now += 60_000;
    expect(code(live, ph('p4'), { type: 'submit', payload: 'late' })).toBe('timeUp');
    expect(code(live, ph('p4'), { type: 'draft', payload: 'late' })).toBe('timeUp');
    live = run(live, SYS, { type: 'tick' }).live;
    expect(live.state.answers.map((a) => [a.playerId, a.payload]).sort()).toEqual([['p2', 'typed'], ['p3', 'sent']]);
    expect(live.state.timedOut).toEqual(['p4']);
  });

  it('edit after submit: off by default; on → back to draft while others are still writing', () => {
    expect(code(toWrite(), ph('p2'), { type: 'edit' })).toBe('editNotAllowed');
    expect(code(toWrite({ allowEdits: true }), ph('p2'), { type: 'edit' })).toBe('wrongPhase'); // nothing submitted yet
    const off = run(toWrite(), ph('p2'), { type: 'submit', payload: 'a' }).live;
    expect(code(off, ph('p2'), { type: 'edit' })).toBe('editNotAllowed');
    let live = run(toWrite({ allowEdits: true }), ph('p2'), { type: 'submit', payload: 'a' }).live;
    live = run(live, ph('p2'), { type: 'edit' }).live;
    expect(live.editing).toEqual(['p2']);
    expect(live.drafts.p2).toBe('a');
    const views = buildViews(sampleGame, live, { now, players: P.map((id) => ({ id }) as never) });
    expect(views.projector.game!.engine.editing).toEqual(['p2']);
    live = run(live, ph('p2'), { type: 'submit', payload: 'b' }).live;
    live = run(live, ph('p3'), { type: 'submit', payload: 'c' }).live;
    live = run(live, ph('p4'), { type: 'submit', payload: 'd' }).live;
    expect(code(live, ph('p2'), { type: 'edit' })).toBe('editNotAllowed'); // everyone's in
    expect(live.countdown).not.toBeNull();
  });

  it('+30s: once per phase in total, only where allowed', () => {
    expect(code(newGame(), ph('p2'), { type: 'addTime' })).toBe('addTimeNotAvailable');
    let live = toWrite();
    const end = (live.timer as { endsAt: number }).endsAt;
    live = run(live, ph('p3'), { type: 'addTime' }).live;
    expect(live.timer).toEqual({ kind: 'running', endsAt: end + 30_000 });
    expect(code(live, ph('p4'), { type: 'addTime' })).toBe('timeAlreadyAdded');
  });
});

describe('pause, disconnects, kick, skip, end, scores', () => {
  it('pause keeps the remaining time; typing allowed, Submit refused; any phone resumes', () => {
    let live = toWrite();
    now += 10_000;
    live = run(live, HOST, { type: 'pause' }).live;
    expect(live.timer).toEqual({ kind: 'paused', remainingMs: 50_000 });
    expect(code(live, ph('p2'), { type: 'draft', payload: 'still typing' })).toBe('ok');
    expect(code(live, ph('p2'), { type: 'submit', payload: 'x' })).toBe('paused');
    now += 99_000;
    live = run(live, ph('p4'), { type: 'resume' }).live;
    expect(live.timer).toEqual({ kind: 'running', endsAt: now + 50_000 });
  });

  it('a disconnect during 3…2…1 pauses immediately; popup choices (first tap wins; not by the missing player)', () => {
    let live = toWrite();
    for (const p of ['p2', 'p3', 'p4']) live = run(live, ph(p), { type: 'submit', payload: 'x' }).live;
    live = run(live, SYS, { type: 'disconnected', playerId: 'p1' }).live; // the judge (role holder)
    expect(live.countdown).toBeNull();
    expect(live.disconnects).toEqual([{ playerId: 'p1', roleHolder: true, waiting: false }]);
    expect(code(live, ph('p2'), { type: 'resume' })).toBe('notAllowed');
    live = run(live, ph('p2'), { type: 'disconnectChoice', choice: 'wait' }).live;
    expect(code(live, ph('p3'), { type: 'disconnectChoice', choice: 'wait' })).toBe('alreadyTaken');
    live = run(live, ph('p3'), { type: 'disconnectChoice', choice: 'skip' }).live;
    expect(live.excluded).toEqual(['p1']);
    expect(live.state.judge).not.toBe('p1'); // the key role passed on
    expect(live.paused).toBeNull();
  });

  it('"continue with timeout rules": not required to submit; rejoins this game on reconnect', () => {
    let live = toWrite();
    live = run(live, SYS, { type: 'disconnected', playerId: 'p4' }).live;
    live = run(live, ph('p2'), { type: 'disconnectChoice', choice: 'timeoutRules' }).live;
    expect(live.absent).toEqual(['p4']);
    for (const p of ['p2', 'p3']) live = run(live, ph(p), { type: 'submit', payload: 'x' }).live;
    expect(live.countdown).not.toBeNull(); // p4 no longer blocks "everyone submitted"
    live = run(live, SYS, { type: 'reconnected', playerId: 'p4' }).live;
    expect(live.absent).toEqual([]);
  });

  it('reconnect resolves the popup; the game stays paused until Resume (approved 2026-12-08)', () => {
    let live = toWrite();
    live = run(live, SYS, { type: 'disconnected', playerId: 'p3' }).live;
    live = run(live, SYS, { type: 'reconnected', playerId: 'p3' }).live;
    expect(live.disconnects).toEqual([]);
    expect(live.paused).toEqual({ reason: 'host' });
  });

  it('popup resolves only when EVERY missing player is back; the game then waits for Resume', () => {
    let live = toWrite();
    live = run(live, SYS, { type: 'disconnected', playerId: 'p3' }).live;
    live = run(live, SYS, { type: 'disconnected', playerId: 'p4' }).live;
    live = run(live, SYS, { type: 'reconnected', playerId: 'p3' }).live;
    expect(live.disconnects.map((d) => d.playerId)).toEqual(['p4']);
    expect(live.paused).toEqual({ reason: 'disconnect' });
    live = run(live, SYS, { type: 'reconnected', playerId: 'p4' }).live;
    expect(live.disconnects).toEqual([]);
    expect(live.paused).toEqual({ reason: 'host' });
    expect(run(live, ph('p2'), { type: 'resume' }).live.paused).toBeNull();
  });

  it('a pause cancels countdowns: all-submitted restarts on Resume, Next must be tapped again (approved 2026-12-08)', () => {
    let live = toWrite();
    for (const p of ['p2', 'p3', 'p4']) live = run(live, ph(p), { type: 'submit', payload: 'x' }).live;
    live = run(live, HOST, { type: 'pause' }).live;
    expect(live.countdown).toBeNull();
    live = run(live, ph('p2'), { type: 'resume' }).live;
    expect(live.countdown).toEqual({ endsAt: now + 3000, pending: 'phaseEnd' });
    now += 3000;
    live = run(live, SYS, { type: 'tick' }).live; // result phase
    live = run(live, ph('p1'), { type: 'next' }).live;
    live = run(live, HOST, { type: 'pause', reason: 'settingsOpen' }).live;
    live = run(live, ph('p3'), { type: 'resume' }).live;
    expect(live.countdown).toBeNull();
    expect(live.state.stage).toBe('result');
    expect(run(live, ph('p1'), { type: 'next' }).live.countdown?.pending).toBe('next');
  });

  it('kick from this game / from tonight; skip round keeps the role holder; nobody scores', () => {
    let live = toWrite();
    const k = run(live, HOST, { type: 'kick', playerId: 'p4', scope: 'night' });
    expect(k.effects).toEqual([{ type: 'removeFromNight', playerId: 'p4' }]);
    expect(code(k.live, HOST, { type: 'kick', playerId: 'p4', scope: 'game' })).toBe('notInGame');
    live = run(k.live, ph('p2'), { type: 'submit', payload: 'x' }).live;
    const before = { judge: live.state.judge, phase: live.phaseId, scores: { ...live.scores } };
    live = run(live, HOST, { type: 'skipRound' }).live;
    expect(live.state.judge).toBe(before.judge);
    expect(live.phaseId).not.toBe(before.phase);
    expect(live.submissions).toEqual({});
    expect(live.scores).toEqual(before.scores);
  });

  it('score edit reaching the target ends the game immediately; finished games refuse commands', () => {
    const r = run(toWrite(), HOST, { type: 'editScore', scoreKey: 'p3', delta: 3 });
    expect(r.live.finished).toEqual({ winners: ['p3'], cancelled: false, reason: 'won' });
    expect(r.effects).toEqual([{ type: 'gameFinished', finished: r.live.finished }]);
    expect(code(r.live, ph('p2'), { type: 'submit', payload: 'x' })).toBe('noActiveGame');
    expect(code(r.live, HOST, { type: 'editScore', scoreKey: 'nobody', delta: 1 })).toBe('noActiveGame');
  });

  it('End game: Cancel (no winner) or Leader wins (tied leaders share the win — approved 2026-12-08)', () => {
    expect(run(toWrite(), HOST, { type: 'endGame', mode: 'cancel' }).live.finished).toEqual({ winners: [], cancelled: true, reason: 'cancelled' });
    let live = run(toWrite(), HOST, { type: 'editScore', scoreKey: 'p2', delta: 1 }).live;
    live = run(live, HOST, { type: 'editScore', scoreKey: 'p3', delta: 1 }).live;
    expect(run(live, HOST, { type: 'endGame', mode: 'leaderWins' }).live.finished).toEqual({ winners: ['p2', 'p3'], cancelled: false, reason: 'leaderWins' });
  });
});

describe('views (hidden information) and crash recovery', () => {
  it('each device gets only its own view; secrets and drafts never leak', () => {
    let live = toWrite();
    live = run(live, ph('p2'), { type: 'submit', payload: 'p2-ANSWER' }).live;
    live = run(live, ph('p3'), { type: 'draft', payload: 'p3-DRAFT' }).live;
    const v = buildViews(sampleGame, live, { now, players: [...P, 'late'].map((id) => ({ id }) as never), adminPlayerIds: ['p3'] });
    const projector = JSON.stringify(v.projector);
    expect(projector).not.toMatch(/p2-ANSWER|p3-DRAFT|SECRET|SERVER-ONLY/);
    expect(v.projector.game!.engine.submitted).toEqual(['p2']);
    const p2 = JSON.stringify(v.players.p2);
    expect(p2).toMatch(/SECRET-p2/);
    expect(p2).not.toMatch(/SECRET-p3|p3-DRAFT|SERVER-ONLY|adminOnly/);
    expect(v.players.p2!.game!.engine.yourSubmission).toBe('p2-ANSWER');
    expect(v.players.p3!.game!.engine.yourDraft).toBe('p3-DRAFT');
    expect(v.players.p3!.game!.admin).toEqual({ adminOnly: true });
    expect(v.players.late!.game!).toMatchObject({ game: null, engine: { inGame: false } }); // late joiner waits for the next game
  });

  it('restart: back PAUSED at the same moment with the remaining time; a finished game is unchanged', () => {
    let live = toWrite();
    now += 20_000;
    live = run(live, ph('p2'), { type: 'submit', payload: 'x' }).live;
    const saved = JSON.parse(JSON.stringify(live)) as LiveGame<SampleState>;
    const restored = restoreAfterCrash(saved);
    expect(restored.paused).toEqual({ reason: 'crashRecovery' });
    expect(restored.timer).toEqual({ kind: 'paused', remainingMs: 40_000 });
    expect(restored.submissions).toEqual(saved.submissions);
    expect(restored.version).toBe(saved.version + 1);
    const done = run(live, HOST, { type: 'endGame', mode: 'cancel' }).live;
    expect(restoreAfterCrash(done)).toEqual(done);
  });
});

describe('content exhaustion (approved decision 4)', () => {
  const q = (i: number): SnapshotCard => ({ id: `c${i}`, cardId: `SY-Q${i}`, game: 'fishy', cardType: 'question', language: 'en', tone: null, fields: { text: `Synthetic question ${i}?`, answer: `SECRET-ANSWER-${i}` }, fillTiming: null, translationAr: null, slots: [] });
  const snap = (n: number): ContentSnapshot => ({ game: 'fishy', playthroughId: 'pt', players: P.map((id) => ({ id, names: { en: id }, pronoun: 'he' })), cards: Array.from({ length: n }, (_, i) => q(i)), restrictions: EMPTY_RESTRICTIONS, recentShown: [], shownTonight: [], nameHistory: {}, seenBy: {}, askedAbout: {} });
  const cdeps = (content: ContentSnapshot) => ({ now, rng: seededRng(5), content });
  const c = (live: LiveGame<ContentGameState>, actor: Actor, cmd: EngineCommand, content: ContentSnapshot) => dispatch(contentGame, live, actor, cmd, cdeps(content));

  it('no valid round → paused for the laptop host; phones cannot resume; skip retries; End game closes it', () => {
    const content = snap(3);
    let live = createLiveGame(contentGame, { players: P, joinOrder: P, starter: 'p1', settings: {} }, cdeps(content));
    expect(live.state.options).toHaveLength(2);
    // play round 1: pick, everyone answers, Next → round 2 has only one card left → fewer options
    let r = c(live, ph('p1'), { type: 'gameAction', action: { type: 'pick', drawId: live.state.options[0] } }, content);
    live = (r as { live: LiveGame<ContentGameState> }).live;
    for (const p of ['p2', 'p3', 'p4']) live = (c(live, ph(p), { type: 'submit', payload: 'x' }, content) as { live: LiveGame<ContentGameState> }).live;
    now += 3000;
    live = (c(live, SYS, { type: 'tick' }, content) as { live: LiveGame<ContentGameState> }).live;
    live = (c(live, ph('p1'), { type: 'next' }, content) as { live: LiveGame<ContentGameState> }).live;
    now += 3000;
    live = (c(live, SYS, { type: 'tick' }, content) as { live: LiveGame<ContentGameState> }).live;
    expect(live.state.options).toHaveLength(2); // q1 & q2 still unseen by p2
    // simulate everything already seen by the next guesser → exhausted
    const seenAll = { ...content, seenBy: { p2: ['c0', 'c1', 'c2'], p3: ['c0', 'c1', 'c2'] } };
    r = c(live, HOST, { type: 'skipRound' }, seenAll);
    live = (r as { live: LiveGame<ContentGameState> }).live;
    expect(live.paused).toEqual({ reason: 'contentExhausted' });
    expect(c(live, ph('p3'), { type: 'resume' }, seenAll)).toMatchObject({ ok: false, code: 'contentExhausted' });
    // a disconnect + "continue" never bypasses the host's decision
    live = (c(live, SYS, { type: 'disconnected', playerId: 'p4' }, seenAll) as { live: LiveGame<ContentGameState> }).live;
    live = (c(live, ph('p3'), { type: 'disconnectChoice', choice: 'timeoutRules' }, seenAll) as { live: LiveGame<ContentGameState> }).live;
    expect(live.paused).toEqual({ reason: 'contentExhausted' });
    const views = buildViews(contentGame, live, { now, players: P.map((id) => ({ id }) as never) });
    expect(views.projector.overlay).toEqual({ kind: 'paused', reason: 'contentExhausted' });
    expect(views.players.p2!.game!.engine.canResume).toBe(false);
    // host retries with fresh content available → anyone may resume again
    live = (c(live, HOST, { type: 'skipRound' }, content) as { live: LiveGame<ContentGameState> }).live;
    expect(live.paused).toEqual({ reason: 'host' });
    expect(c(live, ph('p3'), { type: 'resume' }, content).ok).toBe(true);
    // or the host ends it
    expect((c(live, HOST, { type: 'endGame', mode: 'cancel' }, content) as { live: LiveGame<ContentGameState> }).live.finished?.cancelled).toBe(true);
  });

  it('hidden information: options only on the Guesser\'s phone; the answer only on the fish phones', () => {
    const content = snap(4);
    let live = createLiveGame(contentGame, { players: P, joinOrder: P, starter: 'p1', settings: {} }, cdeps(content));
    let v = buildViews(contentGame, live, { now, players: P.map((id) => ({ id }) as never) });
    expect(JSON.stringify(v.projector)).not.toMatch(/Synthetic question|SECRET-ANSWER|SY-Q/);
    expect(JSON.stringify(v.players.p2)).not.toMatch(/Synthetic question/);
    expect(JSON.stringify(v.players.p1)).toMatch(/Synthetic question/);
    expect(JSON.stringify(v.players.p1)).not.toMatch(/SECRET-ANSWER|SY-Q/);
    live = (c(live, ph('p1'), { type: 'gameAction', action: { type: 'pick', drawId: live.state.options[1] } }, content) as { live: LiveGame<ContentGameState> }).live;
    v = buildViews(contentGame, live, { now, players: P.map((id) => ({ id }) as never) });
    expect(JSON.stringify(v.players.p1)).not.toMatch(/SECRET-ANSWER/);
    expect(JSON.stringify(v.players.p3)).toMatch(/SECRET-ANSWER/);
    expect(JSON.stringify(v.projector)).not.toMatch(/SECRET-ANSWER/);
    expect(live.state.deck.seenAdded).toHaveLength(1); // only the picked question is Seen
  });
});
