import { describe, expect, it } from 'vitest';
import { buildWorkbook, syntheticCahSheets } from '../../../../test/fixtures/workbook-builder';
import { applyPreviewInMemory, computeImportPreview, type ExistingContent } from './import-preview';
import { readWorkbook } from './workbook-reader';

const EMPTY: ExistingContent = { packs: [], cards: [] };

async function preview(sheets: Record<string, unknown[][]>, existing: ExistingContent = EMPTY, game: 'cah' | 'herd' | 'quiplash' | 'wavelength' = 'cah') {
  return computeImportPreview(game, await readWorkbook(await buildWorkbook(sheets)), existing);
}

function cloneSheets() {
  return JSON.parse(JSON.stringify(syntheticCahSheets())) as Record<string, unknown[][]>;
}

describe('readWorkbook', () => {
  it('normalizes headers, trims values and skips empty rows', async () => {
    const wb = await readWorkbook(await buildWorkbook({ Questions: [['  Card ID ', 'PACK'], [' XH-Q001 ', 'P'], [null, null], ['XH-Q002', 'P']] }));
    expect(wb.sheets[0]!.headers).toEqual(['card id', 'pack']);
    expect(wb.sheets[0]!.rows.map((r) => r.values['card id'])).toEqual(['XH-Q001', 'XH-Q002']);
    expect(wb.sheets[0]!.rows[1]!.rowNumber).toBe(4);
  });
});

describe('computeImportPreview — fresh database', () => {
  it('marks every valid pack and card as new, ignores the legend sheet', async () => {
    const p = await preview(syntheticCahSheets());
    expect(p.summary.packs).toEqual({ new: 2, updated: 0, unchanged: 0, errors: 0 });
    expect(p.summary.totals).toEqual({ new: 5, updated: 0, unchanged: 0, errors: 0 });
    expect(p.summary.sheets['Black cards']!.new).toBe(3);
    expect(p.warnings).toEqual([]);
    expect(p.cards.find((c) => c.cardId === 'SY-B001')!.data).toMatchObject({ tone: 'general', translationAr: { text: 'ترجمة اصطناعية ___' } });
  });
});

describe('idempotence', () => {
  it('importing the same file twice changes nothing the second time', async () => {
    const first = await preview(syntheticCahSheets());
    const after = applyPreviewInMemory(EMPTY, first);
    expect(after.cards).toHaveLength(5);
    const second = await preview(syntheticCahSheets(), after);
    expect(second.summary.totals).toEqual({ new: 0, updated: 0, unchanged: 5, errors: 0 });
    expect(second.summary.packs).toEqual({ new: 0, updated: 0, unchanged: 2, errors: 0 });
    expect(applyPreviewInMemory(after, second)).toEqual(after);
  });
});

