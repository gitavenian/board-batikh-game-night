import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { registerModels } from '../src/database/models';
import { ContentImportService } from '../src/modules/content/import/content-import.service';
import { buildWorkbook, syntheticCahSheets } from './fixtures/workbook-builder';
import { dropAndClose, openTestConnection } from './helpers/mongo';

const mongoUp = inject('mongoAvailable');

describe.skipIf(!mongoUp)('ContentImportService (throwaway DB, preview only)', () => {
  let conn: mongoose.Connection;
  let service: ContentImportService;

  beforeAll(async () => {
    conn = registerModels(await openTestConnection());
    await Promise.all(Object.values(conn.models).map((m) => m.init()));
    service = new ContentImportService(conn.models.Pack as never, conn.models.Card as never);
    const pack = await conn.models.Pack!.create({ game: 'cah', language: 'en', style: 'Synthetic', name: 'CAH - English - Synthetic' });
    await conn.models.Card!.create([
      { cardId: 'SY-W001', pack: pack._id, game: 'cah', cardType: 'white', text: 'Old synthetic text', tone: 'general' },
      { cardId: 'SY-W099', pack: pack._id, game: 'cah', cardType: 'white', text: 'Not in the file', tone: 'general' },
    ]);
  });
  afterAll(async () => {
    if (conn) await dropAndClose(conn);
  });

  it('previews against stored cards without writing anything', async () => {
    const before = await conn.models.Card!.countDocuments();
    const preview = await service.preview('cah', await buildWorkbook(syntheticCahSheets()));
    expect(preview.cards.find((c) => c.cardId === 'SY-W001')).toMatchObject({ status: 'updated' });
    expect(preview.summary.packs).toMatchObject({ new: 1, unchanged: 1 });
    expect(preview.summary.untouchedExisting).toBe(1);
    expect(await conn.models.Card!.countDocuments()).toBe(before);
    expect((await conn.models.Card!.findOne({ cardId: 'SY-W001' }).lean())!.text).toBe('Old synthetic text');
  });
});
