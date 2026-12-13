import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import { io, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { hashPassphrase } from '../src/modules/auth/passphrase';
import { GAME_MODULES } from '../src/modules/gameplay/gameplay.module';
import { SessionService } from '../src/modules/night/session.service';
import { CorsIoAdapter } from '../src/modules/realtime/cors-io.adapter';
import { GameplayBridge } from '../src/modules/realtime/gameplay.bridge';
import { contentGame } from './engine/content-game';
import { sampleGame } from './engine/sample-game';
import { APP_WARMUP_TIMEOUT_MS } from './helpers/app';
import { allocateTestDbName, dropTestDatabase, TEST_SERVER_URI } from './helpers/mongo';

/**
 * Gameplay over real Socket.IO (2026-12-08): authenticated laptop (projector + ⚙️), several phones,
 * SYNTHETIC game modules and SYNTHETIC data on an isolated board_batikh_test_* database; the app is
 * restarted on the same database to test recovery.
 */
const mongoUp = inject('mongoAvailable');
const ORIGIN = 'http://localhost:3000';
const PASS = 'synthetic-test-passphrase-123';
/** Same engine-test game with a 1-second minimum writing timer (fast timer tests). */
const fastSample = { ...sampleGame, settingsSpec: { ...sampleGame.settingsSpec, writeSeconds: { kind: 'seconds' as const, default: 60, min: 1, max: 300, allowNoLimit: true } } };

type View = { audience: string; seq: number; screen: string; players: { id: string; connected: boolean }[]; overlay: { kind: string; reason?: string }; timer: { kind: string; endsAt?: number; serverNow?: number }; you?: { playerId: string }; game?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Rejection = { code: string; event: string; message?: string };

describe.skipIf(!mongoUp)('gameplay over Socket.IO (e2e)', () => {
  const db = allocateTestDbName();
  let app: INestApplication | null = null;
  let base = '';
  let conn: Connection;
  let cookie = '';
  const open: Socket[] = [];
  const views = new Map<Socket, View[]>();
  const rejections = new Map<Socket, Rejection[]>();
  const P: Record<string, string> = {};
  const T: Record<string, string> = {};
  const S: Record<string, Socket> = {};
  let host: Socket;
  let pack = '';
  /** A connected phone that never joined (anonymous): must never receive any view. */
  let spy: Socket;

  async function boot(): Promise<INestApplication> {
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(GAME_MODULES).useValue([fastSample, contentGame]).compile();
    const a = moduleRef.createNestApplication({ logger: false });
    a.useWebSocketAdapter(new CorsIoAdapter(a, [ORIGIN]));
    await a.listen(0, '127.0.0.1');
    base = (await a.getUrl()).replace('[::1]', '127.0.0.1');
    conn = a.get<Connection>(getConnectionToken());
    return a;
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const track = (s: Socket) => {
    open.push(s);
    views.set(s, []);
    rejections.set(s, []);
    s.on('view', (v: View) => views.get(s)!.push(v));
    s.on('rejected', (r: Rejection) => rejections.get(s)!.push(r));
    return s;
  };
  const once = <T = unknown>(s: Socket, event: string, ms = 4000) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
      s.once(event, (d: T) => {
        clearTimeout(timer);
        resolve(d);
      });
    });
  const phone = (token: string) => track(io(`${base}/play`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: ORIGIN }, auth: { token }, reconnection: false, forceNew: true }));
  const laptop = () => track(io(`${base}/host`, { path: '/socket.io', transports: ['websocket'], extraHeaders: { origin: ORIGIN, cookie }, reconnection: false, forceNew: true }));
  /** Latest view on a socket that satisfies `pred` (waits for it). */
  async function until(s: Socket, pred: (v: View) => boolean, ms = 8000): Promise<View> {
    const start = Date.now();
    while (Date.now() - start < ms) {
      const v = views.get(s)!.at(-1);
      if (v && pred(v)) return v;
      await sleep(20);
    }
    throw new Error(`no matching view (last: ${JSON.stringify(views.get(s)!.at(-1))?.slice(0, 300)})`);
  }
  /** Emits and waits for the refusal of that event (or none). */
  async function refusal(s: Socket, event: string, body: unknown, ms = 2500): Promise<string | null> {
    const before = rejections.get(s)!.length;
    const viewsBefore = views.get(s)!.length;
    s.emit(event, body);
    const start = Date.now();
    while (Date.now() - start < ms) {
      const r = rejections.get(s)!.slice(before).find((x) => x.event === event);
      if (r) return r.code;
      // accepted commands republish views; refusals are sent before any republish
      if (views.get(s)!.length > viewsBefore && Date.now() - start > 250) return null;
      await sleep(15);
    }
    return null;
  }
  async function admit(key: string) {
    T[key] = SessionService.newToken();
    const s = phone(T[key]!);
    expect(await once<{ status: string }>(s, 'identity')).toEqual({ status: 'anonymous' });
    s.emit('claimPlayer', { playerId: P[key] });
    const pending = await once<{ requestId: string }>(s, 'claimPending');
    host.emit('approvePlayer', { requestId: pending.requestId });
    expect(await once<{ status: string }>(s, 'identity')).toMatchObject({ status: 'active', playerId: P[key] });
    S[key] = s;
  }
  const allText = (s: Socket) => JSON.stringify(views.get(s));

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_SERVER_URI;
    process.env.MONGODB_TEST_DB = db;
    process.env.NODE_ENV = 'test';
    process.env.WEB_ORIGINS = ORIGIN;
    process.env.NIGHT_MODE = 'laptop';
    process.env.HOST_PASSPHRASE_HASH = await hashPassphrase(PASS);
    process.env.SOCKET_RATE_LIMIT = '200';
    app = await boot();
    for (const k of ['a', 'b', 'c', 'd']) {
      const doc = await conn.db!.collection('players').insertOne({ names: { en: `Synthetic ${k}`, ar: null, hy: null }, color: '#303030', pronoun: 'he', active: true, isAdmin: k === 'a', createdAt: new Date(), updatedAt: new Date() });
      P[k] = String(doc.insertedId);
    }
    for (const key of ['cah', 'fishy']) await conn.db!.collection('games').insertOne({ key, displayName: `Synthetic ${key}`, sticker: null, createdAt: new Date(), updatedAt: new Date() });
    pack = String((await conn.models.Pack!.create({ game: 'fishy', language: 'en', style: 'S', name: 'Sounds Fishy - English - Synthetic' }))._id);
    for (const i of [1, 2]) await conn.models.Card!.create({ cardId: `SY-Q00${i}`, pack, game: 'fishy', cardType: 'question', text: `Synthetic question ${i}?`, answer: `SECRET-ANSWER-${i}` });
    const login = await fetch(`${base}/auth/host/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ passphrase: PASS }) });
    cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    host = laptop();
    host.emit('openNight', { isTest: false });
    await once(host, 'hostView');
    for (const k of ['a', 'b', 'c', 'd']) await admit(k);
  }, APP_WARMUP_TIMEOUT_MS);

  afterAll(async () => {
    for (const s of open) s.close();
    await app?.close();
    await dropTestDatabase(db);
    delete process.env.HOST_PASSPHRASE_HASH;
    delete process.env.SOCKET_RATE_LIMIT;
  });

  it('lobby status, setup (first tap wins, owner only, live on the projector), Start waits, Start now', async () => {
    spy = phone(SessionService.newToken());
    await once(spy, 'identity');
    S.d!.close(); // d is a lobby member but disconnected
    const menu = await until(host, (v) => v.screen === 'menu' && v.game?.lobby?.missing?.length === 1);
    expect(menu.game.lobby.missing).toEqual([P.d]);
    expect(menu.players.find((p) => p.id === P.d)).toMatchObject({ connected: false });
    expect(await refusal(S.a!, 'pickGame', { game: 'herd' })).toBe('notAllowed'); // no module for it
    expect(await refusal(S.a!, 'pickGame', { game: 'cah' })).toBeNull();
    expect(await refusal(S.b!, 'pickGame', { game: 'fishy' })).toBe('alreadyTaken');
    expect(await refusal(S.b!, 'changeSetting', { key: 'writeSeconds', value: 5 })).toBe('notYourTurn');
    expect(await refusal(S.a!, 'changeSetting', { key: 'writeSeconds', value: 0 })).toBe('invalidPayload');
    expect(await refusal(S.a!, 'changeSetting', { key: 'writeSeconds', value: 2 })).toBeNull();
    const setup = await until(host, (v) => v.screen === 'setup' && v.game?.setup?.settings?.writeSeconds === 2);
    expect(setup.game.setup).toMatchObject({ game: 'cah', owner: P.a, justChanged: 'writeSeconds' });
    expect((await until(S.b!, (v) => v.screen === 'setup')).game).toMatchObject({ isSetupOwner: false, canTakeOverSetup: false });
    expect(await refusal(S.b!, 'takeOverSetup', {})).toBe('notAllowed'); // the owner is connected
    expect(await refusal(S.a!, 'start', {})).toBe('waitingForPlayers');
    expect(await refusal(S.b!, 'startNow', {})).toBe('notYourTurn');
    expect(await refusal(S.a!, 'startNow', {})).toBeNull();
    const game = await until(host, (v) => v.screen === 'game');
    expect(game.game.engine.phaseId).toBe('intro');
    const out = await until(S.c!, (v) => v.screen === 'game');
    expect(out.game.engine.inGame).toBe(true);
  });

  it('phase commands, authorization, hidden information, timer sync, pause/resume', async () => {
    const intro = await until(host, (v) => v.screen === 'game');
    const starter = intro.game.game.judge as string;
    const key = Object.keys(P).find((k) => P[k] === starter)!;
    const writers = ['a', 'b', 'c'].filter((k) => k !== key);
    expect(await refusal(S[writers[0]!]!, 'begin', { phaseId: 'intro' })).toBe('notYourTurn');
    expect(await refusal(S[key]!, 'begin', { phaseId: 'intro' })).toBeNull();
    const write = await until(host, (v) => v.game?.engine?.phaseId?.endsWith(':write'), 6000);
    expect(write.timer).toMatchObject({ kind: 'running', canAddTime: true });
    expect(write.timer.endsAt! - write.timer.serverNow!).toBeGreaterThan(1000); // phones count down from endsAt
    // host-only commands are never accepted from a phone; laptop events don't exist on /play
    for (const event of ['pause', 'skipRound', 'editScore', 'endGame', 'kick']) expect(await refusal(S.b!, event, {})).toBe('notAllowed');
    // concurrent + duplicate submissions
    const w0 = S[writers[0]!]!;
    const beforeSubmit = rejections.get(w0)!.length;
    w0.emit('submit', { payload: 'ANSWER-ONE', phaseId: write.game.engine.phaseId });
    w0.emit('submit', { payload: 'ANSWER-TWO', phaseId: write.game.engine.phaseId });
    await until(host, (v) => v.game?.engine?.submitted?.length === 1);
    await sleep(300);
    expect(rejections.get(w0)!.slice(beforeSubmit).filter((r) => r.event === 'submit').map((r) => r.code)).toEqual(['alreadySubmitted']);
    expect(await refusal(w0, 'submit', { payload: 'x', phaseId: 'intro' })).toBe('stalePhase');
    const mine = await until(w0, (v) => v.game?.engine?.submitted === true);
    expect(['ANSWER-ONE', 'ANSWER-TWO']).toContain(mine.game.engine.yourSubmission);
    // the projector never sees the answer text, drafts or anyone's secrets; phones only their own
    expect(JSON.stringify(await until(host, (v) => v.game?.engine?.submitted?.length === 1))).not.toMatch(/ANSWER-|SECRET-|SERVER-ONLY/);
    for (const k of ['a', 'b', 'c']) {
      const text = allText(S[k]!);
      expect(text).toContain(`SECRET-${P[k]}`);
      for (const other of ['a', 'b', 'c', 'd'].filter((o) => o !== k)) expect(text).not.toContain(`SECRET-${P[other]}`);
      expect(text).not.toMatch(/SERVER-ONLY/);
    }
    expect(allText(S[writers[1]!]!)).not.toMatch(/ANSWER-/);
    // pause from the laptop → every device shows it; a phone resumes; remaining time kept
    host.emit('pause', {});
    const paused = await until(S[writers[1]!]!, (v) => v.overlay.kind === 'paused');
    expect(paused.timer.kind).toBe('paused');
    expect(await refusal(S[writers[1]!]!, 'submit', { payload: 'x' })).toBe('paused');
    expect(await refusal(S[writers[1]!]!, 'resume', {})).toBeNull();
    await until(host, (v) => v.overlay.kind === 'none' && v.timer.kind === 'running');
    // owner 2026-12-14: any player in the game pauses from the phone ⚙️; a never-joined phone cannot
    expect(await refusal(spy, 'pauseGame', {})).toBe('notAllowed');
    expect(await refusal(S[writers[0]!]!, 'pauseGame', {})).toBeNull();
    await until(host, (v) => v.overlay.kind === 'paused' && v.timer.kind === 'paused');
    expect(await refusal(S[writers[1]!]!, 'resume', {})).toBeNull();
    await until(host, (v) => v.overlay.kind === 'none' && v.timer.kind === 'running');
    // the admin phone (database flag) changes a timer for the next phases: the running countdown is untouched
    const endsBefore = (await until(host, (v) => v.timer.kind === 'running')).timer.endsAt;
    expect(await refusal(S.a!, 'manageTimer', { key: 'writeSeconds', value: 30 })).toBeNull();
    const am = await until(S.a!, (v) => v.game?.engine?.manage?.timers?.[0]?.value === 30);
    expect(am.timer.endsAt).toBe(endsBefore);
    expect(await refusal(S.a!, 'manageTimer', { key: 'writeSeconds', value: 9999 })).toBe('invalidPayload');
    expect(await refusal(S.a!, 'manageTimer', { key: 'target', value: 5 })).toBe('invalidPayload');
    expect(await refusal(S.b!, 'manageTimer', { key: 'writeSeconds', value: 40 })).toBe('notAllowed');
    // timer deadline: the last writer never submits → the server closes the phase (2 s)
    const result = await until(host, (v) => v.game?.game?.stage === 'result', 6000);
    expect(result.game.game.answers).toHaveLength(1);
    // an anonymous (never-joined) phone only ever received the public join list — no game data, no secrets
    expect(views.get(spy)!.every((v) => v.game?.join !== undefined && v.game?.engine === undefined)).toBe(true);
    expect(JSON.stringify(views.get(spy))).not.toMatch(/SECRET-|ANSWER-|SERVER-ONLY/);
    expect(await refusal(spy, 'submit', { payload: 'x' })).toBe('notAllowed');
    expect(await refusal(spy, 'resume', {})).toBe('notAllowed');
  });

  it('disconnect popup, reconnection with state recovery, device replacement, kick from this game', async () => {
    const live = await until(host, (v) => v.game?.game?.stage === 'result');
    const judgeKey = Object.keys(P).find((k) => P[k] === live.game.game.judge)!;
    const other = ['a', 'b', 'c'].filter((k) => k !== judgeKey);
    // a phone drops → paused with the popup on every device
    S[other[0]!]!.close();
    await until(host, (v) => v.overlay.kind === 'disconnected');
    expect(await refusal(S[other[1]!]!, 'disconnectChoice', { choice: 'wait' })).toBeNull();
    // the same phone comes back with its token → popup resolved, still paused, its own view restored
    const back = phone(T[other[0]!]!);
    expect(await once<{ status: string }>(back, 'identity')).toMatchObject({ status: 'active' });
    S[other[0]!] = back;
    const restored = await until(back, (v) => v.screen === 'game' && v.overlay.kind === 'paused');
    expect(JSON.stringify(restored)).toContain(`SECRET-${P[other[0]!]}`);
    expect(await refusal(back, 'resume', {})).toBeNull();
    // device replacement: another device asks; the current device approves; the old one is replaced
    const t2 = SessionService.newToken();
    const second = phone(t2);
    await once(second, 'identity');
    second.emit('claimPlayer', { playerId: P[other[1]!] });
    await once(second, 'takeoverRequired');
    second.emit('confirmTakeover', { playerId: P[other[1]!] });
    const req = await once<{ requestId: string }>(S[other[1]!]!, 'takeoverRequest');
    const replaced = once(S[other[1]!]!, 'replaced');
    S[other[1]!]!.emit('approveTakeover', { requestId: req.requestId });
    await replaced;
    S[other[1]!] = second;
    T[other[1]!] = t2;
    expect(JSON.stringify(await until(second, (v) => v.screen === 'game'))).toContain(`SECRET-${P[other[1]!]}`);
    // ⚙️ kick from this game: out of the game, still in tonight's lobby
    host.emit('kick', { playerId: P[other[1]!], scope: 'game' });
    const kicked = await until(second, (v) => v.game?.engine?.inGame === false);
    expect(kicked.game.game).toBeNull();
    expect(JSON.stringify(kicked.game)).not.toContain('SECRET-');
  });

  it('end game → winner screen → back to menu; result recorded once', async () => {
    host.emit('endGame', { mode: 'leaderWins' });
    const winner = await until(host, (v) => v.screen === 'winner');
    expect(winner.game.engine.finished).toMatchObject({ cancelled: false, reason: 'leaderWins' });
    expect(await refusal(S.a!, 'backToMenu', {})).toBeNull();
    await until(host, (v) => v.screen === 'menu');
    const night = await conn.db!.collection('nights').findOne({ status: 'open' });
    expect(night!.gamesPlayed).toHaveLength(1);
    expect(await conn.db!.collection('livestates').countDocuments()).toBe(0);
  });

  it('content game: options only to the Guesser, answers only to the fish, exhaustion → laptop decides', async () => {
    S.d = phone(T.d!); // everyone connected again
    await once(S.d, 'identity');
    await until(host, (v) => v.screen === 'menu' && v.game?.lobby?.ready === true);
    const owner = S.b!;
    expect(await refusal(owner, 'pickGame', { game: 'fishy' })).toBeNull();
    expect(await refusal(owner, 'changeSetting', { key: 'packs', value: [{ pack: 'not-an-id' }] })).toBe('invalidPayload');
    expect(await refusal(owner, 'changeSetting', { key: 'packs', value: [{ pack }] })).toBeNull();
    expect(await refusal(owner, 'start', {})).toBeNull();
    const g = await until(host, (v) => v.screen === 'game' && v.game?.game?.optionCount === 2);
    expect(JSON.stringify(g)).not.toMatch(/Synthetic question|SECRET-ANSWER|SY-Q/);
    const guesserKey = Object.keys(P).find((k) => P[k] === g.game.game.guesser)!;
    const gv = await until(S[guesserKey]!, (v) => v.game?.game?.options?.length === 2);
    const fishKey = Object.keys(P).find((k) => k !== guesserKey)!;
    expect(allText(S[fishKey]!)).not.toMatch(/Synthetic question/);
    expect(await refusal(S[guesserKey]!, 'gameAction', { action: { type: 'pick', drawId: gv.game.game.options[0].drawId } })).toBeNull();
    const fish = await until(S[fishKey]!, (v) => typeof v.game?.game?.realAnswer === 'string');
    expect(fish.game.game.realAnswer).toMatch(/^SECRET-ANSWER-/);
    expect(allText(S[guesserKey]!)).not.toMatch(/SECRET-ANSWER/);
    expect(JSON.stringify(views.get(host))).not.toMatch(/SECRET-ANSWER/);
    // skip → the other question is offered (fewer choices); the Guesser picks it → both used
    host.emit('skipRound', {});
    const second = await until(S[guesserKey]!, (v) => v.game?.game?.stage === 'choose' && v.game?.game?.options?.length === 1);
    expect(await refusal(S[guesserKey]!, 'gameAction', { action: { type: 'pick', drawId: second.game.game.options[0].drawId } })).toBeNull();
    await until(host, (v) => v.game?.game?.stage === 'answer');
    host.emit('skipRound', {}); // no eligible question left → the laptop decides
    const stuck = await until(host, (v) => v.overlay.kind === 'paused' && v.overlay.reason === 'contentExhausted');
    expect(stuck).toBeTruthy();
    expect((await until(S[fishKey]!, (v) => v.overlay.reason === 'contentExhausted')).game.engine.canResume).toBe(false);
    expect(await refusal(S[fishKey]!, 'resume', {})).toBe('contentExhausted');
    // ⚙️ game management (owner 2026-12-14): only the DATABASE admin player (a) — never a client flag
    const regularKey = ['b', 'c', 'd'].find((k) => k !== guesserKey)!;
    const rv = await until(S[regularKey]!, (v) => v.screen === 'game');
    expect(rv.game.engine.manage).toBeUndefined();
    const phaseNow = rv.game.engine.phaseId as string;
    for (const [event, body] of [
      ['manageSkip', { phaseId: phaseNow }],
      ['manageEnd', { mode: 'cancel', phaseId: phaseNow }],
      ['manageTimer', { key: 'thinkSeconds', value: 30 }],
      ['manageAddTime', { requestId: 'r'.repeat(16), phaseId: phaseNow }],
    ] as const) expect(await refusal(S[regularKey]!, event, body)).toBe('notAllowed');
    expect(await refusal(S[regularKey]!, 'manageTimer', { key: 'thinkSeconds', value: 30, isAdmin: true })).toBe('invalidPayload');
    expect(await refusal(spy, 'manageEnd', { mode: 'cancel', phaseId: phaseNow })).toBe('notAllowed');
    const av = await until(S.a!, (v) => v.screen === 'game' && v.game?.engine?.manage !== undefined);
    // this synthetic game declares no live-editable timer: none offered, a change is refused
    expect(av.game.engine.manage.timers).toEqual([]);
    expect(await refusal(S.a!, 'manageTimer', { key: 'answerSeconds', value: 30 })).toBe('invalidPayload');
    expect(await refusal(S.a!, 'manageEnd', { mode: 'cancel', phaseId: 'stale:phase' })).toBe('stalePhase');
    // the admin phone cancels the game: nobody wins
    expect(await refusal(S.a!, 'manageEnd', { mode: 'cancel', phaseId: av.game.engine.phaseId })).toBeNull();
    const cancelled = await until(host, (v) => v.screen === 'winner');
    expect(cancelled.game.engine.finished).toMatchObject({ cancelled: true, winners: [] });
    expect(await refusal(S[fishKey]!, 'backToMenu', {})).toBeNull();
    await until(host, (v) => v.screen === 'menu');
  });

  it('voluntary leave racing with its own commands: never shown as a stranger; free return on the same device', async () => {
    const identities: { status: string }[] = [];
    S.d!.on('identity', (i: { status: string }) => identities.push(i));
    S.d!.emit('leaveNight', {});
    for (let i = 0; i < 8; i++) S.d!.emit('showScoreboard', { tab: 'tonight' });
    await sleep(1200);
    expect(identities.map((i) => i.status)).toEqual(['returnOnly']);
    S.d!.emit('claimPlayer', { playerId: P.d });
    expect(await once<{ status: string }>(S.d!, 'identity')).toMatchObject({ status: 'active', playerId: P.d });
    await until(host, (v) => v.screen === 'menu' && v.players.some((p) => p.id === P.d));
  });

  it('server restart: the game comes back paused; phones reconnect to their own views; End night removes everyone', async () => {
    expect(await refusal(S.a!, 'pickGame', { game: 'cah' })).toBeNull();
    expect(await refusal(S.a!, 'changeSetting', { key: 'writeSeconds', value: 60 })).toBeNull();
    expect(await refusal(S.a!, 'start', {})).toBeNull();
    const before = await until(host, (v) => v.screen === 'game');
    // restart the server on the same database
    for (const s of open) s.close();
    await app!.close();
    app = await boot();
    await app.get(GameplayBridge).settled();
    const login = await fetch(`${base}/auth/host/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ passphrase: PASS }) });
    cookie = login.headers.get('set-cookie')!.split(';')[0]!; // laptop sessions don't survive a restart
    host = laptop();
    host.emit('hostHello', {});
    for (const k of ['a', 'b', 'c', 'd']) {
      S[k] = phone(T[k]!);
      expect(await once<{ status: string }>(S[k]!, 'identity')).toMatchObject({ status: 'active' });
    }
    const back = await until(host, (v) => v.screen === 'game' && v.overlay.kind === 'paused');
    expect(back.overlay.reason).toBe('crashRecovery');
    expect(back.game.engine.phaseId).toBe(before.game.engine.phaseId);
    expect(JSON.stringify(await until(S.c!, (v) => v.screen === 'game'))).toContain(`SECRET-${P.c}`);
    expect(await refusal(S.c!, 'resume', {})).toBeNull();
    await until(host, (v) => v.overlay.kind === 'none');
    // End night: every phone removed; old tokens no longer give access
    const removed = once(S.c!, 'removed');
    host.emit('endNight', {});
    expect(await removed).toMatchObject({ reason: 'nightEnded' }); // + this player's own end-of-night summary (Milestone 3)
    const late = phone(T.c!);
    expect(await once<{ status: string }>(late, 'identity')).toEqual({ status: 'anonymous' });
    expect(await refusal(late, 'submit', { payload: 'x' })).toBe('notAllowed');
    expect(await conn.db!.collection('livestates').countDocuments()).toBe(0);
  });

  it('Back after Start night: the laptop cancels a fresh night (nothing saved); phones cannot', async () => {
    const view = () => once<{ night: { nightId: string; isTest: boolean } | null }>(host, 'hostView');
    host.emit('openNight', { isTest: false });
    const opened = await view();
    expect(opened.night).toMatchObject({ isTest: false });
    const p = phone(SessionService.newToken());
    await once(p, 'identity');
    expect(await refusal(p, 'cancelNight', {})).toBe('notAllowed'); // laptop-only event
    host.emit('cancelNight', {});
    expect((await view()).night).toBeNull();
    expect(await conn.db!.collection('nights').countDocuments({ _id: new (await import('mongoose')).Types.ObjectId(opened.night!.nightId) })).toBe(0);
    expect(await refusal(host, 'cancelNight', {})).toBe('notAllowed'); // nothing open any more
  });
});
