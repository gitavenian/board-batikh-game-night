import { describe, expect, it } from 'vitest';
import { buildViews, createLiveGame, dispatch, restoreAfterCrash, seededRng, type Actor, type EngineCommand, type LiveGame } from '../src/modules/engine';
import { sampleGame, type SampleState } from './engine/sample-game';

/** Owner 2026-12-14 — phone Pause/Resume for every player, admin game management + live timer editing (engine level, synthetic test game). */
const P = ['p1', 'p2', 'p3', 'p4'];
const HOST: Actor = { kind: 'host' };
const SYS: Actor = { kind: 'system' };
const ph = (id: string): Actor => ({ kind: 'player', playerId: id });
let now = 1_000_000;
const deps = () => ({ now, rng: seededRng(7) });
const newGame = () => {
  now = 1_000_000;
  return createLiveGame(sampleGame, { players: P, joinOrder: P, starter: 'p1', settings: { writeSeconds: 60, target: 3 } as never, engine: {} }, deps());
};
const run = (live: LiveGame<SampleState>, actor: Actor, cmd: EngineCommand) => {
  const r = dispatch(sampleGame, live, actor, cmd, deps());
  if (!r.ok) throw new Error(`rejected ${r.code}`);
  return r;
};
const code = (live: LiveGame<SampleState>, actor: Actor, cmd: EngineCommand) => {
  const r = dispatch(sampleGame, live, actor, cmd, deps());
  return r.ok ? 'ok' : r.code;
};
const toWrite = () => run(newGame(), ph('p1'), { type: 'next' }).live;
const players = P.map((id, i) => ({ id, name: id, color: '#000000', photoUrl: null, joinNumber: i + 1, connected: true }));

describe('phone Pause / Resume (every player in the game)', () => {
  it('a player pauses, any player resumes; a stranger and the system cannot pause', () => {
    let live = toWrite();
    expect(code(live, ph('stranger'), { type: 'pause' })).toBe('notInGame');
    expect(code(live, SYS, { type: 'pause' })).toBe('notAllowed');
    live = run(live, ph('p3'), { type: 'pause' }).live;
    expect(live.paused?.reason).toBe('host');
    expect(live.timer.kind).toBe('paused');
    // a second pause (double tap / two phones) is a harmless no-op
    const again = run(live, ph('p2'), { type: 'pause' }).live;
    expect(again.paused?.reason).toBe('host');
    live = run(again, ph('p4'), { type: 'resume' }).live;
    expect(live.paused).toBeNull();
    expect(live.timer.kind).toBe('running');
  });
  it('a player cannot choose the laptop-only "settingsOpen" reason', () => {
    const live = run(toWrite(), ph('p2'), { type: 'pause', reason: 'settingsOpen' }).live;
    expect(live.paused?.reason).toBe('host');
  });
  it('views: canPause for players in the game while running, not while paused', () => {
    let live = toWrite();
    let v = buildViews(sampleGame, live, { now, players });
    expect((v.players.p2!.game as { engine: { canPause: boolean } }).engine.canPause).toBe(true);
    live = run(live, ph('p2'), { type: 'pause' }).live;
    v = buildViews(sampleGame, live, { now, players });
    expect((v.players.p2!.game as { engine: { canPause: boolean } }).engine.canPause).toBe(false);
  });
});

describe('game management stays host-level (the admin phone reaches it only through the server-verified bridge)', () => {
  it('players cannot skip, end, set timers or add managed time', () => {
    const live = toWrite();
    for (const cmd of [
      { type: 'skipRound' },
      { type: 'endGame', mode: 'leaderWins' },
      { type: 'endGame', mode: 'cancel' },
      { type: 'setTimer', key: 'writeSeconds', value: 30 },
      { type: 'manageAddTime', requestId: 'r1' },
    ] as EngineCommand[]) expect(code(live, ph('p1'), cmd)).toBe('notAllowed');
  });
  it('finish: tied leaders share the win; cancel: no winner', () => {
    const live = toWrite();
    live.scores = { p1: 2, p2: 2, p3: 1, p4: 0 };
    const fin = run(live, HOST, { type: 'endGame', mode: 'leaderWins' }).live;
    expect(fin.finished?.reason).toBe('leaderWins');
    expect([...fin.finished!.winners].sort()).toEqual(['p1', 'p2']);
    const can = run(live, HOST, { type: 'endGame', mode: 'cancel' }).live;
    expect(can.finished).toMatchObject({ winners: [], cancelled: true, reason: 'cancelled' });
    expect(code(fin, HOST, { type: 'endGame', mode: 'cancel' })).toBe('noActiveGame');
  });
  it('a stale phase id is refused (skip / end meant for an earlier phase)', () => {
    const live = toWrite();
    expect(code(live, HOST, { type: 'skipRound', phaseId: 'intro' })).toBe('stalePhase');
    expect(code(live, HOST, { type: 'endGame', mode: 'cancel', phaseId: 'intro' })).toBe('stalePhase');
    expect(code(live, HOST, { type: 'skipRound', phaseId: live.phaseId })).toBe('ok');
  });
});

