import mongoose, { type Connection, type Model } from 'mongoose';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import {
  applyMemePhotoImport,
  approvalsFromWorkbook,
  MEME_PHOTO_PACKS,
  parseCsv,
  parseMemePhotoManifest,
  planMemePhotoImport,
  type MemePhotoManifestRow,
  type PhotoApprovals,
} from '../src/modules/content/import/meme-photo-import';
import { readWorkbook } from '../src/modules/content/import/workbook-reader';
import { garbage, noise, solid } from './fixtures/images';
import { buildWorkbook } from './fixtures/workbook-builder';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/** SYNTHETIC images + manifests on isolated board_batikh_test_* databases. */
const BOM = String.fromCharCode(0xfeff);
const mongoUp = inject('mongoAvailable');

const files = new Map<string, Buffer>();
const loadFile = async (f: string) => {
  const b = files.get(f);
  if (!b) throw new Error('not found');
  return b;
};
const imageInfo = async (d: Buffer) => {
  const m = await sharp(d).metadata();
  return { width: m.width ?? 0, height: m.height ?? 0, format: m.format ?? '?' };
};
const approvals: PhotoApprovals = { approved: new Set(['WM-PG-901', 'WM-PG-902', 'WM-PG-903', 'WM-PG-904', 'WM-PG-905']), rejected: new Set(['WM-PG-990']) };
const row = (cardId: string, file: string, over: Partial<MemePhotoManifestRow> = {}): MemePhotoManifestRow => ({
  line: 1,
  cardId,
  file,
  pack: 'General',
  source: 'https://example.invalid/synthetic',
  obtainedFrom: 'synthetic fixture',
  creator: 'Synthetic',
  licensing: 'Test only',
  reviewStatus: 'Approved',
  enabled: null,
  ...over,
});
const good = () => [row('WM-PG-901', 'a.webp'), row('WM-PG-902', 'b.png'), row('WM-PP-901', 'p.jpg', { pack: 'Personal' })];

beforeAll(async () => {
  // A prepared 1600×1200 WebP (stored as-is) and other inputs that need conversion.
  files.set('a.webp', await sharp(await noise(400, 300)).resize(1600, 1200).webp({ quality: 70 }).toBuffer());
  files.set('b.png', await noise(240, 180)); // small: conversion cost dominates test time
  files.set('p.jpg', await solid(640, 480, 'jpeg'));
  files.set('c.png', await noise(200, 200));
  files.set('broken.png', garbage());
  files.set('a-copy.webp', files.get('a.webp')!);
  files.set('a-v2.png', await noise(220, 160));
});

describe('manifest + approvals parsing (no database)', () => {
  it('reads the review-archive manifest format from JSON and CSV identically (BOM, quoted commas)', () => {
    const json = JSON.stringify([
      { 'Image ID': 'wm-pg-901', Filename: 'a.webp', 'Photo pack': 'General', 'Original source URL': 'https://example.invalid/a', Licensing: 'Unresolved, private use', 'Review status': 'Approved' },
    ]);
    const csv = BOM + `Image ID,Filename,Photo pack,Original source URL,Licensing,Review status\r\nwm-pg-901,a.webp,General,https://example.invalid/a,"Unresolved, private use",Approved\r\n`;
    const a = parseMemePhotoManifest(json, 'json');
    const b = parseMemePhotoManifest(csv, 'csv');
    expect(b).toEqual(a);
    expect(a[0]).toMatchObject({ cardId: 'WM-PG-901', file: 'a.webp', pack: 'General', licensing: 'Unresolved, private use', reviewStatus: 'Approved' });
    expect(parseCsv('x,"a ""q"" b"\n')).toEqual([['x', 'a "q" b']]);
  });

  it('approved / rejected IDs come from the Meme workbook sheets', async () => {
    const wb = await readWorkbook(
      await buildWorkbook({
        Photos: [['Card ID', 'Pack', 'Review status'], ['WM-PG-901', MEME_PHOTO_PACKS.general, 'Approved'], ['WM-PG-907', MEME_PHOTO_PACKS.general, 'Pending']],
        'Rejected photos': [['Card ID', 'Review status'], ['WM-PG-990', 'Rejected']],
      }),
    );
    const a = approvalsFromWorkbook(wb);
    expect([...a.approved]).toEqual(['WM-PG-901']);
    expect([...a.rejected]).toEqual(['WM-PG-990']);
  });
});

