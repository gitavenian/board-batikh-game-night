import ExcelJS from 'exceljs';
import mongoose, { type Connection, type Model } from 'mongoose';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { applyContentImport, planContentImport, type ContentWorkbookInput } from '../src/modules/content/import/content-apply';
import { readWorkbook } from '../src/modules/content/import/workbook-reader';
import { buildWorkbook, realLayoutCahSheets, realLayoutEaySheets, realLayoutMemeSheets, toOpenXmlSdkStyle } from './fixtures/workbook-builder';
import { dropAndClose, openTestConnection } from './helpers/mongo';

/** SYNTHETIC workbooks (real layout) on isolated board_batikh_test_* databases. */
const mongoUp = inject('mongoAvailable');

type Sheets = Record<string, unknown[][]>;
async function input(game: ContentWorkbookInput['game'], sheets: Sheets, sdkStyle = true): Promise<ContentWorkbookInput> {
  const plain = await buildWorkbook(sheets);
  return { file: `Synthetic-${game}.xlsx`, game, data: sdkStyle ? await toOpenXmlSdkStyle(plain) : plain };
}
const allThree = async (cah = realLayoutCahSheets(), eay = realLayoutEaySheets(), meme = realLayoutMemeSheets()) => [
  await input('cah', cah),
  await input('eay', eay),
  await input('meme', meme),
];

describe('workbook compatibility (no database)', () => {
  it('OpenXML-SDK-style packages: plain ExcelJS fails, readWorkbook reads them identically, multilingual text exact', async () => {
    const plain = await buildWorkbook(realLayoutCahSheets());
    const sdk = await toOpenXmlSdkStyle(plain);
    await expect(new ExcelJS.Workbook().xlsx.load(sdk as unknown as ArrayBuffer)).rejects.toThrow();
    const a = await readWorkbook(plain);
    const b = await readWorkbook(sdk);
    expect(b).toEqual(a);
    const black = b.sheets.find((s) => s.name === 'Black cards')!;
    expect(black.rows.map((r) => r.values['text'])).toEqual([
      'Synthetic question without a blank?',
      'Synthetic ___ meets ___.',
      'ليش {player} {player:بيحب|بتحب} ___؟',
      'Ինչո՞ւ ___ կը սիրէ {player}ը։',
    ]);
  });
});