describe('live timer editing', () => {
  it('a duration change applies from the NEXT phase; the running countdown is untouched', () => {
    const live = toWrite();
    const endsAt = live.timer.kind === 'running' ? live.timer.endsAt : 0;
    const changed = run(live, HOST, { type: 'setTimer', key: 'writeSeconds', value: 30 }).live;
    expect(changed.timer).toEqual(live.timer);
    expect(changed.timer.kind === 'running' && changed.timer.endsAt).toBe(endsAt);
    expect(changed.settings.writeSeconds).toBe(30);
    expect(changed.state.writeTimer).toBe(30_000);
    expect(changed.phaseId).toBe(live.phaseId); // no phase transition
  });
  it('No limit where allowed; out-of-range, unknown and non-timer settings refused; same value = duplicate', () => {
    const live = toWrite();
    expect(run(live, HOST, { type: 'setTimer', key: 'writeSeconds', value: 'noLimit' }).live.state.writeTimer).toBe('noLimit');
    expect(code(live, HOST, { type: 'setTimer', key: 'writeSeconds', value: 5 })).toBe('invalidPayload');
    expect(code(live, HOST, { type: 'setTimer', key: 'writeSeconds', value: 301 })).toBe('invalidPayload');
    expect(code(live, HOST, { type: 'setTimer', key: 'target', value: 5 })).toBe('invalidPayload');
    expect(code(live, HOST, { type: 'setTimer', key: 'nope', value: 30 })).toBe('invalidPayload');
    expect(code(live, HOST, { type: 'setTimer', key: 'writeSeconds', value: 60 })).toBe('alreadyTaken');
  });
  it('add time now: +30 s on the running timer, once per request id (repeated delivery never adds twice)', () => {
    const live = toWrite();
    const before = live.timer.kind === 'running' ? live.timer.endsAt : 0;
    const once = run(live, HOST, { type: 'manageAddTime', requestId: 'req-aaaaaaaaaaaaaaaa' }).live;
    expect(once.timer.kind === 'running' && once.timer.endsAt).toBe(before + 30_000);
    expect(code(once, HOST, { type: 'manageAddTime', requestId: 'req-aaaaaaaaaaaaaaaa' })).toBe('alreadyTaken');
    const twice = run(once, HOST, { type: 'manageAddTime', requestId: 'req-bbbbbbbbbbbbbbbb' }).live;
    expect(twice.timer.kind === 'running' && twice.timer.endsAt).toBe(before + 60_000);
    expect(twice.addTimeUsed).toBe(false); // the players' own one-time +30s stays available
  });
  it('add time while paused is kept for the resume', () => {
    let live = run(toWrite(), ph('p2'), { type: 'pause' }).live;
    const left = live.timer.kind === 'paused' ? live.timer.remainingMs : 0;
    live = run(live, HOST, { type: 'manageAddTime', requestId: 'req-cccccccccccccccc' }).live;
    expect(live.timer.kind === 'paused' && live.timer.remainingMs).toBe(left + 30_000);
    live = run(live, ph('p3'), { type: 'resume' }).live;
    expect(live.timer.kind === 'running' && live.timer.endsAt - now).toBe(left + 30_000);
  });
  it('never in an untimed phase, never after time is up', () => {
    const intro = newGame();
    expect(code(intro, HOST, { type: 'manageAddTime', requestId: 'req-dddddddddddddddd' })).toBe('addTimeNotAvailable');
    const live = toWrite();
    now += 61_000;
    expect(code(live, HOST, { type: 'manageAddTime', requestId: 'req-eeeeeeeeeeeeeeee' })).toBe('timeUp');
  });
  it('admin manage view: only for the admin player, lists the game timers with the setup step', () => {
    const live = toWrite();
    const v = buildViews(sampleGame, live, { now, players, adminPlayerIds: ['p4'] });
    const eng = (id: string) => (v.players[id]!.game as { engine: { manage?: { timers: { key: string; value: unknown }[]; canAddTime: boolean; canSkip: boolean } } }).engine;
    expect(eng('p1').manage).toBeUndefined();
    expect(eng('p4').manage).toMatchObject({ canSkip: true, canEnd: true, canAddTime: true, addTimeSeconds: 30 });
    expect(eng('p4').manage!.timers).toEqual([{ key: 'writeSeconds', label: 'writeSeconds', value: 60, min: 10, max: 300, step: 5, allowNoLimit: true }]);
    expect(JSON.stringify(v.projector)).not.toContain('manage');
  });
  it('timer settings and added time survive a crash resume', () => {
    let live = toWrite();
    live = run(live, HOST, { type: 'setTimer', key: 'writeSeconds', value: 120 }).live;
    live = run(live, HOST, { type: 'manageAddTime', requestId: 'req-ffffffffffffffff' }).live;
    const saved = JSON.parse(JSON.stringify(live)) as LiveGame<SampleState>;
    const back = restoreAfterCrash(saved, sampleGame);
    expect(back.state.writeTimer).toBe(120_000);
    expect(back.settings.writeSeconds).toBe(120);
    expect(back.recentRequests).toContain('req-ffffffffffffffff');
    expect(code(back, HOST, { type: 'manageAddTime', requestId: 'req-ffffffffffffffff' })).toBe('alreadyTaken');
  });
});
