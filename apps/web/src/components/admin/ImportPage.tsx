'use client';

import { GAME_DISPLAY_NAMES, type GameKey } from '@board-batikh/shared';
import { useEffect, useRef, useState } from 'react';
import { api, download } from '@/lib/admin-api';
import type { Overview } from './AdminApp';
import { Counts, errText, Icons, SafeOperation, useToast } from './ui';
import s from './admin.module.css';

const CARD_GAMES: GameKey[] = ['cah', 'meme', 'quiplash', 'herd', 'fishy', 'wavelength', 'eay'];
const FILE_NAMES: Record<string, string> = { cah: 'CAH', meme: 'Meme', quiplash: 'Quiplash', herd: 'Herd', fishy: 'SoundsFishy', wavelength: 'Wavelength', eay: 'EAY' };
type Sheet = { new: number; updated: number; unchanged: number; errors: number };
interface ContentPreview {
  token: string;
  file: string;
  game: GameKey;
  database: string;
  sheets: Record<string, Sheet>;
  totals: Sheet;
  untouchedExisting: number;
  updates: number;
  problems: { sheet: string; row: number; key: string; status: string; issues: string[] }[];
  problemCount: number;
  duplicates: number;
  skippedSheets: { sheet: string; rows: number }[];
  ignoredColumns: { sheet: string; columns: string[] }[];
  renamedPacks: { from: string; to: string }[];
  warnings: string[];
  errors: string[];
  ready: boolean;
}
interface Audit {
  game: GameKey;
  englishCards: number;
  complete: number;
  none: number;
  partial: number;
  invalid: number;
  fieldsTotal: number;
  fieldsMissing: number;
  fieldsInvalid: number;
  fieldsNeedingWork: number;
  exceptions: { nativeArabicCards: number; armenianCards: number; memePhotos: number };
}
interface TrPreview {
  token: string;
  file: string;
  database: string;
  game: GameKey;
  totals: { rows: number; newFields: number; updatedFields: number; unchangedFields: number; stillMissing: number; errors: number; staleRows: number };
  ready: boolean;
  problems: string[];
  rows: { row: number; cardId: string; status: string; issues: string[] }[];
  updatesExisting: number;
  writes: number;
}

export function ImportPage({ overview }: { overview: Overview | null }) {
  const [tab, setTab] = useState<'cards' | 'translations'>('cards');
  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={s.title}>Excel import</h1>
          <p className={s.sub}>One Excel file per game: Packs · one sheet per card type · Credits &amp; legend. Nothing is written before you confirm.</p>
        </div>
      </header>
      <div className={s.tabs} role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'cards'} className={`${s.tab} ${tab === 'cards' ? s.tabOn : ''}`} onClick={() => setTab('cards')}>
          Card workbooks
        </button>
        <button type="button" role="tab" aria-selected={tab === 'translations'} className={`${s.tab} ${tab === 'translations' ? s.tabOn : ''}`} onClick={() => setTab('translations')}>
          Arabic translations
        </button>
      </div>
      {tab === 'cards' ? <CardImport overview={overview} /> : <TranslationImport />}
    </>
  );
}