describe.skipIf(!mongoUp)('content import (isolated test databases)', () => {
  const conns: Connection[] = [];
  async function freshDb(): Promise<{ conn: Connection; M: Record<string, Model<any>> }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const conn = await openTestConnection({ autoIndex: false, autoCreate: false });
    conns.push(conn);
    registerModels(conn);
    expect(conn.db!.databaseName).toMatch(/^board_batikh_test_/); // database isolation
    return { conn, M: conn.models as Record<string, Model<any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const confirm = (conn: Connection) => ({ confirmDatabase: conn.db!.databaseName });
  afterAll(async () => {
    for (const c of conns) await dropAndClose(c).catch(() => undefined);
  });

  it('plan is read-only (no database created) and READY for real-layout workbooks; photo sheets skipped', async () => {
    const { conn } = await freshDb();
    const plan = await planContentImport(conn, await allThree());
    expect(plan.ready).toBe(true);
    const [cah, eay, meme] = plan.workbooks.map((w) => w.preview);
    expect(cah!.summary.totals).toEqual({ new: 8, updated: 0, unchanged: 0, errors: 0 });
    expect(cah!.renamedPacks).toEqual([{ from: 'CAH - Western Armenian - All tones', to: 'CAH - Armenian - All tones' }]);
    expect(eay!.summary.totals.new).toBe(3);
    expect(meme!.summary.totals.new).toBe(2);
    expect(meme!.skippedSheets.map((s) => `${s.sheet}:${s.rows}`)).toEqual(['Photos:1', 'Rejected photos:1', 'Photo ideas:1', 'Credits & legend:1']);
    expect(meme!.ignoredColumns).toEqual([{ sheet: 'Captions', columns: ['genre'] }]);
    const dbs = (await conn.db!.admin().listDatabases({ nameOnly: true })).databases.map((d) => d.name);
    expect(dbs).not.toContain(conn.db!.databaseName);
  });

  it('apply: packs (credit/license apart, Armenian naming, empty photo packs DISABLED), cards with tones, pending translations, created dates', async () => {
    const { conn, M } = await freshDb();
    const fixed = new Date('2026-12-07T12:00:00.000Z');
    const r = await applyContentImport(conn, await planContentImport(conn, await allThree()), { ...confirm(conn), now: () => fixed });
    expect(r).toMatchObject({ packs: { created: 10 }, cards: { created: 13 }, failed: null, verifiedCards: 13 });

    const classic = await M.Pack!.findOne({ name: 'CAH - English - Classic' }).lean<{ credit: string; license: string }>();
    expect(classic).toMatchObject({ credit: 'Synthetic Games LLC', license: 'CC BY-NC-SA 2.0' });
    expect(await M.Pack!.exists({ name: 'CAH - Armenian - All tones', language: 'hy' })).toBeTruthy();
    expect(await M.Pack!.exists({ name: /Western/ })).toBeNull();
    const photoPacks = await M.Pack!.find({ kind: 'photos' }).lean<{ name: string; enabled: boolean; language: null }[]>();
    expect(photoPacks.map((p) => [p.name, p.enabled, p.language])).toEqual([
      ['What Do You Meme - Photos - General', false, null],
      ['What Do You Meme - Photos - Personal', false, null],
    ]);
    expect(await M.Card!.countDocuments({ cardType: 'photo' })).toBe(0); // no meme photos imported

    type CardLean = { _id: unknown; text: string; tone: string; pick: number; fillTiming: string; translationAr: { status: string } | null; createdAt: Date; pack: unknown };
    const card = (id: string) => M.Card!.findOne({ cardId: id }).lean<CardLean>();
    expect(await card('ZC-B001')).toMatchObject({ tone: 'family', pick: 1, translationAr: { status: 'pending' }, createdAt: fixed });
    expect(await card('ZC-B002')).toMatchObject({ pick: 2, tone: 'dark' });
    expect(await card('ZR-B001')).toMatchObject({ text: 'ليش {player} {player:بيحب|بتحب} ___؟', translationAr: null });
    expect((await card('ZY-B001'))!.text).toBe('Ինչո՞ւ ___ կը սիրէ {player}ը։');
    expect(await card('ZP-W001')).toMatchObject({ fillTiming: 'dealt', createdAt: new Date('2026-11-21T00:00:00.000Z') });
    expect((await card('ZE-EH-001'))!.tone ?? null).toBeNull();
    expect(await card('ZM-EG-002')).toMatchObject({ tone: 'personal', fillTiming: 'dealt' });
    expect(await M.Card!.findOne({ cardId: 'ZM-EG-001' }).lean()).not.toHaveProperty('genre');
  });

  it('repeat import changes nothing (same _ids, same updatedAt)', async () => {
    const { conn, M } = await freshDb();
    await applyContentImport(conn, await planContentImport(conn, await allThree()), confirm(conn));
    const before = await M.Card!.find().sort({ cardId: 1 }).lean();
    const again = await planContentImport(conn, await allThree());
    for (const w of again.workbooks) {
      expect(w.preview.summary.totals.new + w.preview.summary.totals.updated).toBe(0);
      expect(w.preview.summary.packs.new + w.preview.summary.packs.updated).toBe(0);
    }
    const r = await applyContentImport(conn, again, confirm(conn));
    expect(r).toMatchObject({ packs: { created: 0, updated: 0, unchanged: 10 }, cards: { created: 0, updated: 0, unchanged: 13 } });
    expect(await M.Card!.find().sort({ cardId: 1 }).lean()).toEqual(before);
  });

  it('updates need --allow-updates; edits and pack moves keep the _id and Seen/Asked; blank cells never clear; created date kept', async () => {
    const { conn, M } = await freshDb();
    await applyContentImport(conn, await planContentImport(conn, await allThree()), confirm(conn));
    const q = await M.Card!.findOne({ cardId: 'ZE-EG-001' }).lean<{ _id: mongoose.Types.ObjectId; createdAt: Date }>();
    const player = (await M.Player!.create({ names: { en: 'Synthetic Subject' }, color: '#123456', pronoun: 'she' }))._id as mongoose.Types.ObjectId;
    await M.Asked!.create({ subject: player, card: q!._id });

    const eay = realLayoutEaySheets();
    eay.Questions![1]![1] = 'Enough About You - English - Dark'; // move pack
    eay.Questions![1]![3] = 'Dark';
    eay.Questions![1]![5] = '2020-01-01'; // created date of an EXISTING card is ignored
    eay.Questions![2]![2] = ''; // blank text cell → keeps the stored text
    const cah = realLayoutCahSheets();
    cah['White cards']![1]![2] = 'An edited synthetic answer';
    const plan = await planContentImport(conn, await allThree(cah, eay));
    const qRow = plan.workbooks[1]!.preview.cards.find((c) => c.cardId === 'ZE-EG-001')!;
    expect(qRow.changes.map((c) => c.field)).toEqual(['pack', 'tone']);
    expect(plan.workbooks[1]!.preview.cards.find((c) => c.cardId === 'ZE-EG-002')!.status).toBe('unchanged');

    const skipped = await applyContentImport(conn, plan, confirm(conn));
    expect(skipped.skippedUpdates.sort()).toEqual(['cah:ZC-W001', 'eay:ZE-EG-001']);
    expect((await M.Card!.findOne({ cardId: 'ZC-W001' }).lean<{ text: string }>())!.text).toBe('A synthetic answer 🎄');

    const r = await applyContentImport(conn, await planContentImport(conn, await allThree(cah, eay)), { ...confirm(conn), allowUpdates: true });
    expect(r).toMatchObject({ cards: { updated: 2 }, failed: null });
    const moved = await M.Card!.findById(q!._id).populate('pack').lean<{ pack: { name: string }; tone: string; createdAt: Date }>();
    expect(moved).toMatchObject({ pack: { name: 'Enough About You - English - Dark' }, tone: 'dark', createdAt: q!.createdAt });
    expect(await M.Card!.countDocuments({ cardId: 'ZE-EG-001' })).toBe(1);
    expect(await M.Asked!.exists({ subject: player, card: q!._id })).toBeTruthy(); // still attached
    expect((await M.Card!.findOne({ cardId: 'ZE-EG-002' }).lean<{ text: string }>())!.text).toBe('When did {player} last test?');
  });

  it('existing empty photo packs are never silently enabled; a photo pack with photos keeps its state', async () => {
    const { conn, M } = await freshDb();
    await applyContentImport(conn, await planContentImport(conn, await allThree()), confirm(conn));
    const plan = await planContentImport(conn, await allThree());
    const meme = plan.workbooks[2]!.preview;
    expect(meme.packs.filter((p) => p.name.includes('Photos')).map((p) => p.status)).toEqual(['unchanged', 'unchanged']);
    expect(meme.warnings.join()).toMatch(/has no photos — kept DISABLED/);
    expect(await M.Pack!.countDocuments({ kind: 'photos', enabled: true })).toBe(0);
  });

  it('conflicts and bad input are refused BEFORE writing: not-ready plans, wrong confirmation, duplicate games, changed-since-preview', async () => {
    const { conn, M } = await freshDb();
    const dup = realLayoutCahSheets();
    dup['White cards']!.push(['zc-w001', 'CAH - English - Personal', 'Same ID again', 'General', 'true', '', '', '']);
    const notReady = await planContentImport(conn, [await input('cah', dup)]);
    expect(notReady.ready).toBe(false);
    await expect(applyContentImport(conn, notReady, confirm(conn))).rejects.toThrow(/not ready/);
    const good = await planContentImport(conn, await allThree());
    await expect(applyContentImport(conn, good, { confirmDatabase: 'board_batikh' })).rejects.toThrow(/does not match/);
    expect((await planContentImport(conn, [await input('cah', realLayoutCahSheets()), await input('cah', realLayoutCahSheets())])).errors.join()).toMatch(/More than one workbook/);
    expect(await M.Card!.countDocuments()).toBe(0);

    await applyContentImport(conn, good, confirm(conn));
    const cah = realLayoutCahSheets();
    cah['White cards']![1]![2] = 'Edited in the workbook';
    const plan = await planContentImport(conn, [await input('cah', cah)]);
    await M.Card!.updateOne({ cardId: 'ZC-W001' }, { $set: { text: 'Edited in /admin meanwhile' } });
    const r = await applyContentImport(conn, plan, { ...confirm(conn), allowUpdates: true });
    expect(r.failed).toMatchObject({ key: 'ZC-W001', error: expect.stringMatching(/conflict: text changed since the preview/) });
    expect((await M.Card!.findOne({ cardId: 'ZC-W001' }).lean<{ text: string }>())!.text).toBe('Edited in /admin meanwhile');
  });

  it('Sounds Fishy layout: supplied Arabic question + answer stored on the English card (status edited), supplied dates kept, Seen works, repeat unchanged', async () => {
    const { conn, M } = await freshDb();
    const fishy = {
      Packs: [
        ['Pack', 'Game', 'Language', 'Style', 'On', 'Credit'],
        ['Sounds Fishy - English - Synthetic', 'Sounds Fishy', 'English', 'General', 'true', 'Synthetic credit'],
        ['Sounds Fishy - Arabic - Synthetic', 'Sounds Fishy', 'Arabic', 'General', 'true', 'Synthetic credit'],
      ],
      Questions: [
        ['Card ID', 'Pack', 'Text', 'Real Answer', 'Arabic Question', 'Arabic Answer', 'On', 'Created Date'],
        ['ZF-EG-001', 'Sounds Fishy - English - Synthetic', 'Synthetic question one?', 'Synthetic answer', 'سؤال اصطناعي؟', 'جواب اصطناعي', 'true', '2026-12-08'],
        ['ZF-AR-001', 'Sounds Fishy - Arabic - Synthetic', 'سؤال عربي أصلي؟', 'جواب أصلي', '', '', 'true', '2026-12-08'],
      ],
      'Credits & legend': [['Card ID', 'Editorial category', 'Primary source'], ['ZF-EG-001', 'Synthetic', 'Synthetic source']],
    };
    const r = await applyContentImport(conn, await planContentImport(conn, [await input('fishy', fishy)]), confirm(conn));
    expect(r).toMatchObject({ packs: { created: 2 }, cards: { created: 2 }, failed: null });
    const en = await M.Card!.findOne({ cardId: 'ZF-EG-001' }).lean<{ _id: unknown; answer: string; tone: unknown; translationAr: Record<string, unknown>; createdAt: Date }>();
    expect(en).toMatchObject({ answer: 'Synthetic answer', translationAr: { text: 'سؤال اصطناعي؟', answer: 'جواب اصطناعي', status: 'edited' }, createdAt: new Date('2026-12-08T00:00:00.000Z') });
    expect(en!.tone ?? null).toBeNull();
    expect(await M.Card!.findOne({ cardId: 'ZF-AR-001' }).lean()).toMatchObject({ translationAr: null });
    expect(await M.Card!.countDocuments()).toBe(2); // no extra cards from translations
    const player = await M.Player!.create({ names: { en: 'Synthetic Seen' }, color: '#123456', pronoun: 'he' });
    await M.Seen!.create({ player: player._id, card: en!._id }); // Seen tracking works on imported questions
    const again = await planContentImport(conn, [await input('fishy', fishy)]);
    expect(again.workbooks[0]!.preview.summary.totals).toEqual({ new: 0, updated: 0, unchanged: 2, errors: 0 });
  });

  it('interrupted import: stops at the failure, keeps complete cards, and a re-run converges without duplicates', async () => {
    const { conn, M } = await freshDb();
    const plan = await planContentImport(conn, await allThree());
    // A card with the same game + ID appears between preview and apply → insert fails part-way.
    await applyContentImport(conn, await planContentImport(conn, [await input('cah', { Packs: realLayoutCahSheets().Packs!, 'White cards': [realLayoutCahSheets()['White cards']![0]!, realLayoutCahSheets()['White cards']![3]!] })]), confirm(conn));
    const r = await applyContentImport(conn, plan, confirm(conn));
    expect(r.failed).toMatchObject({ error: expect.stringMatching(/duplicate key|E11000/) });
    expect(await M.Card!.countDocuments({ game: 'eay' })).toBe(0); // later workbooks not started

    const rerun = await applyContentImport(conn, await planContentImport(conn, await allThree()), confirm(conn));
    expect(rerun.failed).toBeNull();
    expect(await M.Card!.countDocuments()).toBe(13);
    const ids = (await M.Card!.find().lean<{ game: string; cardId: string }[]>()).map((c) => `${c.game}:${c.cardId}`);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