describe.skipIf(!mongoUp)('meme photo import (isolated test databases)', () => {
  const conns: Connection[] = [];
  async function freshDb(): Promise<{ conn: Connection; M: Record<string, Model<any>> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const conn = await openTestConnection({ autoIndex: false, autoCreate: false });
    conns.push(conn);
    registerModels(conn);
    expect(conn.db!.databaseName).toMatch(/^board_batikh_test_/);
    const M = conn.models as Record<string, Model<any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    await M.Pack!.create([
      { game: 'meme', kind: 'photos', language: null, style: 'General', name: MEME_PHOTO_PACKS.general, enabled: false },
      { game: 'meme', kind: 'photos', language: null, style: 'Personal', name: MEME_PHOTO_PACKS.personal, enabled: false },
      { game: 'meme', kind: 'cards', language: 'en', style: 'General', name: 'What Do You Meme - English - General' },
    ]);
    return { conn, M };
  }
  const plan = (conn: Connection, rows = good()) => planMemePhotoImport(conn, rows, { approvals, loadFile, imageInfo });
  const confirm = (conn: Connection) => ({ confirmDatabase: conn.db!.databaseName });
  afterAll(async () => {
    for (const c of conns) await dropAndClose(c).catch(() => undefined);
  });

  it('plan is read-only and READY; prepared WebP kept as-is, other formats converted', async () => {
    const { conn, M } = await freshDb();
    const p = await plan(conn);
    expect(p.ready).toBe(true);
    expect(p.summary).toMatchObject({ create: 3, photosNew: 3, blocked: 0 });
    expect(p.rows.map((r) => r.stored!.mode)).toEqual(['as-is', 'converted', 'converted']);
    expect(p.photos.get('WM-PG-901')!.data.equals(files.get('a.webp')!)).toBe(true);
    expect(p.packsEnableable).toEqual([MEME_PHOTO_PACKS.general, MEME_PHOTO_PACKS.personal]);
    expect(await M.Photo!.countDocuments()).toBe(0);
    expect(await M.Card!.countDocuments()).toBe(0);
  });

  it('blocks: duplicate IDs/images, missing files, invalid formats, rejected/unapproved/unlisted IDs, no rights info, wrong pack/ID', async () => {
    const { conn } = await freshDb();
    const p = await plan(conn, [
      row('WM-PG-901', 'a.webp'),
      row('WM-PG-901', 'c.png'),
      row('WM-PG-902', 'a-copy.webp'),
      row('WM-PG-903', 'missing.png'),
      row('WM-PG-904', 'broken.png'),
      row('WM-PG-990', 'c.png'),
      row('WM-PG-905', 'c.png', { reviewStatus: 'pending' }),
      row('WM-PG-999', 'c.png'),
      row('WM-PP-902', 'c.png', { pack: 'Personal', source: null, obtainedFrom: null, creator: null, licensing: null }),
      row('WM-PG-906', 'c.png', { pack: 'Personal' }),
      row('WM-PP-903', 'c.png', { pack: 'Ideas' }),
    ]);
    const issues = p.rows.map((r) => r.issues.join(' | '));
    expect(issues[0]).toMatch(/more than once/);
    expect(issues[1]).toMatch(/more than once/);
    expect(issues[2]).toMatch(/same image as WM-PG-901/);
    expect(issues[3]).toMatch(/image file not found/);
    expect(issues[4]).toMatch(/image (rejected|could not be read)/);
    expect(issues[5]).toMatch(/REJECTED photo/);
    expect(issues[6]).toMatch(/not approved in the manifest/);
    expect(issues[7]).toMatch(/not in the workbook's approved General photo list/);
    expect(issues[8]).toMatch(/no source\/rights information/);
    expect(issues[9]).toMatch(/Personal photo IDs are WM-PP-###/);
    expect(issues[10]).toMatch(/Unknown photo pack/);
    expect(p.ready).toBe(false);
    await expect(applyMemePhotoImport(conn, p, confirm(conn))).rejects.toThrow(/not ready/);
  });

  it('ID prefixes are enforced per pack: General WM-PG-###, Personal WM-PP-###', async () => {
    const { conn } = await freshDb();
    const cases: [string, string, RegExp | null][] = [
      ['WM-PG-901', 'General', null],
      ['WM-PP-901', 'Personal', null],
      ['WM-PP-904', 'General', /General photo IDs are WM-PG-###/],
      ['WM-PG-902', 'Personal', /Personal photo IDs are WM-PP-###/],
      ['WM-PX-905', 'Personal', /Personal photo IDs are WM-PP-###/],
      ['WM-EG-001', 'General', /General photo IDs are WM-PG-###/],
      ['WM-PP-AB', 'Personal', /Personal photo IDs are WM-PP-###/],
      ['WM-PG-1', 'General', /General photo IDs are WM-PG-###/],
      ['wm pp 9', 'Personal', /must look like/],
    ];
    const images = ['a.webp', 'p.jpg', 'b.png', 'c.png', 'a-v2.png', 'broken.png', 'missing-1.png', 'missing-2.png', 'missing-3.png'];
    const p = await plan(
      conn,
      cases.map(([id, pack], i) => row(id, images[i]!, { pack, line: i + 1 })),
    );
    cases.forEach(([id, , expected], i) => {
      const issues = p.rows[i]!.issues.join(' | ');
      if (expected) expect(issues, id).toMatch(expected);
      else expect(issues, id).toBe('');
    });
  });

  it('apply: meme Photos + photo cards (no language/tone/genre); packs stay DISABLED unless --enable-packs, never when empty', async () => {
    const { conn, M } = await freshDb();
    const r = await applyMemePhotoImport(conn, await plan(conn, [row('WM-PG-901', 'a.webp'), row('WM-PG-902', 'b.png')]), confirm(conn));
    expect(r).toMatchObject({ created: ['WM-PG-901', 'WM-PG-902'], photosCreated: 2, packsEnabled: [], failed: null, verified: 2 });
    const card = await M.Card!.findOne({ cardId: 'WM-PG-901' }).lean<Record<string, unknown>>();
    expect(card).toMatchObject({ game: 'meme', cardType: 'photo', enabled: true, tone: null, translationAr: null });
    expect(card).not.toHaveProperty('genre');
    expect(card).not.toHaveProperty('language');
    const photo = await M.Photo!.findById(card!.photo).select('+data').lean<{ kind: string; width: number; data: { buffer: Uint8Array } }>();
    expect(photo).toMatchObject({ kind: 'meme', width: 1600 });
    expect(Buffer.from(photo!.data.buffer).equals(files.get('a.webp')!)).toBe(true);
    expect(await M.Pack!.countDocuments({ kind: 'photos', enabled: true })).toBe(0);

    const again = await applyMemePhotoImport(conn, await plan(conn, [row('WM-PG-901', 'a.webp'), row('WM-PG-902', 'b.png')]), { ...confirm(conn), enablePacks: true });
    expect(again.packsEnabled).toEqual([MEME_PHOTO_PACKS.general]); // Personal is empty → stays disabled
    expect(await M.Pack!.findOne({ name: MEME_PHOTO_PACKS.personal }).lean<{ enabled: boolean }>()).toMatchObject({ enabled: false });
  });

  it('repeat import changes nothing: same Card and Photo _ids', async () => {
    const { conn, M } = await freshDb();
    await applyMemePhotoImport(conn, await plan(conn), confirm(conn));
    const before = await M.Card!.find().sort({ cardId: 1 }).lean();
    const photosBefore = await M.Photo!.find().sort({ _id: 1 }).lean();
    const p = await plan(conn);
    expect(p.summary).toMatchObject({ create: 0, update: 0, unchanged: 3, photosNew: 0 });
    const r = await applyMemePhotoImport(conn, p, confirm(conn));
    expect(r.unchanged).toHaveLength(3);
    expect(await M.Card!.find().sort({ cardId: 1 }).lean()).toEqual(before);
    expect(await M.Photo!.find().sort({ _id: 1 }).lean()).toEqual(photosBefore);
  });

  it('a replaced image needs --allow-updates, keeps the card _id, removes the old photo only when unreferenced', async () => {
    const { conn, M } = await freshDb();
    await applyMemePhotoImport(conn, await plan(conn), confirm(conn));
    const card = await M.Card!.findOne({ cardId: 'WM-PG-902' }).lean<{ _id: unknown; photo: mongoose.Types.ObjectId }>();
    const changed = [row('WM-PG-901', 'a.webp'), row('WM-PG-902', 'a-v2.png'), row('WM-PP-901', 'p.jpg', { pack: 'Personal' })];
    const skipped = await applyMemePhotoImport(conn, await plan(conn, changed), confirm(conn));
    expect(skipped.skippedUpdates).toEqual(['WM-PG-902']);

    // Protect a reference: something else still points at the old photo → it must be kept.
    await conn.db!.collection('players').insertOne({ names: { en: 'Synthetic Ref' }, photo: card!.photo });
    const r = await applyMemePhotoImport(conn, await plan(conn, changed), { ...confirm(conn), allowUpdates: true });
    expect(r).toMatchObject({ updated: ['WM-PG-902'], orphansRemoved: 0 });
    expect(await M.Photo!.exists({ _id: card!.photo })).toBeTruthy();
    const after = await M.Card!.findOne({ cardId: 'WM-PG-902' }).lean<{ _id: unknown; photo: unknown }>();
    expect(String(after!._id)).toBe(String(card!._id));
    expect(String(after!.photo)).not.toBe(String(card!.photo));

    // Without the extra reference, the next replacement removes the now-unused photo.
    await conn.db!.collection('players').deleteMany({});
    const third = [row('WM-PG-901', 'a.webp'), row('WM-PG-902', 'c.png'), row('WM-PP-901', 'p.jpg', { pack: 'Personal' })];
    const r3 = await applyMemePhotoImport(conn, await plan(conn, third), { ...confirm(conn), allowUpdates: true });
    expect(r3.orphansRemoved).toBe(1);
    const referenced = new Set((await M.Card!.find().lean<{ photo: unknown }[]>()).map((c) => String(c.photo)));
    for (const ph of await M.Photo!.find().lean<{ _id: unknown }[]>()) if (!referenced.has(String(ph._id))) expect(String(ph._id)).toBe(String(card!.photo)); // only the protected one remains unreferenced
  });

  it('interrupted import: the photo it just created is removed; a re-run converges with no orphans', { timeout: 45_000 }, async () => {
    const { conn, M } = await freshDb();
    const p = await plan(conn);
    const caption = await M.Pack!.findOne({ name: 'What Do You Meme - English - General' }).lean<{ _id: unknown }>();
    // A caption card takes the second photo's ID between preview and apply.
    await M.Card!.create({ cardId: 'WM-PG-902', pack: caption!._id, game: 'meme', cardType: 'caption', text: 'Synthetic clash', tone: 'general' });
    const r = await applyMemePhotoImport(conn, p, confirm(conn));
    expect(r.failed).toMatchObject({ cardId: 'WM-PG-902' });
    expect(r.created).toEqual(['WM-PG-901']);
    expect(await M.Photo!.countDocuments()).toBe(1); // no orphan left
    await M.Card!.deleteOne({ cardId: 'WM-PG-902', cardType: 'caption' });
    const rerun = await applyMemePhotoImport(conn, await plan(conn), confirm(conn));
    expect(rerun.failed).toBeNull();
    expect(await M.Card!.countDocuments({ cardType: 'photo' })).toBe(3);
    expect(await M.Photo!.countDocuments()).toBe(3);
  });
});