describe('card ID matching and updates', () => {
  it('reports changed fields as updates, matched by game + card ID', async () => {
    const base = applyPreviewInMemory(EMPTY, await preview(syntheticCahSheets()));
    const sheets = cloneSheets();
    sheets['White cards']![1]![2] = 'An edited synthetic answer';
    const p = await preview(sheets, base);
    const row = p.cards.find((c) => c.cardId === 'SY-W001')!;
    expect(row.status).toBe('updated');
    expect(row.changes).toEqual([{ field: 'text', from: 'A synthetic answer', to: 'An edited synthetic answer' }]);
    expect(p.summary.totals.updated).toBe(1);
  });

  it('blank cells never clear existing values', async () => {
    const base = applyPreviewInMemory(EMPTY, await preview(syntheticCahSheets()));
    const sheets = cloneSheets();
    sheets['Black cards']![1]![4] = ''; // Arabic translation blanked
    const p = await preview(sheets, base);
    expect(p.cards.find((c) => c.cardId === 'SY-B001')!.status).toBe('unchanged');
    const after = applyPreviewInMemory(base, p);
    expect(after.cards.find((c) => c.cardId === 'SY-B001')!.data.translationAr).toEqual({ text: 'ترجمة اصطناعية ___' });
  });

  it('cards missing from the file are left untouched and counted', async () => {
    const base = applyPreviewInMemory(EMPTY, await preview(syntheticCahSheets()));
    const sheets = cloneSheets();
    sheets['White cards'] = [sheets['White cards']![0]!, sheets['White cards']![1]!];
    const p = await preview(sheets, base);
    expect(p.summary.untouchedExisting).toBe(1);
    expect(applyPreviewInMemory(base, p).cards).toHaveLength(5);
  });

  it('the same card ID in another pack of the same game is a duplicate (identity = game + card ID)', async () => {
    const sheets = cloneSheets();
    sheets['White cards']!.push(['sy-w001 ', 'CAH - Arabic - Synthetic', 'جواب', 'General', '', 'on']); // normalized to SY-W001
    const p = await preview(sheets);
    expect(p.cards.filter((c) => c.cardId === 'SY-W001').every((c) => c.status === 'error')).toBe(true);
    expect(p.ready).toBe(false);
  });

  it('moving a card to another pack keeps its identity: an update of the "pack" field', async () => {
    const base = applyPreviewInMemory(EMPTY, await preview(syntheticCahSheets()));
    const sheets = cloneSheets();
    sheets['White cards']![1]![1] = 'CAH - Arabic - Synthetic';
    const p = await preview(sheets, base);
    expect(p.cards.find((c) => c.cardId === 'SY-W001')).toMatchObject({
      status: 'updated',
      changes: [{ field: 'pack', from: 'CAH - English - Synthetic', to: 'CAH - Arabic - Synthetic' }],
    });
    expect(applyPreviewInMemory(base, p).cards.filter((c) => c.cardId === 'SY-W001')).toHaveLength(1);
  });
});

describe('errors (rows skipped, never applied)', () => {
  it('duplicate card ID in the same pack makes every copy an error', async () => {
    const sheets = cloneSheets();
    sheets['White cards']!.push(['SY-W001', 'CAH - English - Synthetic', 'Duplicate', 'General', '', 'on']);
    const p = await preview(sheets);
    const dups = p.cards.filter((c) => c.cardId === 'SY-W001');
    expect(dups).toHaveLength(2);
    expect(dups.every((c) => c.status === 'error')).toBe(true);
    expect(dups[0]!.issues.join()).toMatch(/more than once/);
    expect(applyPreviewInMemory(EMPTY, p).cards.find((c) => c.cardId === 'SY-W001')).toBeUndefined();
  });

  it('duplicate across sheets of the same pack is also ambiguous', async () => {
    const sheets = cloneSheets();
    sheets['White cards']!.push(['SY-B001', 'CAH - English - Synthetic', 'Clash', 'General', '', 'on']);
    const p = await preview(sheets);
    expect(p.cards.filter((c) => c.cardId === 'SY-B001').every((c) => c.status === 'error')).toBe(true);
  });

  it('reports unknown packs, bad IDs, missing tone and invalid on/off with row numbers', async () => {
    const sheets = cloneSheets();
    sheets['White cards']!.push(
      ['SY-W010', 'No Such Pack', 'x', 'General', '', 'on'],
      ['bad id', 'CAH - English - Synthetic', 'x', 'General', '', 'on'],
      ['SY-W011', 'CAH - English - Synthetic', 'x', '', '', 'on'],
      ['SY-W012', 'CAH - English - Synthetic', 'x', 'General', '', 'maybe'],
    );
    const p = await preview(sheets);
    const errors = p.cards.filter((c) => c.status === 'error');
    expect(errors.map((e) => e.row)).toEqual([4, 5, 6, 7]);
    expect(errors[0]!.issues.join()).toMatch(/Unknown pack/);
    expect(errors[1]!.issues.join()).toMatch(/EG-B001/);
    expect(errors[2]!.issues.join()).toMatch(/tone/);
    expect(errors[3]!.issues.join()).toMatch(/Enabled must be/);
  });

  it('Arabic translation on a non-English card is an error', async () => {
    const sheets = cloneSheets();
    sheets['Black cards']![3]![4] = 'not allowed';
    const p = await preview(sheets);
    expect(p.cards.find((c) => c.cardId === 'SA-B001')!.issues.join()).toMatch(/only for English/);
  });

  it('a card cannot change type, and packs of another game are rejected', async () => {
    const base = applyPreviewInMemory(EMPTY, await preview(syntheticCahSheets()));
    base.packs.push({ name: 'Herd - English - Synthetic', game: 'herd', kind: 'cards', language: 'en', style: 'S', credit: null, license: null, enabled: true });
    const sheets = cloneSheets();
    sheets['White cards']!.push(['SY-B002', 'CAH - English - Synthetic', 'moved', 'General', '', 'on']);
    sheets['White cards']!.push(['SY-W020', 'Herd - English - Synthetic', 'x', 'General', '', 'on']);
    const p = await preview(sheets, base);
    expect(p.cards.find((c) => c.cardId === 'SY-W020')!.issues.join()).toMatch(/another game/);
    // SY-B002 now appears twice (black + white) → ambiguous duplicate as well as a type change
    expect(p.cards.filter((c) => c.cardId === 'SY-B002').every((c) => c.status === 'error')).toBe(true);
  });

  it('invalid pack rows are errors and their cards cannot use them', async () => {
    const sheets = cloneSheets();
    sheets.Packs!.push(['CAH - Klingon - X', 'Klingon', 'X', '', 'on']);
    sheets['White cards']!.push(['SY-W030', 'CAH - Klingon - X', 'x', 'General', '', 'on']);
    const p = await preview(sheets);
    expect(p.packs.find((r) => r.name === 'CAH - Klingon - X')!.status).toBe('error');
    expect(p.cards.find((c) => c.cardId === 'SY-W030')!.status).toBe('error');
  });
});