function CardImport({ overview }: { overview: Overview | null }) {
  const toast = useToast();
  const [game, setGame] = useState<GameKey>('cah');
  const [preview, setPreview] = useState<ContentPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [allowUpdates, setAllowUpdates] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [imported, setImported] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function choose(file: File) {
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      setPreview(await api.upload<ContentPreview>(`/admin/import/content/${game}/preview`, file));
      setCheckedAt(Date.now());
      setAllowUpdates(false);
      setImported(false);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }
  const changes = preview ? preview.totals.new + (allowUpdates ? preview.totals.updated : 0) : 0;
  return (
    <div className={s.stack}>
      <div className={`${s.panel} ${s.panelPad}`}>
        <div className={s.row} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <div className={s.row} style={{ alignItems: 'center' }}>
            <select className={s.select} value={game} aria-label="Game" onChange={(e) => (setGame(e.target.value as GameKey), setPreview(null))}>
              {CARD_GAMES.map((g) => (
                <option key={g} value={g}>
                  {GAME_DISPLAY_NAMES[g]}
                </option>
              ))}
            </select>
            <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => e.target.files?.[0] && void choose(e.target.files[0])} />
            <button type="button" className={s.btnNavy} disabled={busy} onClick={() => fileRef.current?.click()}>
              {busy ? 'Reading…' : preview ? 'Choose another file' : 'Choose Excel file'}
            </button>
          </div>
          <button type="button" className={s.btn} onClick={() => void download(`/admin/import/template/${game}`, `Board-Batikh-${FILE_NAMES[game]}-template.xlsx`).catch((e) => toast(errText(e), true))}>
            <Icons.download /> Download template
          </button>
        </div>
        {preview ? (
          <p className={s.hint} style={{ marginTop: 12 }}>
            <b>{preview.file}</b> · {Object.keys(preview.sheets).length} sheets read · matched by card ID · checked {checkedAt ? new Date(checkedAt).toLocaleTimeString('en-GB') : ''} · {preview.untouchedExisting} existing cards not in the file stay unchanged
          </p>
        ) : (
          <p className={s.hint} style={{ marginTop: 12 }}>
            .xlsx only (CSV isn&apos;t part of the approved workbook format). The preview is read-only.
          </p>
        )}
        {error ? <p className={s.error}>{error}</p> : null}
      </div>
      {preview ? (
        <>
          <div className={`${s.panel} ${s.panelPad}`}>
            <h2 className={s.panelTitle}>What will change</h2>
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Sheet</th>
                  <th>New</th>
                  <th>Updated</th>
                  <th>Unchanged</th>
                  <th>Errors</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(preview.sheets).map(([name, sh]) => (
                  <tr key={name}>
                    <td style={{ fontWeight: 900 }}>{name}</td>
                    <td>{sh.new ? <span className={s.pillGreen}>+{sh.new}</span> : 0}</td>
                    <td>{sh.updated ? <span className={s.pillBlue}>{sh.updated} updated</span> : 0}</td>
                    <td>{sh.unchanged}</td>
                    <td>{sh.errors ? <span className={s.pillRed}>{sh.errors} errors</span> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {preview.skippedSheets.length ? <p className={s.hint}>Not imported: {preview.skippedSheets.map((x) => `${x.sheet} (${x.rows} rows)`).join(', ')}</p> : null}
            {preview.ignoredColumns.length ? <p className={s.hint}>Ignored columns: {preview.ignoredColumns.map((x) => `${x.sheet}: ${x.columns.join(', ')}`).join(' · ')}</p> : null}
            {preview.renamedPacks.length ? <p className={s.hint}>Pack names normalised: {preview.renamedPacks.map((r) => `${r.from} → ${r.to}`).join(' · ')}</p> : null}
            {preview.warnings.map((w) => (
              <p key={w} className={s.warn}>
                {w}
              </p>
            ))}
          </div>
          {preview.problemCount ? (
            <div className={`${s.panel} ${s.panelPad}`}>
              <h2 className={s.panelTitle}>
                {preview.problemCount} row(s) need fixing{preview.duplicates ? ` · ${preview.duplicates} duplicate card ID(s)` : ''} — fix the file and choose it again
              </h2>
              <table className={s.table}>
                <tbody>
                  {preview.problems.map((p) => (
                    <tr key={`${p.sheet}:${p.row}:${p.key}`}>
                      <td className={s.mono}>
                        {p.sheet} row {p.row}
                      </td>
                      <td className={s.mono}>{p.key}</td>
                      <td>{p.issues.join(' · ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {preview.errors.map((e) => (
            <p key={e} className={s.error}>
              {e}
            </p>
          ))}
          <div className={s.row} style={{ justifyContent: 'flex-end', alignItems: 'center' }}>
            {preview.updates ? (
              <label style={{ fontWeight: 800, display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={allowUpdates} onChange={(e) => setAllowUpdates(e.target.checked)} /> Also update {preview.updates} existing record(s)
              </label>
            ) : null}
            <span className={s.hint} style={{ margin: 0 }}>
              New English cards stay &quot;translation pending&quot; (no auto-translate yet).
            </span>
            <button type="button" className={s.btn} onClick={() => setPreview(null)}>
              Cancel
            </button>
            <button type="button" className={s.btnRed} disabled={!preview.ready || !changes} onClick={() => setConfirm(true)}>
              Import {changes} change(s)
            </button>
          </div>
          <SafeOperation
            open={confirm}
            title={`Import ${preview.file}?`}
            purpose={`import-${game}`}
            loadPreview={() => Promise.resolve({ ok: preview.ready, fingerprint: preview.token, database: preview.database })}
            renderPreview={() => <Counts items={[['new', preview.totals.new], ['updated', allowUpdates ? preview.totals.updated : 0], ['unchanged', preview.totals.unchanged]]} />}
            actionLabel="Import"
            apply={(_, ctx) => api.post('/admin/import/content/apply', { token: preview.token, confirmDatabase: ctx.confirmDatabase, allowUpdates, backupId: ctx.backupId })}
            renderResult={(r: { packs: Record<string, number>; cards: Record<string, number>; skippedUpdates: string[] }) => (
              <Counts items={[['packs created', r.packs.created ?? 0], ['cards created', r.cards.created ?? 0], ['cards updated', r.cards.updated ?? 0], ['skipped updates', r.skippedUpdates.length]]} />
            )}
            onClose={() => {
              setConfirm(false);
              if (imported) setPreview(null); // the result was shown in the dialog first
            }}
            onDone={() => setImported(true)}
          />
        </>
      ) : null}
      {overview?.database.kind === 'real' ? <p className={s.warn}>You are on the real database. Imports change real content — preview carefully.</p> : null}
    </div>
  );
}

function TranslationImport() {
  const toast = useToast();
  const [audit, setAudit] = useState<Audit[] | null>(null);
  const [preview, setPreview] = useState<TrPreview | null>(null);
  const [allowUpdates, setAllowUpdates] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [trDone, setTrDone] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const loadAudit = () =>
    api
      .get<{ games: Audit[] }>('/admin/import/translations/audit')
      .then((a) => setAudit(a.games))
      .catch((e) => setError(errText(e)));
  useEffect(() => void loadAudit(), []);

  async function choose(file: File) {
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      setPreview(await api.upload<TrPreview>('/admin/import/translations/preview', file));
      setAllowUpdates(false);
      setTrDone(false);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }
  return (
    <div className={s.stack}>
      <div className={`${s.panel} ${s.panelPad}`}>
        <h2 className={s.panelTitle}>Arabic coverage of English cards</h2>
        <p className={s.hint}>Arabic and Armenian packs are native (no translation). Meme photos have no text. Automatic translation isn&apos;t set up — translations come from these workbooks or the card editor.</p>
        <table className={s.table} style={{ marginTop: 10 }}>
          <thead>
            <tr>
              <th>Game</th>
              <th>English cards</th>
              <th>Complete</th>
              <th>No Arabic</th>
              <th>Partial</th>
              <th>Invalid</th>
              <th>Fields to do</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(audit ?? []).map((a) => (
              <tr key={a.game}>
                <td style={{ fontWeight: 900 }}>{GAME_DISPLAY_NAMES[a.game]}</td>
                <td>{a.englishCards}</td>
                <td>{a.complete ? <span className={s.pillGreen}>{a.complete}</span> : 0}</td>
                <td>{a.none ? <span className={s.pillGold}>{a.none}</span> : 0}</td>
                <td>{a.partial}</td>
                <td>{a.invalid ? <span className={s.pillRed}>{a.invalid}</span> : 0}</td>
                <td>
                  {a.fieldsNeedingWork} of {a.fieldsTotal}
                </td>
                <td>
                  <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={!a.fieldsNeedingWork} onClick={() => void download(`/admin/import/translations/workbook/${a.game}`, `Board-Batikh-Arabic-Translations-${FILE_NAMES[a.game]}.xlsx`).catch((e) => toast(errText(e), true))}>
                    <Icons.download /> Workbook
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={`${s.panel} ${s.panelPad}`}>
        <h2 className={s.panelTitle}>Bring back a completed workbook</h2>
        <p className={s.hint}>Only Arabic fields are written; cards, IDs, packs and restrictions never change. Rows whose English changed since the export are refused (stale).</p>
        <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && void choose(e.target.files[0])} />
        <button type="button" className={s.btnNavy} style={{ marginTop: 10 }} disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? 'Checking…' : 'Choose translation workbook'}
        </button>
        {error ? <p className={s.error}>{error}</p> : null}
        {preview ? (
          <>
            <p className={s.hint} style={{ marginTop: 12 }}>
              <b>{preview.file}</b> · {GAME_DISPLAY_NAMES[preview.game]}
            </p>
            <Counts items={[['rows', preview.totals.rows], ['new translations', preview.totals.newFields], ['changed translations', preview.totals.updatedFields], ['unchanged', preview.totals.unchangedFields], ['still missing', preview.totals.stillMissing], ['errors', preview.totals.errors], ['stale rows', preview.totals.staleRows]]} />
            {preview.problems.map((p) => (
              <p key={p} className={s.error}>
                {p}
              </p>
            ))}
            {preview.rows.filter((r) => r.issues.length).length ? (
              <table className={s.table}>
                <tbody>
                  {preview.rows
                    .filter((r) => r.issues.length)
                    .map((r) => (
                      <tr key={r.row}>
                        <td className={s.mono}>row {r.row}</td>
                        <td className={s.mono}>{r.cardId}</td>
                        <td>{r.issues.join(' · ')}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            ) : null}
            <div className={s.row} style={{ justifyContent: 'flex-end', alignItems: 'center', marginTop: 12 }}>
              {preview.updatesExisting ? (
                <label style={{ fontWeight: 800, display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input type="checkbox" checked={allowUpdates} onChange={(e) => setAllowUpdates(e.target.checked)} /> Replace {preview.updatesExisting} existing valid translation(s)
                </label>
              ) : null}
              <button type="button" className={s.btnRed} disabled={!preview.ready || !preview.writes} onClick={() => setConfirm(true)}>
                Import translations
              </button>
            </div>
            <SafeOperation
              open={confirm}
              title="Import Arabic translations?"
              purpose="import-translations"
              loadPreview={() => Promise.resolve({ ok: preview.ready, fingerprint: preview.token, database: preview.database })}
              renderPreview={() => <Counts items={[['cards to write', preview.writes - (allowUpdates ? 0 : preview.updatesExisting)], ['existing kept', allowUpdates ? 0 : preview.updatesExisting]]} />}
              actionLabel="Import"
              apply={(_, ctx) => api.post('/admin/import/translations/apply', { token: preview.token, confirmDatabase: ctx.confirmDatabase, allowUpdates, backupId: ctx.backupId })}
              renderResult={(r: { written: number; skippedUpdates: number }) => <Counts items={[['cards updated', r.written], ['skipped (existing)', r.skippedUpdates]]} />}
              onClose={() => {
                setConfirm(false);
                if (trDone) setPreview(null);
              }}
              onDone={() => {
                setTrDone(true);
                void loadAudit();
              }}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}
