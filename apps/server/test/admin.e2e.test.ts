import type { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Types, type Connection } from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { hashPassphrase } from '../src/modules/auth/passphrase';
import { SYNTHETIC_GAMES } from './fixtures/synthetic';
import { buildWorkbook, syntheticCahSheets } from './fixtures/workbook-builder';
import { cutout, garbage, solid } from './fixtures/images';
import { APP_WARMUP_TIMEOUT_MS } from './helpers/app';
import { allocateTestDbName, dropTestDatabase, TEST_SERVER_URI } from './helpers/mongo';

/**
 * /admin API (2026-12-09) on an ISOLATED synthetic test database: authorization on every endpoint,
 * players (duplicates, single admin, avatars, stale edits, guarded deletion + "Deleted player"),
 * packs/cards (validation, translation checks, moves, reference-safe deletion), Excel + translation
 * imports (preview → backup → apply, stale protection), Meme photos, stickers, Seen/Asked resets
 * (protected admin Seen), the full gameplay reset and the Nights CSV. Synthetic data only.
 */
const mongoUp = inject('mongoAvailable');
const ORIGIN = 'http://localhost:3000';
const PASS = 'synthetic-test-passphrase-admin';

describe.skipIf(!mongoUp)('/admin API (e2e)', () => {
  let app: INestApplication;
  let base: string;
  let conn: Connection;
  const db = allocateTestDbName();
  const backupRoot = mkdtempSync(join(tmpdir(), 'bb-admin-test-'));
  const P: Record<string, string> = {};
  let cookie = '';
  let csrf = '';

  const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: { origin: ORIGIN, cookie, ...(method === 'GET' ? {} : { 'x-csrf-token': csrf }), ...(body instanceof Uint8Array ? { 'content-type': 'application/octet-stream' } : body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body instanceof Uint8Array ? body : body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async <T = any>(method: string, path: string, body?: unknown, status = 200): Promise<T> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const res = await req(method, path, body);
    const out = (await res.json().catch(() => null)) as T;
    expect(res.status, `${method} ${path} → ${JSON.stringify(out)}`).toBe(status);
    return out;
  };
  const backup = async (purpose = 'test') => (await json<{ id: string }>('POST', '/admin/backups', { purpose })).id;

  beforeAll(async () => {
    process.env.MONGODB_URI = TEST_SERVER_URI;
    process.env.MONGODB_TEST_DB = db;
    process.env.NODE_ENV = 'test';
    process.env.WEB_ORIGINS = ORIGIN;
    process.env.NIGHT_MODE = 'laptop';
    process.env.ADMIN_BACKUP_ROOT = backupRoot;
    process.env.HOST_PASSPHRASE_HASH = await hashPassphrase(PASS);
    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    conn = app.get<Connection>(getConnectionToken());
    for (const k of ['a', 'b', 'admin']) {
      const doc = await conn.db!.collection('players').insertOne({ names: { en: `Synthetic ${k}`, ar: null, hy: null }, color: '#101010', pronoun: 'she', active: true, isAdmin: k === 'admin', createdAt: new Date(), updatedAt: new Date() });
      P[k] = String(doc.insertedId);
    }
    for (const g of SYNTHETIC_GAMES) await conn.db!.collection('games').insertOne({ ...g, sticker: null, createdAt: new Date(), updatedAt: new Date() });
    const login = await fetch(`${base}/auth/host/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ passphrase: PASS }) });
    cookie = /bb_host=[^;]+/.exec(login.headers.get('set-cookie')!)![0];
    csrf = ((await login.json()) as { csrfToken: string }).csrfToken;
  }, APP_WARMUP_TIMEOUT_MS);

  afterAll(async () => {
    await app?.close();
    await dropTestDatabase(db);
    rmSync(backupRoot, { recursive: true, force: true });
    delete process.env.HOST_PASSPHRASE_HASH;
    delete process.env.ADMIN_BACKUP_ROOT;
  });

  it('every admin endpoint needs the laptop host session; writes need Origin + CSRF', async () => {
    const paths = ['/admin/overview', '/admin/players', '/admin/content/summary', '/admin/content/cards?game=cah', '/admin/games', '/admin/nights', '/admin/nights/export.csv', '/admin/history', '/admin/import/translations/audit', '/admin/history/full-reset/preview', '/admin/players/name-backups'];
    for (const p of paths) {
      expect((await fetch(`${base}${p}`)).status, p).toBe(401);
      expect((await fetch(`${base}${p}`, { headers: { authorization: 'Bearer phone-device-token', cookie: 'bb_device=x' } })).status, p).toBe(401);
    }
    expect((await req('POST', '/admin/players', { names: { en: 'X' }, pronoun: 'he', color: '#123456' }, { 'x-csrf-token': 'wrong' })).status).toBe(403);
    expect((await req('POST', '/admin/players', { names: { en: 'X' }, pronoun: 'he', color: '#123456' }, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await fetch(`${base}/admin/backups`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: '{"purpose":"x"}' })).status).toBe(401);
    const o = await json('GET', '/admin/overview');
    expect(o).toMatchObject({ database: { kind: 'test', name: db }, translation: { provider: null, automatic: false }, cloud: { configured: false } });
  });

  it('players: duplicates allowed, one admin player, stale edits refused, avatars via the Photo service', async () => {
    const one = await json('POST', '/admin/players', { names: { en: 'Synthetic a', ar: 'اصطناعي', hy: '' }, pronoun: 'he', color: '#3a6cd9' }, 201);
    expect(one).toMatchObject({ names: { en: 'Synthetic a', ar: 'اصطناعي', hy: null }, color: '#3A6CD9', active: true, isAdmin: false });
    P.dup = one.id;
    expect((await json('POST', '/admin/players', { names: { en: 'Two admins' }, pronoun: 'he', color: '#111111', isAdmin: true }, 409)).code).toBe('adminPlayerExists');
    expect((await json('POST', '/admin/players', { names: { en: '' }, pronoun: 'he', color: '#111111' }, 400)).message).toBe('Invalid request');
    const edited = await json('PATCH', `/admin/players/${one.id}`, { names: { en: 'Synthetic dup', ar: null }, active: false, expectedUpdatedAt: one.updatedAt });
    expect(edited).toMatchObject({ names: { en: 'Synthetic dup', ar: null }, active: false });
    expect((await json('PATCH', `/admin/players/${one.id}`, { color: '#000000', expectedUpdatedAt: one.updatedAt }, 409)).code).toBe('staleEdit');
    const withPhoto = await json('POST', `/admin/players/${one.id}/avatar`, new Uint8Array(await solid(900, 600, 'png')));
    expect(withPhoto.photoUrl).toMatch(/^\/photos\/[0-9a-f]{24}\?e=\d+&s=/);
    expect(edited.updatedAt).toBeTruthy();
    expect((await json('POST', `/admin/players/${one.id}/avatar`, new Uint8Array(garbage()), 400)).code).toBe('unsupportedFormat');
    const photo = await conn.db!.collection('photos').findOne({ kind: 'avatar' });
    expect(photo).toMatchObject({ width: 512, height: 512, mime: 'image/webp' });
  });

  it('player deletion: blocked by open night / admin / restrictions; needs a current backup + typed name; history keeps "Deleted player"', async () => {
    const gameId = (await conn.db!.collection('games').findOne({ key: 'cah' }))!._id;
    const nightId = (await conn.db!.collection('nights').insertOne({ date: new Date('2026-12-01'), isTest: false, status: 'ended', players: [new Types.ObjectId(P.a), new Types.ObjectId(P.b)], departed: [], kicked: [], rotationIndex: 0, gamesPlayed: [{ game: gameId, gameKey: 'cah', winners: [new Types.ObjectId(P.a)], teamName: null, cancelled: false, endedAt: new Date(), resultId: 'r1' }], endedAt: new Date(), createdAt: new Date(), updatedAt: new Date() })).insertedId;
    await conn.db!.collection('nights').insertOne({ date: new Date(), isTest: true, status: 'open', players: [new Types.ObjectId(P.a)], departed: [], kicked: [], rotationIndex: 0, gamesPlayed: [], createdAt: new Date(), updatedAt: new Date() });
    expect((await json('GET', `/admin/players/${P.a}/delete-preview`)).blockers.map((b: { code: string }) => b.code)).toEqual(['unfinishedNight']);
    expect((await json('GET', `/admin/players/${P.admin}/delete-preview`)).blockers.map((b: { code: string }) => b.code)).toContain('adminPlayer');
    await conn.db!.collection('nights').deleteOne({ status: 'open' });
    await conn.db!.collection('restrictions').insertOne({ key: 'synthetic-pair', kind: 'pair', players: [new Types.ObjectId(P.b), new Types.ObjectId(P.a)] });
    expect((await json('GET', `/admin/players/${P.b}/delete-preview`)).blockers.map((b: { code: string }) => b.code)).toEqual(['restrictions']);
    await conn.db!.collection('restrictions').deleteMany({});
    const pv = await json('GET', `/admin/players/${P.a}/delete-preview`);
    expect(pv).toMatchObject({ ok: true, counts: { nightsKept: 1, winsKept: 1 } });
    const confirm = { fingerprint: pv.fingerprint, confirmDatabase: db, confirmName: 'Synthetic a' };
    expect((await json('POST', `/admin/players/${P.a}/delete`, confirm, 409)).code).toBe('backupRequired');
    const id = await backup('delete-player');
    expect((await json('POST', `/admin/players/${P.a}/delete`, { ...confirm, backupId: id, confirmName: 'wrong' }, 409)).code).toBe('confirmName');
    expect((await json('POST', `/admin/players/${P.a}/delete`, { ...confirm, backupId: id, confirmDatabase: 'board_batikh' }, 409)).code).toBe('wrongDatabase');
    const done = await json('POST', `/admin/players/${P.a}/delete`, { ...confirm, backupId: id });
    expect(done).toMatchObject({ deleted: true, kept: { nights: 1, wins: 1 } });
    const nights = await json('GET', '/admin/nights');
    expect(nights[0]).toMatchObject({ id: String(nightId), games: [{ gameName: 'Cards Against Humanity', winners: [{ name: 'Deleted player', deleted: true, photoUrl: null }] }], champions: [{ name: 'Deleted player' }] });
    const csv = await (await req('GET', '/admin/nights/export.csv')).text();
    expect(csv.split('\r\n')[0]).toContain('Date,Game #,Game,Result,Winners');
    expect(csv).toContain('2026-12-01,1,Cards Against Humanity,Won,Deleted player');
    expect(await conn.db!.collection('nights').countDocuments()).toBe(1); // results unchanged
  });

  it('packs + cards: validation, Arabic placeholder checks, moves keep identity, reference-safe deletion', async () => {
    const en = await json('POST', '/admin/content/packs', { game: 'cah', language: 'en', style: 'Synthetic', name: 'CAH - English - Synthetic', credit: 'Synthetic credit', license: 'CC BY-NC-SA 2.0', enabled: true }, 201);
    const en2 = await json('POST', '/admin/content/packs', { game: 'cah', language: 'en', style: 'Other', name: 'CAH - English - Other', enabled: true }, 201);
    const ar = await json('POST', '/admin/content/packs', { game: 'cah', language: 'ar', style: 'All tones', name: 'CAH - Arabic - All tones', enabled: true }, 201);
    expect((await json('POST', '/admin/content/packs', { game: 'hues', language: 'en', style: 'x', name: 'Hues - x - y' }, 409)).code).toBe('huesHasNoPacks');
    expect((await json('POST', '/admin/content/packs', { game: 'cah', language: 'en', style: 'x', name: 'CAH - English - Synthetic' }, 409)).code).toBe('duplicatePack');
    const card = await json('POST', '/admin/content/cards', { game: 'cah', cardType: 'black', pack: en.id, cardId: 'sy-b001', text: "{player}'s synthetic ___ and ___.", tone: 'general' }, 201);
    expect(card).toMatchObject({ cardId: 'SY-B001', pick: 2, hasPlayer: true, translation: { status: 'pending', state: 'none' } });
    expect((await json('POST', '/admin/content/cards', { game: 'cah', cardType: 'black', pack: en.id, cardId: 'SY-B001', text: 'dup ___', tone: 'general' }, 409)).code).toBe('duplicateCardId');
    expect((await json('POST', '/admin/content/cards', { game: 'cah', cardType: 'black', pack: en.id, cardId: 'SY-B002', text: 'no tone ___' }, 400)).code).toBe('invalidCard');
    expect((await json('GET', `/admin/content/cards/next-id?game=cah&pack=${en.id}&type=black`)).cardId).toBe('SY-B002');
    // Arabic must keep the same players and blanks
    const bad = await json('PATCH', `/admin/content/cards/${card.id}`, { arabic: { text: 'اصطناعي ___ ___' }, expectedUpdatedAt: card.updatedAt }, 400);
    expect(bad.code).toBe('invalidTranslation');
    const bad2 = await json('PATCH', `/admin/content/cards/${card.id}`, { arabic: { text: '{player} اصطناعي ___' }, expectedUpdatedAt: card.updatedAt }, 400);
    expect(bad2.message).toMatch(/blank/);
    const good = await json('PATCH', `/admin/content/cards/${card.id}`, { arabic: { text: '{player:هو|هي} {player} ___ و ___' }, expectedUpdatedAt: card.updatedAt });
    expect(good.card.translation).toMatchObject({ status: 'edited', state: 'complete' });
    // English change → warning to check the Arabic; move to another English pack keeps the id
    const moved = await json('PATCH', `/admin/content/cards/${card.id}`, { pack: en2.id, text: "{player}'s changed ___ and ___.", expectedUpdatedAt: good.card.updatedAt });
    expect(moved.card).toMatchObject({ id: card.id, cardId: 'SY-B001', pack: { name: 'CAH - English - Other' } });
    expect(moved.warnings.join(' ')).toMatch(/check the Arabic/);
    expect((await json('PATCH', `/admin/content/cards/${card.id}`, { pack: ar.id, expectedUpdatedAt: moved.card.updatedAt }, 409)).code).toBe('packMismatch');
    // filters + paging
    const list = await json('GET', `/admin/content/cards?game=cah&filter=translationComplete&pageSize=5`);
    expect(list).toMatchObject({ total: 1, rows: [{ cardId: 'SY-B001' }] });
    // deletion: blocked while referenced, allowed when not
    await conn.db!.collection('cardshowns').insertOne({ card: new Types.ObjectId(card.id), game: 'cah', playthrough: new Types.ObjectId(), shownAt: new Date() });
    expect((await json('POST', `/admin/content/cards/${card.id}/delete`, { expectedUpdatedAt: moved.card.updatedAt }, 409)).code).toBe('cardReferenced');
    expect((await json('DELETE', `/admin/content/packs/${en2.id}`, undefined, 409)).code).toBe('packNotEmpty');
    const plain = await json('POST', '/admin/content/cards', { game: 'cah', cardType: 'white', pack: en.id, cardId: 'SY-W001', text: 'A synthetic answer', tone: 'family' }, 201);
    expect(await json('POST', `/admin/content/cards/${plain.id}/delete`, { expectedUpdatedAt: plain.updatedAt })).toMatchObject({ deleted: true });
    await conn.db!.collection('cardshowns').deleteMany({});
  });

  it('Excel import: template, read-only preview, backup + confirmation, idempotent; stale preview refused', async () => {
    const tpl = new Uint8Array(await (await req('GET', '/admin/import/template/cah')).arrayBuffer());
    const empty = await json('POST', '/admin/import/content/cah/preview', tpl);
    expect(empty).toMatchObject({ ready: true, totals: { new: 0, errors: 0 } });
    const wb = await buildWorkbook(syntheticCahSheets());
    const pv = await json('POST', '/admin/import/content/cah/preview', wb);
    expect(pv.ready).toBe(true);
    expect(pv.totals.new).toBeGreaterThan(0);
    expect(await conn.db!.collection('cards').countDocuments({ cardId: 'SY-W002' })).toBe(0); // preview wrote nothing
    expect((await json('POST', '/admin/import/content/apply', { token: pv.token, confirmDatabase: db, allowUpdates: false }, 409)).code).toBe('backupRequired');
    const id = await backup('import');
    const applied = await json('POST', '/admin/import/content/apply', { token: pv.token, confirmDatabase: db, allowUpdates: false, backupId: id });
    expect(applied.cards.created).toBeGreaterThan(0);
    const again = await json('POST', '/admin/import/content/cah/preview', wb);
    expect(again.totals.new).toBe(0);
    // stale: preview, then the database changes, then apply
    const pv2 = await json('POST', '/admin/import/content/cah/preview', await buildWorkbook({ ...syntheticCahSheets(), 'White cards': [['Card ID', 'Pack', 'Text', 'Tone'], ['SY-W009', 'CAH - English - Synthetic', 'Another answer', 'General']] }));
    await conn.db!.collection('cards').insertOne({ cardId: 'SY-W009', game: 'cah', cardType: 'white', pack: (await conn.db!.collection('packs').findOne({ name: 'CAH - English - Synthetic' }))!._id, text: 'Raced', tone: 'general', enabled: true });
    expect((await json('POST', '/admin/import/content/apply', { token: pv2.token, confirmDatabase: db, allowUpdates: false, backupId: await backup('import2') }, 409)).code).toBe('stalePreview');
    // invalid workbook / duplicate IDs are reported, not imported
    const dup = await json('POST', '/admin/import/content/cah/preview', await buildWorkbook({ Packs: [['Pack', 'Language', 'Style'], ['CAH - English - Synthetic', 'English', 'Synthetic']], 'White cards': [['Card ID', 'Pack', 'Text', 'Tone'], ['SY-W100', 'CAH - English - Synthetic', 'One', 'General'], ['SY-W100', 'CAH - English - Synthetic', 'Two', 'General']] }));
    expect(dup.ready).toBe(false);
    expect(dup.problemCount).toBeGreaterThan(0);
    expect((await json('POST', '/admin/import/content/cah/preview', new Uint8Array(garbage()), 400)).code).toBe('unreadableWorkbook');
  });

  it('Arabic translations: audit, missing-only workbook, translation-only import with validation + stale detection', async () => {
    const audit = await json('GET', '/admin/import/translations/audit');
    const cah = audit.games.find((g: { game: string }) => g.game === 'cah');
    expect(cah.englishCards).toBeGreaterThan(0);
    expect(cah.fieldsNeedingWork).toBeGreaterThan(0);
    const res = await req('GET', '/admin/import/translations/workbook/cah');
    expect(res.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await res.arrayBuffer()) as never);
    const sheet = wb.getWorksheet('Translations')!;
    const headers = (sheet.getRow(1).values as unknown[]).map((v) => String(v ?? ''));
    const colOf = (h: string) => headers.indexOf(h);
    const rows: ExcelJS.Row[] = [];
    sheet.eachRow((r, n) => n > 1 && rows.push(r));
    const byId = (id: string) => rows.find((r) => r.getCell(colOf('Card ID')).value === id)!;
    const w002 = byId('SY-W002');
    expect(w002).toBeTruthy();
    expect(byId('SY-B001')).toBeUndefined(); // already complete → not exported
    // invalid: drops the {player}
    w002.getCell(colOf('Arabic translation')).value = 'سر اصطناعي';
    const bad = await json('POST', '/admin/import/translations/preview', new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(bad.ready).toBe(false);
    expect(bad.rows.find((r: { cardId: string }) => r.cardId === 'SY-W002').issues.join()).toMatch(/players do not match/);
    w002.getCell(colOf('Arabic translation')).value = 'سر {player} الاصطناعي';
    const file = new Uint8Array(await wb.xlsx.writeBuffer());
    const pv = await json('POST', '/admin/import/translations/preview', file);
    expect(pv).toMatchObject({ ready: true, game: 'cah' });
    expect(pv.totals.newFields).toBe(1);
    const before = await conn.db!.collection('cards').findOne({ cardId: 'SY-W002' });
    const applied = await json('POST', '/admin/import/translations/apply', { token: pv.token, confirmDatabase: db, allowUpdates: false, backupId: await backup('translations') });
    expect(applied).toMatchObject({ written: 1, skippedUpdates: 0 });
    const after = await conn.db!.collection('cards').findOne({ cardId: 'SY-W002' });
    expect(after).toMatchObject({ text: before!.text, pack: before!.pack, tone: before!.tone, cardId: 'SY-W002', translationAr: { text: 'سر {player} الاصطناعي', status: 'edited' } });
    expect(String(after!._id)).toBe(String(before!._id));
    // stale: English changed after export
    await conn.db!.collection('cards').updateOne({ cardId: 'SY-W001' }, { $set: { text: 'Changed after export' } });
    const stale = await json('POST', '/admin/import/translations/preview', file);
    expect(stale.totals.staleRows).toBeGreaterThan(0);
    expect(stale.ready).toBe(false);
  });

  it('Meme photos: General/Personal packs, IDs WM-PG-###, empty Personal pack cannot be turned on', async () => {
    const general = await json('POST', '/admin/content/packs', { game: 'meme', kind: 'photos', style: 'General', name: 'What Do You Meme - Photos - General', enabled: false }, 201);
    const personal = await json('POST', '/admin/content/packs', { game: 'meme', kind: 'photos', style: 'Personal', name: 'What Do You Meme - Photos - Personal', enabled: false }, 201);
    expect((await json('PATCH', `/admin/content/packs/${personal.id}`, { enabled: true, expectedUpdatedAt: personal.updatedAt }, 409)).code).toBe('emptyPhotoPack');
    const added = await json('POST', '/admin/content/meme-photos/general', new Uint8Array(await solid(2400, 1800, 'jpeg')), 201);
    expect(added.cardId).toBe('WM-PG-001');
    const list = await json('GET', '/admin/content/meme-photos/general');
    expect(list.photos[0]).toMatchObject({ cardId: 'WM-PG-001', enabled: true, width: 1600, height: 1200 });
    expect(list.pack.enabled).toBe(false); // never switched on silently
    expect(general.kind).toBe('photos');
    expect((await json('POST', '/admin/content/meme-photos/general', new Uint8Array(garbage()), 400)).code).toBeTruthy();
  });

  it('games & stickers: transparent sticker, champion sticker, repetition setting', async () => {
    const g = await json('POST', '/admin/games/cah/sticker', new Uint8Array(await cutout(400, 300)));
    expect(g.games.find((x: { key: string }) => x.key === 'cah').stickerUrl).toMatch(/^\/photos\//);
    expect((await json('POST', '/admin/games/cah/sticker', new Uint8Array(await solid(300, 300, 'jpeg')), 400)).code).toBe('noTransparency');
    const c = await json('POST', '/admin/games/champion/sticker', new Uint8Array(await cutout(300, 300)));
    expect(c.champion.stickerUrl).toMatch(/^\/photos\//);
    const r = await json('PATCH', '/admin/games/repetition', { avoidPlaythroughs: 5, expectedUpdatedAt: c.repetition.updatedAt });
    expect(r.repetition.avoidPlaythroughs).toBe(5);
    expect((await json('PATCH', '/admin/games/repetition', { avoidPlaythroughs: 21, expectedUpdatedAt: r.repetition.updatedAt }, 400)).message).toBe('Invalid request');
  });

  it("Seen & Asked: per-player resets with safeguards; the admin player's Seen is protected; full gameplay reset keeps content + admin Seen", async () => {
    const fishyPack = (await conn.db!.collection('packs').insertOne({ game: 'fishy', kind: 'cards', language: 'en', style: 'General', name: 'Sounds Fishy - English - General', enabled: true })).insertedId;
    const q = [];
    for (let i = 1; i <= 3; i++) q.push((await conn.db!.collection('cards').insertOne({ cardId: `SF-EG-00${i}`, pack: fishyPack, game: 'fishy', cardType: 'question', text: `Synthetic question ${i}?`, answer: `Synthetic answer ${i}`, enabled: true })).insertedId);
    for (const c of q) {
      await conn.db!.collection('seens').insertOne({ player: new Types.ObjectId(P.admin), card: c, seenAt: new Date() });
      await conn.db!.collection('seens').insertOne({ player: new Types.ObjectId(P.b), card: c, seenAt: new Date() });
    }
    // Quiplash owner-only Seen (admin player, test nights) is counted apart from Sounds Fishy
    const qlPack = (await conn.db!.collection('packs').insertOne({ game: 'quiplash', kind: 'cards', language: 'en', style: 'General', name: 'Quiplash - English - General', enabled: true })).insertedId;
    const ql = (await conn.db!.collection('cards').insertOne({ cardId: 'QL-EG-001', pack: qlPack, game: 'quiplash', cardType: 'prompt', text: 'Synthetic prompt', safetyQuips: ['SAFE-A', 'SAFE-B'], enabled: true })).insertedId;
    await conn.db!.collection('seens').insertOne({ player: new Types.ObjectId(P.admin), card: ql, seenAt: new Date() });
    const ov = await json('GET', '/admin/history');
    expect(ov).toMatchObject({ protectedPlayer: P.admin, totals: { fishyQuestions: 3, quiplashPrompts: 1 } });
    const adminRow = ov.players.find((p: { id: string }) => p.id === P.admin);
    expect(adminRow).toMatchObject({ seen: 3, seenQuiplash: 1 });
    expect((await json('GET', `/admin/history/player/${P.admin}/seen/preview`)).blockers.map((b: { code: string }) => b.code)).toEqual(['protectedSeen']);
    // the Players list counts Sounds Fishy Seen only (same number as Seen & asked); owner-only categories apart (ADM-01/05)
    const listed = (await json('GET', '/admin/players')).find((p: { id: string }) => p.id === P.admin);
    expect(listed).toMatchObject({ seen: 3, seenQuiplash: 1, seenWavelength: 0 });
    // a former admin player's owner-only Quiplash Seen is NOT part of their per-player Sounds Fishy Seen reset
    const bQl = await conn.db!.collection('seens').insertOne({ player: new Types.ObjectId(P.b), card: ql, seenAt: new Date() });
    const pv = await json('GET', `/admin/history/player/${P.b}/seen/preview`);
    expect(pv).toMatchObject({ ok: true, remove: 3 });
    expect((await json('GET', '/admin/players')).find((p: { id: string }) => p.id === P.b)).toMatchObject({ seen: 3, seenQuiplash: 1 });
    const r = await json('POST', `/admin/history/player/${P.b}/seen/reset`, { fingerprint: pv.fingerprint, confirmDatabase: db, backupId: await backup('reset-seen') });
    expect(r).toEqual({ removed: 3, remaining: 0 });
    // counters are authoritative right after the reset (no save / reload needed)
    expect((await json('GET', '/admin/players')).find((p: { id: string }) => p.id === P.b)).toMatchObject({ seen: 0, seenQuiplash: 1 });
    expect((await json('GET', '/admin/history')).players.find((p: { id: string }) => p.id === P.b)).toMatchObject({ seen: 0, seenQuiplash: 1 });
    expect(await conn.db!.collection('seens').countDocuments({ _id: bQl.insertedId })).toBe(1);
    // owner D5 2026-12-14: each game's Seen resets on its own; the admin player's stays protected in every game
    expect((await json('GET', `/admin/history/player/${P.admin}/seen-quiplash/preview`)).blockers.map((b: { code: string }) => b.code)).toEqual(['protectedSeen']);
    expect((await json('GET', `/admin/history/player/${P.admin}/seen-wavelength/preview`)).blockers.map((b: { code: string }) => b.code)).toEqual(['protectedSeen']);
    const qpv = await json('GET', `/admin/history/player/${P.b}/seen-quiplash/preview`);
    expect(qpv).toMatchObject({ ok: true, remove: 1, kind: 'seen-quiplash' });
    expect(await json('POST', `/admin/history/player/${P.b}/seen-quiplash/reset`, { fingerprint: qpv.fingerprint, confirmDatabase: db, backupId: await backup('reset-seen-ql') })).toEqual({ removed: 1, remaining: 0 });
    expect(await conn.db!.collection('seens').countDocuments({ _id: bQl.insertedId })).toBe(0);
    expect(await conn.db!.collection('seens').countDocuments({ player: new Types.ObjectId(P.admin), card: ql })).toBe(1);
    expect((await json('GET', '/admin/players')).find((p: { id: string }) => p.id === P.b)).toMatchObject({ seen: 0, seenQuiplash: 0 });
    expect((await json('GET', `/admin/history/player/${P.b}/seen-wavelength/preview`)).remove).toBe(0);
    await json('GET', `/admin/history/player/${P.b}/seen-everything/preview`, undefined, 400);
    // EAY Asked: preview = the records that WILL be removed (never 0 when there are some), result = removed, counters update at once
    const eayPack = (await conn.db!.collection('packs').insertOne({ game: 'eay', kind: 'cards', language: 'en', style: 'General', name: 'Enough About You - English - General', enabled: true })).insertedId;
    for (let i = 1; i <= 2; i++) {
      const c = (await conn.db!.collection('cards').insertOne({ cardId: `EA-EG-00${i}`, pack: eayPack, game: 'eay', cardType: 'question', text: `Synthetic EAY ${i}?`, tone: 'general', enabled: true })).insertedId;
      await conn.db!.collection('askeds').insertOne({ subject: new Types.ObjectId(P.b), card: c, askedAt: new Date() });
    }
    expect((await json('GET', '/admin/players')).find((p: { id: string }) => p.id === P.b)).toMatchObject({ asked: 2 });
    const ap = await json('GET', `/admin/history/player/${P.b}/asked/preview`);
    expect(ap).toMatchObject({ ok: true, kind: 'asked', remove: 2 });
    expect(await json('POST', `/admin/history/player/${P.b}/asked/reset`, { fingerprint: ap.fingerprint, confirmDatabase: db, backupId: await backup('reset-asked') })).toEqual({ removed: 2, remaining: 0 });
    expect((await json('GET', '/admin/players')).find((p: { id: string }) => p.id === P.b)).toMatchObject({ asked: 0 });
    expect((await json('GET', '/admin/history')).players.find((p: { id: string }) => p.id === P.b)).toMatchObject({ asked: 0 });
    expect(await json('GET', `/admin/history/player/${P.b}/asked/preview`)).toMatchObject({ remove: 0 });
    // the admin player's Asked can be reset (only their Sounds Fishy Seen is protected)
    expect((await json('GET', `/admin/history/player/${P.admin}/asked/preview`)).ok).toBe(true);
    // stale preview
    const pv2 = await json('GET', `/admin/history/player/${P.b}/seen/preview`);
    await conn.db!.collection('seens').insertOne({ player: new Types.ObjectId(P.b), card: q[0], seenAt: new Date() });
    expect((await json('POST', `/admin/history/player/${P.b}/seen/reset`, { fingerprint: pv2.fingerprint, confirmDatabase: db, backupId: await backup('x') }, 409)).code).toBe('stalePreview');
    // reset others keeps the admin player's Seen
    const so = await json('GET', '/admin/history/seen-others/preview');
    expect(so).toMatchObject({ keep: 4, remove: 1, protectedPlayer: P.admin });
    expect((await json('POST', '/admin/history/seen-others/reset', { fingerprint: so.fingerprint, expectedProtectedPlayer: P.admin, confirmDatabase: db, backupId: await backup('others') })).removed).toBe(1);
    // full reset: blocked by an open night
    await conn.db!.collection('nights').insertOne({ date: new Date(), isTest: true, status: 'open', players: [], departed: [], kicked: [], rotationIndex: 0, gamesPlayed: [] });
    expect((await json('GET', '/admin/history/full-reset/preview')).blockers[0].code).toBe('unfinishedNight');
    await conn.db!.collection('nights').deleteOne({ status: 'open' });
    await conn.db!.collection('askeds').insertOne({ subject: new Types.ObjectId(P.b), card: new Types.ObjectId(), askedAt: new Date() });
    const fr = await json('GET', '/admin/history/full-reset/preview');
    expect(fr).toMatchObject({ ok: true, clears: { nights: 1, askeds: 1 }, keeps: { adminSeen: 4 } });
    const counts = { cards: await conn.db!.collection('cards').countDocuments(), players: await conn.db!.collection('players').countDocuments(), packs: await conn.db!.collection('packs').countDocuments(), photos: await conn.db!.collection('photos').countDocuments() };
    expect((await json('POST', '/admin/history/full-reset/apply', { fingerprint: fr.fingerprint, confirmDatabase: db, confirmPhrase: 'reset', backupId: await backup('full') }, 409)).code).toBe('confirmPhrase');
    const done = await json('POST', '/admin/history/full-reset/apply', { fingerprint: fr.fingerprint, confirmDatabase: db, confirmPhrase: 'RESET GAMEPLAY', backupId: await backup('full2') });
    expect(done).toMatchObject({ keptAdminSeen: 4, removed: { nights: 1, askeds: 1 } });
    expect(await conn.db!.collection('seens').countDocuments({ player: new Types.ObjectId(P.admin) })).toBe(4); // 3 Fishy + 1 Quiplash owner prompt
    expect(await conn.db!.collection('nights').countDocuments()).toBe(0);
    expect({ cards: await conn.db!.collection('cards').countDocuments(), players: await conn.db!.collection('players').countDocuments(), packs: await conn.db!.collection('packs').countDocuments(), photos: await conn.db!.collection('photos').countDocuments() }).toEqual(counts);
  });

  it('name comparison against a verified backup restores ONLY selected fields', async () => {
    const id = await backup('names');
    const now = await json('GET', '/admin/players');
    const b = now.find((p: { id: string }) => p.id === P.b);
    await json('PATCH', `/admin/players/${P.b}`, { names: { en: 'Renamed b', ar: 'تغيير' }, expectedUpdatedAt: b.updatedAt });
    const backups = await json('GET', '/admin/players/name-backups');
    expect(backups.map((x: { id: string }) => x.id)).toContain(id);
    const cmp = await json('GET', `/admin/players/names-compare?backup=${id}`);
    expect(cmp.diffs.map((d: { field: string }) => d.field).sort()).toEqual(['ar', 'en']);
    expect(await json('POST', '/admin/players/names-restore', { backup: id, fingerprint: cmp.fingerprint, fields: [{ playerId: P.b, field: 'en' }] })).toEqual({ restored: 1 });
    const after = (await json('GET', '/admin/players')).find((p: { id: string }) => p.id === P.b);
    expect(after.names).toEqual({ en: 'Synthetic b', ar: 'تغيير', hy: null });
    expect((await json('POST', '/admin/players/names-restore', { backup: id, fingerprint: cmp.fingerprint, fields: [{ playerId: P.b, field: 'ar' }] }, 409)).code).toBe('stalePreview');
    expect((await json('GET', '/admin/players/names-compare?backup=..%2F..%2Fetc', undefined, 409)).code).toBe('unknownBackup');
  });
});