describe('other games and warnings', () => {
  it('Quiplash: Safety Quips from one cell or numbered columns', async () => {
    const p = await preview(
      {
        Packs: [['Pack', 'Language', 'Style'], ['Quiplash - English - Synthetic', 'en', 'S']],
        Prompts: [
          ['Card ID', 'Pack', 'Prompt', 'Tone', 'Safety Quips', 'Safety Quip 1', 'Safety Quip 2'],
          ['SQ-P001', 'Quiplash - English - Synthetic', 'Prompt one', 'General', 'a | b', '', ''],
          ['SQ-P002', 'Quiplash - English - Synthetic', 'Prompt two', 'Dark', '', 'c', 'd'],
          ['SQ-P003', 'Quiplash - English - Synthetic', 'Prompt three', 'Family', 'a|b|c|d', '', ''],
        ],
      },
      EMPTY,
      'quiplash',
    );
    expect(p.cards[0]!.data.safetyQuips).toEqual(['a', 'b']);
    expect(p.cards[1]!.data.safetyQuips).toEqual(['c', 'd']);
    expect(p.cards[2]!.status).toBe('error');
  });

  it('Wavelength warm-up: target % accepted, fractions refused', async () => {
    const p = await preview(
      {
        Packs: [['Pack', 'Language', 'Style'], ['Wavelength - English - Synthetic', 'English', 'S']],
        'Warm-up cards': [
          ['Card ID', 'Pack', 'Left end', 'Right end', 'Clue', 'Target %'],
          ['SW-U001', 'Wavelength - English - Synthetic', 'cold', 'hot', 'test clue', 35],
          ['SW-U002', 'Wavelength - English - Synthetic', 'cold', 'hot', 'test clue', '40%'],
          ['SW-U003', 'Wavelength - English - Synthetic', 'cold', 'hot', 'test clue', 0.35],
        ],
      },
      EMPTY,
      'wavelength',
    );
    expect(p.cards.map((c) => c.data.targetPercent)).toEqual([35, 40, undefined]);
    expect(p.cards[2]!.issues.join()).toMatch(/fraction/);
  });

  it('warns about unknown sheets, a missing Packs sheet and the wrong game file', async () => {
    const p = await preview({ Questions: [['Card ID', 'Pack', 'Question'], ['SH-Q001', 'Nope', 'Q?']], Mystery: [['x'], ['y']] }, EMPTY, 'cah');
    expect(p.warnings.join('\n')).toMatch(/Questions" is not a cah card sheet/);
    expect(p.warnings.join('\n')).toMatch(/No "Packs" sheet/);
    expect(p.warnings.join('\n')).toMatch(/right file/);
    expect(p.cards).toHaveLength(0);
  });
});

describe('real-workbook rules (approved 2026-12-07)', () => {
  const eayPacks = [
    ['Pack', 'Language', 'Style', 'Enabled', 'Credit', 'License'],
    ['Enough About You - English - Synthetic', 'English', 'General', true, '', ''],
    ['Enough About You - English - Help topics', 'English', 'Help topics', true, '', ''],
  ];

  it('tones per card type: EAY questions use 3 tones, help topics none, Herd requires one', async () => {
    const eay = await computeImportPreview(
      'eay',
      await readWorkbook(
        await buildWorkbook({
          Packs: eayPacks,
          Questions: [
            ['Card ID', 'Pack', 'Text', 'Tone'],
            ['SE-Q001', 'Enough About You - English - Synthetic', 'What did {player} test?', 'Family'],
            ['SE-Q002', 'Enough About You - English - Synthetic', 'What did {player} skip?', 'Personal'],
            ['SE-Q003', 'Enough About You - English - Synthetic', 'What did {player} break?', ''],
          ],
          'Help topics': [
            ['Card ID', 'Pack', 'Text', 'Tone'],
            ['SE-H001', 'Enough About You - English - Help topics', 'Tests', ''],
            ['SE-H002', 'Enough About You - English - Help topics', 'Mocks', 'General'],
          ],
        }),
      ),
      EMPTY,
    );
    const issue = (id: string) => eay.cards.find((c) => c.cardId === id)!.issues.join();
    expect(issue('SE-Q001')).toBe('');
    expect(issue('SE-Q002')).toMatch(/tone must be one of family, general, dark/);
    expect(issue('SE-Q003')).toMatch(/need a tone mark/);
    expect(issue('SE-H001')).toBe('');
    expect(issue('SE-H002')).toMatch(/have no tone mark/);

    const herd = await preview(
      { Packs: [['Pack', 'Language', 'Style'], ['Herd - English - Synthetic', 'English', 'General']], Questions: [['Card ID', 'Pack', 'Text', 'Tone'], ['SH-Q001', 'Herd - English - Synthetic', 'Name a test.', '']] },
      EMPTY,
      'herd',
    );
    expect(herd.cards[0]!.issues.join()).toMatch(/herd question cards need a tone mark/);
  });

  it('fill timing "When dealt" / "At reveal", Pick checked against the blanks, Created date only for new cards', async () => {
    const sheets = cloneSheets();
    sheets['White cards']![2]![4] = 'At reveal';
    sheets['White cards']![1]![4] = 'When dealt';
    sheets['Black cards']![0]!.push('Pick', 'Created date');
    sheets['Black cards']![1]!.push(1, '2026-11-21');
    sheets['Black cards']![2]!.push(1, ''); // two blanks → Pick must be 2
    sheets['Black cards']![3]!.push(1, 'not a date');
    const p = await preview(sheets);
    expect(p.cards.find((c) => c.cardId === 'SY-W002')!.data.fillTiming).toBe('reveal');
    expect(p.cards.find((c) => c.cardId === 'SY-W001')!.data.fillTiming).toBe('dealt');
    expect(p.cards.find((c) => c.cardId === 'SY-B001')).toMatchObject({ status: 'new', createdAt: '2026-11-21T00:00:00.000Z' });
    expect(p.cards.find((c) => c.cardId === 'SY-B002')!.issues.join()).toMatch(/Pick must equal the number of blanks \(2\)/);
    expect(p.cards.find((c) => c.cardId === 'SA-B001')!.issues.join()).toMatch(/Created date is not a valid date/);
    const bad = cloneSheets();
    bad['White cards']![1]![4] = 'sometimes';
    expect((await preview(bad)).cards.find((c) => c.cardId === 'SY-W001')!.issues.join()).toMatch(/must be "When dealt" or "At reveal"/);
  });

  it('"Western Armenian" pack names become "Armenian" in packs and card references; credit and license kept apart', async () => {
    const p = await preview({
      Packs: [
        ['Pack', 'Language', 'Style', 'Enabled', 'Credit', 'License'],
        ['CAH - Western Armenian - All tones', 'Western Armenian', 'All tones', true, '', ''],
        ['CAH - English - Licensed', 'English', 'Classic', true, 'Synthetic Credit LLC', 'CC BY-NC-SA 2.0'],
      ],
      'Black cards': [
        ['Card ID', 'Pack', 'Text', 'Tone'],
        ['SH-B001', 'CAH - Western Armenian - All tones', 'Փորձնական ___։', 'Family'],
      ],
    });
    expect(p.packs[0]).toMatchObject({ name: 'CAH - Armenian - All tones', sourceName: 'CAH - Western Armenian - All tones', status: 'new' });
    expect(p.packs[0]!.result).toMatchObject({ language: 'hy' });
    expect(p.packs[1]!.result).toMatchObject({ credit: 'Synthetic Credit LLC', license: 'CC BY-NC-SA 2.0' });
    expect(p.cards[0]).toMatchObject({ pack: 'CAH - Armenian - All tones', status: 'new', data: { text: 'Փորձնական ___։' } }); // text untouched
    expect(p.renamedPacks).toEqual([{ from: 'CAH - Western Armenian - All tones', to: 'CAH - Armenian - All tones' }]);
  });

  it('Meme: language-less packs are photo packs, created DISABLED while empty; photo sheets skipped; Genre ignored', async () => {
    const p = await preview(
      {
        Packs: [
          ['Pack', 'Language', 'Style', 'Enabled', 'Credit', 'License'],
          ['What Do You Meme - English - Synthetic', 'English', 'General', true, '', ''],
          ['What Do You Meme - Photos - General', '', 'General', true, '', ''],
        ],
        Captions: [
          ['Card ID', 'Pack', 'Text', 'Tone', 'Fill timing', 'Genre'],
          ['SM-C001', 'What Do You Meme - English - Synthetic', 'When the synthetic test passes', 'General', '', 'Testing'],
        ],
        Photos: [['Card ID', 'Pack', 'Review status'], ['SM-P001', 'What Do You Meme - Photos - General', 'Approved']],
        'Rejected photos': [['Card ID', 'Review status'], ['SM-P002', 'Rejected'], ['SM-P003', 'Rejected']],
        'Photo ideas': [['Category', 'Idea'], ['General', 'A synthetic idea']],
        'Credits & legend': [['Item', 'Details'], ['Source', 'synthetic']],
      },
      EMPTY,
      'meme' as never,
    );
    expect(p.packs[1]!.result).toMatchObject({ kind: 'photos', language: null, enabled: false });
    expect(p.warnings.join()).toMatch(/has no photos — created DISABLED/);
    expect(p.skippedSheets).toEqual([
      { sheet: 'Photos', rows: 1 },
      { sheet: 'Rejected photos', rows: 2 },
      { sheet: 'Photo ideas', rows: 1 },
      { sheet: 'Credits & legend', rows: 1 },
    ]);
    expect(p.ignoredColumns).toEqual([{ sheet: 'Captions', columns: ['genre'] }]);
    expect(p.cards).toHaveLength(1);
    expect(p.cards[0]!.data).not.toHaveProperty('genre');
    expect(p.ready).toBe(true);
  });

  it('Arabic translation columns per field; only for fields the card type uses', async () => {
    const p = await preview(
      {
        Packs: [['Pack', 'Language', 'Style'], ['Quiplash - English - Synthetic', 'English', 'General']],
        Prompts: [
          ['Card ID', 'Pack', 'Prompt', 'Tone', 'Safety Quips', 'Arabic translation', 'Arabic safety quips', 'Arabic answer'],
          ['SQ-P001', 'Quiplash - English - Synthetic', 'Prompt one', 'General', 'a | b', 'نص', 'أ | ب', ''],
          ['SQ-P002', 'Quiplash - English - Synthetic', 'Prompt two', 'General', 'c', '', '', 'جواب'],
        ],
      },
      EMPTY,
      'quiplash',
    );
    expect(p.cards[0]!.data.translationAr).toEqual({ text: 'نص', safetyQuips: ['أ', 'ب'] });
    expect(p.cards[1]!.issues.join()).toMatch(/Arabic answer: quiplash prompt cards have no answer/);
  });
});
