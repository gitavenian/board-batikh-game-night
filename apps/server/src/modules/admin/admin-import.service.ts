import { GAME_DISPLAY_NAMES, type GameKey } from '@board-batikh/shared';
import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { Connection } from 'mongoose';
import { applyContentImport, planContentImport } from '../content/import/content-apply';
import type { ImportPreview } from '../content/import/import-preview';
import { applyTranslationImport, auditGame, buildTranslationWorkbook, previewTranslationImport, TRANSLATION_GAMES, type TranslationPreview } from '../content/translation-workbook';
import { AdminBackupService } from './admin-backup.service';
import { AdminRefusal } from './admin-common';

const TTL_MS = 30 * 60_000;
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

/** Column sets per card sheet — the names the existing importer reads (mapping.ts). */
const TEMPLATE_SHEETS: Record<GameKey, { sheet: string; columns: string[] }[]> = {
  cah: [
    { sheet: 'Black cards', columns: ['Card ID', 'Pack', 'Text', 'Pick', 'Tone', 'Enabled', 'Created date', 'Arabic translation'] },
    { sheet: 'White cards', columns: ['Card ID', 'Pack', 'Text', 'Tone', 'Fill timing', 'Enabled', 'Created date', 'Arabic translation'] },
  ],
  meme: [{ sheet: 'Captions', columns: ['Card ID', 'Pack', 'Text', 'Tone', 'Fill timing', 'Enabled', 'Created date', 'Arabic translation'] }],
  quiplash: [{ sheet: 'Prompts', columns: ['Card ID', 'Pack', 'Text', 'Safety Quip 1', 'Safety Quip 2', 'Tone', 'Enabled', 'Created date', 'Arabic translation', 'Safety Quip 1 Arabic', 'Safety Quip 2 Arabic'] }],
  herd: [{ sheet: 'Questions', columns: ['Card ID', 'Pack', 'Text', 'Tone', 'Enabled', 'Created date', 'Arabic translation'] }],
  fishy: [{ sheet: 'Questions', columns: ['Card ID', 'Pack', 'Question', 'Answer', 'Enabled', 'Created date', 'Arabic question', 'Arabic answer'] }],
  wavelength: [
    { sheet: 'Spectrums', columns: ['Card ID', 'Pack', 'Left end', 'Right end', 'Enabled', 'Created date', 'Arabic left end', 'Arabic right end'] },
    { sheet: 'Warm-up cards', columns: ['Card ID', 'Pack', 'Left end', 'Right end', 'Clue', 'Target %', 'Enabled', 'Created date', 'Arabic left end', 'Arabic right end', 'Arabic clue'] },
  ],
  eay: [
    { sheet: 'Questions', columns: ['Card ID', 'Pack', 'Text', 'Tone', 'Enabled', 'Created date', 'Arabic translation'] },
    { sheet: 'Help topics', columns: ['Card ID', 'Pack', 'Text', 'Enabled', 'Created date', 'Arabic translation'] },
  ],
  hues: [],
};

interface Pending<P> {
  kind: 'content' | 'translations';
  game: GameKey;
  file: string;
  data: Uint8Array;
  fingerprint: string;
  preview: P;
  at: number;
}

/**
 * /admin Excel import (approved Import screen) — a visual layer over the EXISTING tested importer
 * (planContentImport/applyContentImport: stable game + card ID identity, blank cells never clear,
 * nothing absent is deleted, updates only with explicit "allow updates"), plus the translation-only
 * import. A preview is held in memory for 30 min under a random token; applying re-plans the same
 * bytes and refuses when the result differs (stale preview), and needs a verified CURRENT backup of
 * packs + cards and the database name.
 */
@Injectable()
export class AdminImportService {
  private readonly pending = new Map<string, Pending<unknown>>();

  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly backups: AdminBackupService,
  ) {}

  private sweep(): void {
    for (const [k, v] of this.pending) if (Date.now() - v.at > TTL_MS) this.pending.delete(k);
  }

  private take<P>(token: string, kind: Pending<P>['kind']): Pending<P> {
    this.sweep();
    const p = this.pending.get(token) as Pending<P> | undefined;
    if (!p || p.kind !== kind) throw new AdminRefusal('previewExpired', 'This preview expired — choose the file again');
    return p;
  }

  private contentFingerprint(preview: ImportPreview): string {
    return sha(JSON.stringify([preview.packs.map((r) => [r.name, r.status, r.changes]), preview.cards.map((r) => [r.cardId, r.status, r.changes])]));
  }

  async previewContent(game: GameKey, file: string, data: Uint8Array) {
    if (game === 'hues') throw new AdminRefusal('huesHasNoPacks', 'Hues and Cues has no card workbook');
    let plan;
    try {
      plan = await planContentImport(this.connection, [{ file, game, data }]);
    } catch (error) {
      throw new AdminRefusal('unreadableWorkbook', `Could not read this workbook: ${error instanceof Error ? error.message : String(error)}`, 400);
    }
    const preview = plan.workbooks[0]!.preview;
    const token = randomBytes(18).toString('base64url');
    this.sweep();
    this.pending.set(token, { kind: 'content', game, file, data, fingerprint: this.contentFingerprint(preview), preview, at: Date.now() });
    const errorRows = [...preview.packs.map((r) => ({ sheet: r.sheet, row: r.row, key: r.name, status: r.status, issues: r.issues })), ...preview.cards.map((r) => ({ sheet: r.sheet, row: r.row, key: r.cardId, status: r.status, issues: r.issues }))].filter((r) => r.status === 'error' || r.issues.length);
    const duplicates = preview.cards.filter((r) => r.issues.some((i) => /duplicate/i.test(i))).length;
    return {
      token,
      file,
      game,
      database: this.backups.database,
      sheets: { Packs: preview.summary.packs, ...preview.summary.sheets },
      totals: preview.summary.totals,
      untouchedExisting: preview.summary.untouchedExisting,
      updates: preview.packs.filter((r) => r.status === 'updated').length + preview.cards.filter((r) => r.status === 'updated').length,
      problems: errorRows.slice(0, 500),
      problemCount: errorRows.length,
      duplicates,
      skippedSheets: preview.skippedSheets,
      ignoredColumns: preview.ignoredColumns,
      renamedPacks: preview.renamedPacks,
      warnings: preview.warnings,
      errors: plan.errors,
      ready: plan.ready,
    };
  }

  async applyContent(opts: { token: string; confirmDatabase: string; allowUpdates: boolean; backupId?: string }) {
    const pending = this.take<ImportPreview>(opts.token, 'content');
    if (opts.confirmDatabase !== this.backups.database) throw new AdminRefusal('wrongDatabase', 'The confirmation does not name the connected database');
    const plan = await planContentImport(this.connection, [{ file: pending.file, game: pending.game, data: pending.data }]);
    if (!plan.ready) throw new AdminRefusal('notReady', 'The workbook has errors — fix them and preview again');
    if (this.contentFingerprint(plan.workbooks[0]!.preview) !== pending.fingerprint) throw new AdminRefusal('stalePreview', 'The database changed since the preview — preview again');
    await this.backups.requireCurrent(opts.backupId, ['packs', 'cards']);
    const result = await applyContentImport(this.connection, plan, { confirmDatabase: opts.confirmDatabase, allowUpdates: opts.allowUpdates });
    this.pending.delete(opts.token);
    return result;
  }

  async template(game: GameKey): Promise<Buffer> {
    if (game === 'hues') throw new AdminRefusal('huesHasNoPacks', 'Hues and Cues has no card workbook');
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Board Batikh';
    const packs = wb.addWorksheet('Packs');
    packs.addRow(['Pack', 'Game', 'Language', 'Style', 'Enabled', 'Credit', 'License']);
    packs.getRow(1).font = { bold: true };
    for (const s of TEMPLATE_SHEETS[game]) {
      const ws = wb.addWorksheet(s.sheet);
      ws.addRow(s.columns);
      ws.getRow(1).font = { bold: true };
      ws.columns.forEach((c) => (c.width = 22));
    }
    const legend = wb.addWorksheet('Credits & legend');
    [
      [`Board Batikh — ${GAME_DISPLAY_NAMES[game]} workbook template`],
      ['One workbook per game. Sheets: Packs · one sheet per card type · Credits & legend (this sheet is not imported).'],
      ['Packs: Pack = "<Game> - <Language> - <Style>" (e.g. CAH - English - Dark). Language: English / Arabic / Armenian. Enabled: yes/no.'],
      ['Cards are matched by Card ID within the game (e.g. EG-B001). Moving a card to another pack keeps its history.'],
      ['Blank cells never clear saved values. Cards missing from the file are never deleted.'],
      ['Tone: Family / General / Dark / Personal (EAY questions: Family / General / Dark; none for Sounds Fishy, Wavelength, help topics).'],
      ['Players: {player}, {player2}… · he/she switch: {player:he-form|she-form} · CAH black cards: ___ blanks (Pick = number of blanks).'],
      ['Arabic columns are for ENGLISH cards only; a blank Arabic column means the translation is pending.'],
    ].forEach((r) => legend.addRow(r));
    legend.getColumn(1).width = 140;
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ───────────── Arabic translations ─────────────

  async translationAudit() {
    const games = [];
    for (const g of TRANSLATION_GAMES) games.push(await auditGame(this.connection, g));
    return { database: this.backups.database, games };
  }

  /** One game's missing-translation workbook, built from the live database (read-only). */
  async translationWorkbook(game: GameKey) {
    if (!TRANSLATION_GAMES.includes(game)) throw new AdminRefusal('noTranslations', 'This game has no cards to translate');
    return buildTranslationWorkbook(this.connection, game, new Date());
  }

  private translationSummary(p: TranslationPreview) {
    return { game: p.game, totals: p.totals, ready: p.ready, problems: p.problems, rows: p.rows.filter((r) => r.status !== 'unchanged').slice(0, 500), updatesExisting: p.writes.filter((w) => w.updatesExisting).length, writes: p.writes.length };
  }

  async previewTranslations(game: GameKey | undefined, file: string, data: Uint8Array) {
    let preview: TranslationPreview;
    try {
      preview = await previewTranslationImport(this.connection, data, game);
    } catch (error) {
      throw new AdminRefusal('unreadableWorkbook', `Could not read this workbook: ${error instanceof Error ? error.message : String(error)}`, 400);
    }
    const token = randomBytes(18).toString('base64url');
    this.sweep();
    this.pending.set(token, { kind: 'translations', game: preview.game, file, data, fingerprint: preview.fingerprint, preview, at: Date.now() });
    return { token, file, database: this.backups.database, ...this.translationSummary(preview) };
  }

  async applyTranslations(opts: { token: string; confirmDatabase: string; allowUpdates: boolean; backupId?: string }) {
    const pending = this.take<TranslationPreview>(opts.token, 'translations');
    if (opts.confirmDatabase !== this.backups.database) throw new AdminRefusal('wrongDatabase', 'The confirmation does not name the connected database');
    const again = await previewTranslationImport(this.connection, pending.data, pending.game);
    if (again.fingerprint !== pending.fingerprint) throw new AdminRefusal('stalePreview', 'Cards changed since the preview — preview again');
    await this.backups.requireCurrent(opts.backupId, ['cards']);
    try {
      const result = await applyTranslationImport(this.connection, again, { confirmDatabase: opts.confirmDatabase, allowUpdates: opts.allowUpdates });
      this.pending.delete(opts.token);
      return result;
    } catch (error) {
      throw new AdminRefusal('refused', error instanceof Error ? error.message : String(error));
    }
  }
}
