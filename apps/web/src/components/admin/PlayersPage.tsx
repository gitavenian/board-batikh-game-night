'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminError, api } from '@/lib/admin-api';
import type { Overview } from './AdminApp';
import { Avatar, Counts, Drawer, Dialog, errText, Field, ResetPreview, ResetResult, SafeOperation, Switch, useToast } from './ui';
import { RESET_LABEL, type ResetKind } from './reset-kinds';
import s from './admin.module.css';

export interface PlayerRow {
  id: string;
  names: { en: string; ar: string | null; hy: string | null };
  pronoun: 'he' | 'she';
  color: string;
  photoUrl: string | null;
  active: boolean;
  isAdmin: boolean;
  wins: number;
  /** Sounds Fishy questions seen (what the per-player Seen reset removes). */
  seen: number;
  /** Owner-only Test Night Seen of the admin player (read-only here). */
  seenQuiplash?: number;
  seenWavelength?: number;
  asked: number;
  updatedAt: string;
}

/** Generic new-player palette (same list the server uses for brand-new players; never derived from profiles). */
const SWATCHES = ['#7FD3EA', '#B8A4E3', '#A6D96A', '#F6A96B', '#6FCDBE', '#E9A6C9', '#D8C26A', '#94B4F2'];
const FILTERS = ['all', 'active', 'hidden', 'admin'] as const;

export function PlayersPage({ overview }: { overview: Overview | null }) {
  const toast = useToast();
  const [rows, setRows] = useState<PlayerRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [editing, setEditing] = useState<PlayerRow | 'new' | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [names, setNames] = useState(false);

  const load = useCallback(() => {
    api
      .get<PlayerRow[]>('/admin/players')
      .then((r) => {
        setRows(r);
        setError(null);
      })
      .catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  const counts = useMemo(() => ({ all: rows?.length ?? 0, active: rows?.filter((r) => r.active).length ?? 0, hidden: rows?.filter((r) => !r.active).length ?? 0, admin: rows?.filter((r) => r.isAdmin).length ?? 0 }), [rows]);
  const shown = (rows ?? []).filter((r) => (filter === 'all' ? true : filter === 'active' ? r.active : filter === 'hidden' ? !r.active : r.isAdmin)).filter((r) => !q.trim() || [r.names.en, r.names.ar, r.names.hy].some((n) => n?.toLowerCase().includes(q.trim().toLowerCase())));

  const open = (p: PlayerRow | 'new') => {
    setEditing(p);
    setDrawerOpen(true);
  };

  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={s.title}>Players</h1>
          <p className={s.sub}>
            {counts.all} players · {counts.active} active · hidden players don&apos;t show on the join screen
          </p>
        </div>
        <div className={s.actions}>
          <input className={s.search} type="search" placeholder="Search players" aria-label="Search players" value={q} onChange={(e) => setQ(e.target.value)} />
          <button type="button" className={s.btn} onClick={() => setNames(true)}>
            Compare names with a backup
          </button>
          <button type="button" className={s.btnRed} onClick={() => open('new')}>
            + Add player
          </button>
        </div>
      </header>
      <div className={s.chips} role="group" aria-label="Filter players">
        {FILTERS.map((f) => (
          <button key={f} type="button" className={`${s.chip} ${filter === f ? s.chipOn : ''}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f[0]!.toUpperCase() + f.slice(1)} {counts[f]}
          </button>
        ))}
      </div>
      {error ? <p className={s.error}>{error}</p> : null}
      <div className={`${s.panel} ${s.tableWrap}`}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>Player</th>
              <th>Arabic</th>
              <th>Armenian</th>
              <th>Colour</th>
              <th>Wins</th>
              <th>Status</th>
              <th>
                <span className={s.sr}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows === null ? (
              <tr>
                <td colSpan={7} className={s.empty}>
                  Loading…
                </td>
              </tr>
            ) : shown.length === 0 ? (
              <tr>
                <td colSpan={7} className={s.empty}>
                  No players match.
                </td>
              </tr>
            ) : (
              shown.map((p) => (
                <tr key={p.id} className={editing !== 'new' && editing?.id === p.id && drawerOpen ? s.rowSel : ''}>
                  <td>
                    <div className={s.who}>
                      <Avatar name={p.names.en} color={p.color} photoUrl={p.photoUrl} size={40} />
                      <div>
                        <div className={s.whoName}>
                          {p.names.en} {p.isAdmin ? <span title="Admin player" aria-label="Admin player">★</span> : null}
                        </div>
                        <div className={s.whoSub}>{p.isAdmin ? `admin · ${p.pronoun}` : p.pronoun}</div>
                      </div>
                    </div>
                  </td>
                  <td className={s.rtl} style={{ textAlign: 'left' }}>
                    <span dir="rtl">{p.names.ar ?? '—'}</span>
                  </td>
                  <td className={s.hy}>{p.names.hy ?? '—'}</td>
                  <td>
                    <span className={s.swatch} style={{ background: p.color }} />
                    <span className={s.mono}>{p.color}</span>
                  </td>
                  <td style={{ fontWeight: 900 }}>{p.wins}</td>
                  <td>{p.active ? <span className={s.pillGreen}>Active</span> : <span className={s.pillGrey}>Hidden</span>}</td>
                  <td>
                    <button type="button" className={s.more} aria-label={`Edit ${p.names.en}`} onClick={() => open(p)}>
                      ···
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <PlayerDrawer
        open={drawerOpen}
        player={editing}
        live={editing && editing !== 'new' ? (rows?.find((r) => r.id === editing.id) ?? null) : null}
        nightOpen={!!overview?.night.open}
        onClose={() => setDrawerOpen(false)}
        onSaved={(msg) => {
          toast(msg);
          load();
        }}
      />
      <NamesRestore open={names} onClose={() => setNames(false)} onDone={load} />
    </>
  );
}

/** `live` = the same player in the freshly loaded list — the source of the Seen/Asked counters (ADM-01). */
type DrawerProps = { open: boolean; player: PlayerRow | 'new' | null; live: PlayerRow | null; nightOpen: boolean; onClose: () => void; onSaved: (msg: string) => void };
/** Remounted per opening so the form starts from the player's saved values. */
function PlayerDrawer(props: DrawerProps) {
  const [n, setN] = useState(0);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setN(n + 1);
  }
  return <PlayerDrawerBody key={n} {...props} />;
}

function PlayerDrawerBody({ open, player, live, nightOpen, onClose, onSaved }: DrawerProps) {
  const toast = useToast();
  const isNew = player === 'new';
  const base = player && player !== 'new' ? player : null;
  const [en, setEn] = useState(base?.names.en ?? '');
  const [ar, setAr] = useState(base?.names.ar ?? '');
  const [hy, setHy] = useState(base?.names.hy ?? '');
  const [pronoun, setPronoun] = useState<'he' | 'she'>(base?.pronoun ?? 'he');
  const [color, setColor] = useState(base?.color ?? SWATCHES[0]!);
  const [active, setActive] = useState(base?.active ?? true);
  const [isAdmin, setIsAdmin] = useState(base?.isAdmin ?? false);
  const [current, setCurrent] = useState<PlayerRow | null>(base);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [del, setDel] = useState(false);
  const [reset, setReset] = useState<ResetKind | null>(null);
  const [adminOffWarn, setAdminOffWarn] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const hexOk = /^#[0-9A-Fa-f]{6}$/.test(color);
  async function save() {
    if (!en.trim()) return setError('The English name is required');
    if (!hexOk) return setError('Colour must look like #RRGGBB');
    setBusy(true);
    setError(null);
    try {
      const names = { en: en.trim(), ar: ar.trim() || null, hy: hy.trim() || null };
      if (isNew) await api.post('/admin/players', { names, pronoun, color, active, isAdmin });
      else await api.patch(`/admin/players/${current!.id}`, { names, pronoun, color, active, isAdmin, expectedUpdatedAt: current!.updatedAt });
      onSaved(isNew ? `${names.en} added` : `${names.en} saved`);
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function upload(file: File) {
    if (!current) return;
    setUploading(true);
    setError(null);
    try {
      const p = await api.upload<PlayerRow>(`/admin/players/${current.id}/avatar`, file, { 'x-expected-updated-at': current.updatedAt });
      setCurrent(p);
      toast('Photo saved as a 512px WebP');
      onSaved(`${p.names.en}'s photo changed`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  // Counters always come from the server's latest list (re-read after every reset / save), never from the
  // snapshot taken when the drawer opened — a reset shows its new count at once, without Save or a reload (ADM-01).
  const counts = live ?? current;
  const name = en || current?.names.en || 'New player';
  const pron = pronoun === 'she' ? 'her' : 'him';
  return (
    <>
      <Drawer
        open={open}
        title={isNew ? 'Add player' : 'Edit player'}
        onClose={onClose}
        footer={
          <>
            {current ? (
              <button type="button" className={s.btnDanger} onClick={() => setDel(true)}>
                Delete player
              </button>
            ) : (
              <span />
            )}
            <span className={s.actions}>
              <button type="button" className={s.btn} onClick={onClose}>
                Cancel
              </button>
              <button type="button" className={s.btnRed} disabled={busy} onClick={save}>
                {busy ? 'Saving…' : 'Save'}
              </button>
            </span>
          </>
        }
      >
        <div className={s.row} style={{ alignItems: 'center', gap: 20 }}>
          <Avatar name={name} color={hexOk ? color : null} photoUrl={current?.photoUrl ?? null} size={104} />
          <div>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
            <button type="button" className={s.btn} disabled={!current || uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? 'Uploading…' : current?.photoUrl ? 'Change photo' : 'Upload photo'}
            </button>
            <p className={s.hint}>{current ? 'Saved as a 512px WebP (~40 KB). Original stays in your laptop folder.' : 'Save the player first, then add a photo.'}</p>
          </div>
        </div>
        <div className={s.grid3}>
          <Field label="English name *">
            <input className={`${s.input} ${!en.trim() && error ? s.inputBad : ''}`} value={en} maxLength={60} onChange={(e) => setEn(e.target.value)} />
          </Field>
          <Field label="Arabic">
            <input className={`${s.input} ${s.rtl}`} dir="rtl" value={ar} maxLength={60} onChange={(e) => setAr(e.target.value)} />
          </Field>
          <Field label="Armenian">
            <input className={`${s.input} ${s.hy}`} value={hy} maxLength={60} onChange={(e) => setHy(e.target.value)} />
          </Field>
        </div>
        <p className={s.hint} style={{ marginTop: -8 }}>
          Duplicate English names are allowed. Renaming keeps every past result (results follow the permanent player, not the name).
        </p>
        <div className={s.row} style={{ alignItems: 'flex-start', gap: 24 }}>
          <div>
            <span className={s.label}>Cards say</span>
            <div role="radiogroup" aria-label="Cards say he or she" style={{ display: 'flex' }}>
              {(['he', 'she'] as const).map((p, i) => (
                <button key={p} type="button" role="radio" aria-checked={pronoun === p} className={pronoun === p ? s.btnNavy : s.btn} style={{ borderRadius: i ? '0 12px 12px 0' : '12px 0 0 12px' }} onClick={() => setPronoun(p)}>
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div style={{ flex: 1 }}>
            <span className={s.label}>Colour</span>
            <div className={s.row} style={{ gap: 8, alignItems: 'center' }}>
              {SWATCHES.map((c) => (
                <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={color.toUpperCase() === c} onClick={() => setColor(c)} style={{ width: 30, height: 30, borderRadius: 8, border: color.toUpperCase() === c ? '3px solid #0E0F24' : '1.5px solid rgba(14,15,36,.25)', background: c, cursor: 'pointer' }} />
              ))}
              <input type="color" aria-label="Pick any colour" value={hexOk ? color : '#000000'} onChange={(e) => setColor(e.target.value.toUpperCase())} style={{ width: 36, height: 32, border: 0, background: 'none', cursor: 'pointer' }} />
              <input className={`${s.input} ${s.mono} ${!hexOk ? s.inputBad : ''}`} style={{ width: 110, minHeight: 34 }} aria-label="Colour hex" value={color} onChange={(e) => setColor(e.target.value.trim())} />
            </div>
          </div>
        </div>
        <div className={s.panel}>
          <div className={s.toggleRow}>
            <div>
              <div className={s.toggleTitle}>Active</div>
              <div className={s.hint}>Shown on the join screen</div>
            </div>
            <Switch on={active} label="Active" onChange={setActive} />
          </div>
          <div className={s.toggleRow}>
            <div>
              <div className={s.toggleTitle}>Admin player</div>
              <div className={s.hint}>Gets the Herd merge check on their phone · their Sounds Fishy Seen is protected. Not /admin access.</div>
            </div>
            <Switch
              on={isAdmin}
              label="Admin player"
              onChange={(v) => {
                setIsAdmin(v);
                setAdminOffWarn(!v && !!base?.isAdmin);
              }}
            />
          </div>
        </div>
        {adminOffWarn ? <p className={s.warn}>With no admin player, the protected Seen operations and the full reset stay unavailable until another player is made admin player.</p> : null}
        {current && counts ? (
          <div className={`${s.panel} ${s.panelPad}`} style={{ background: '#FBFAF7' }}>
            <h3 className={s.panelTitle}>Seen &amp; asked</h3>
            <div className={s.row} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span>
                Sounds Fishy questions seen · <span data-testid="count-seen">{counts.seen}</span>
              </span>
              <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={current.isAdmin || nightOpen || !counts.seen} title={current.isAdmin ? "The admin player's Seen is protected" : nightOpen ? 'A night is open' : undefined} onClick={() => setReset('seen')}>
                Reset
              </button>
            </div>
            <div className={s.row} style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
              <span>
                Enough About You asked about {pron} · <span data-testid="count-asked">{counts.asked}</span>
              </span>
              <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={nightOpen || !counts.asked} title={nightOpen ? 'A night is open' : undefined} onClick={() => setReset('asked')}>
                Reset
              </button>
            </div>
            {/* owner D5 2026-12-14: each game's Seen can be reset on its own (the admin player's stays protected) */}
            <div className={s.row} style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
              <span>
                Quiplash prompts seen · <span data-testid="count-seen-quiplash">{counts.seenQuiplash ?? 0}</span>
              </span>
              <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={current.isAdmin || nightOpen || !counts.seenQuiplash} title={current.isAdmin ? "The admin player's Seen is protected" : nightOpen ? 'A night is open' : undefined} onClick={() => setReset('seen-quiplash')}>
                Reset
              </button>
            </div>
            <div className={s.row} style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 10 }}>
              <span>
                Wavelength warm-ups seen · <span data-testid="count-seen-wavelength">{counts.seenWavelength ?? 0}</span>
              </span>
              <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={current.isAdmin || nightOpen || !counts.seenWavelength} title={current.isAdmin ? "The admin player's Seen is protected" : nightOpen ? 'A night is open' : undefined} onClick={() => setReset('seen-wavelength')}>
                Reset
              </button>
            </div>
            {current.isAdmin ? <p className={s.hint} style={{ marginTop: 10 }}>The admin player&apos;s Seen is protected — it is never reset.</p> : null}
          </div>
        ) : null}
        {error ? (
          <p className={s.error} role="alert">
            {error}
          </p>
        ) : null}
        {current ? <p className={s.hint}>Delete removes the profile, photo and Seen/Asked. Past wins stay in the nights history as &quot;Deleted player&quot;.</p> : null}
      </Drawer>
      {current ? (
        <>
          <SafeOperation
            open={del}
            title={`Delete ${current.names.en}?`}
            purpose="delete-player"
            confirmLabel="Type the database name"
            loadPreview={() => api.get(`/admin/players/${current.id}/delete-preview`)}
            renderPreview={(p: { counts: Record<string, number>; player: { name: string } }) => (
              <>
                <p>Permanent. These go:</p>
                <Counts items={[['profile', 1], ['photo', p.counts.photo ?? 0], ['Seen records', p.counts.seen ?? 0], ['Asked records', p.counts.asked ?? 0]]} />
                <p>These stay (shown as &quot;Deleted player&quot;):</p>
                <Counts items={[['nights played', p.counts.nightsKept ?? 0], ['wins', p.counts.winsKept ?? 0]]} />
                <DeleteName name={p.player.name} />
              </>
            )}
            actionLabel="Delete player"
            apply={(p, ctx) => api.post(`/admin/players/${current.id}/delete`, { fingerprint: p.fingerprint, backupId: ctx.backupId, confirmDatabase: ctx.confirmDatabase, confirmName: deleteNameRef.value })}
            renderResult={(r: { removed: Record<string, number> }) => <Counts items={Object.entries(r.removed)} />}
            onClose={() => setDel(false)}
            onDone={() => {
              onSaved(`${current.names.en} deleted`);
              onClose();
            }}
          />
          <SafeOperation
            open={reset !== null}
            title={reset === 'asked' ? `Reset Enough About You "asked about ${pron}"?` : reset ? `Reset ${current.names.en}'s ${RESET_LABEL[reset]}?` : ''}
            purpose={`reset-${reset ?? 'x'}`}
            loadPreview={() => api.get(`/admin/history/player/${current.id}/${reset}/preview`)}
            renderPreview={(p: { remove: number }) => <ResetPreview remove={p.remove} what={reset ? RESET_LABEL[reset] : ''} />}
            canApply={(p: { remove: number }) => p.remove > 0}
            actionLabel="Reset"
            apply={(p, ctx) => api.post(`/admin/history/player/${current.id}/${reset}/reset`, { fingerprint: p.fingerprint, backupId: ctx.backupId, confirmDatabase: ctx.confirmDatabase })}
            renderResult={(r: { removed: number }) => <ResetResult removed={r.removed} />}
            onClose={() => setReset(null)}
            onDone={() => onSaved('History reset')}
          />
        </>
      ) : null}
    </>
  );
}

/** Typed-name confirmation for deletion (kept in a module ref so SafeOperation's apply can read it). */
const deleteNameRef = { value: '' };
function DeleteName({ name }: { name: string }) {
  const [v, setV] = useState('');
  useEffect(() => {
    deleteNameRef.value = '';
  }, []);
  return (
    <label className={s.field} style={{ marginTop: 8 }}>
      <span className={s.label}>Type the English name to confirm: {name}</span>
      <input
        className={s.input}
        value={v}
        autoComplete="off"
        onChange={(e) => {
          setV(e.target.value);
          deleteNameRef.value = e.target.value;
        }}
      />
    </label>
  );
}

interface NameDiff {
  playerId: string;
  current: string;
  field: 'en' | 'ar' | 'hy';
  backup: string | null;
  now: string | null;
}
const FIELD_NAME = { en: 'English', ar: 'Arabic', hy: 'Armenian' } as const;

/** Read-only comparison with a verified backup; restores ONLY the ticked name fields. */
function NamesRestore({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  return (
    <Dialog open={open} title="Compare names with a backup" onClose={onClose}>
      <NamesRestoreBody onClose={onClose} onDone={onDone} />
    </Dialog>
  );
}

function NamesRestoreBody({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [backups, setBackups] = useState<{ id: string; createdAt: string | null }[] | null>(null);
  const [backup, setBackup] = useState('');
  const [cmp, setCmp] = useState<{ diffs: NameDiff[]; fingerprint: string } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get<{ id: string; createdAt: string | null }[]>('/admin/players/name-backups')
      .then((b) => {
        setBackups(b);
        setBackup(b[0]?.id ?? '');
      })
      .catch((e) => setMsg({ error: errText(e) }));
  }, []);

  async function compare() {
    setBusy(true);
    setMsg({});
    try {
      setCmp(await api.get(`/admin/players/names-compare?backup=${encodeURIComponent(backup)}`));
      setPicked(new Set());
    } catch (e) {
      setMsg({ error: errText(e) });
    } finally {
      setBusy(false);
    }
  }
  async function restore() {
    if (!cmp) return;
    setBusy(true);
    try {
      const fields = [...picked].map((k) => ({ playerId: k.split(':')[0]!, field: k.split(':')[1] as 'en' | 'ar' | 'hy' }));
      const r = await api.post<{ restored: number }>('/admin/players/names-restore', { backup, fingerprint: cmp.fingerprint, fields });
      setMsg({ ok: `${r.restored} name field(s) restored` });
      onDone();
      setCmp(await api.get(`/admin/players/names-compare?backup=${encodeURIComponent(backup)}`));
      setPicked(new Set());
    } catch (e) {
      setMsg({ error: e instanceof AdminError ? e.message : errText(e) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p className={s.hint}>Read-only comparison by permanent player ID. Only the fields you tick are restored — nothing else changes.</p>
      <div className={s.row} style={{ marginTop: 12 }}>
        <select className={s.select} style={{ flex: 1 }} value={backup} onChange={(e) => setBackup(e.target.value)} aria-label="Backup">
          {(backups ?? []).map((b) => (
            <option key={b.id} value={b.id}>
              {b.id}
              {b.createdAt ? ` · ${new Date(b.createdAt).toLocaleString('en-GB')}` : ''}
            </option>
          ))}
        </select>
        <button type="button" className={s.btnNavy} disabled={!backup || busy} onClick={compare}>
          Compare
        </button>
      </div>
      {backups && !backups.length ? <p className={s.warn}>No backups with players found in the backup folder.</p> : null}
      {cmp ? (
        cmp.diffs.length === 0 ? (
          <p className={s.ok}>All names match this backup.</p>
        ) : (
          <table className={s.table} style={{ marginTop: 12 }}>
            <thead>
              <tr>
                <th>Restore</th>
                <th>Player</th>
                <th>Field</th>
                <th>Backup</th>
                <th>Now</th>
              </tr>
            </thead>
            <tbody>
              {cmp.diffs.map((d) => {
                const k = `${d.playerId}:${d.field}`;
                return (
                  <tr key={k}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Restore ${FIELD_NAME[d.field]} name of ${d.current}`}
                        checked={picked.has(k)}
                        onChange={(e) =>
                          setPicked((p) => {
                            const n = new Set(p);
                            if (e.target.checked) n.add(k);
                            else n.delete(k);
                            return n;
                          })
                        }
                      />
                    </td>
                    <td>{d.current}</td>
                    <td>{FIELD_NAME[d.field]}</td>
                    <td dir="auto">{d.backup ?? '—'}</td>
                    <td dir="auto">{d.now ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )
      ) : null}
      {msg.error ? <p className={s.error}>{msg.error}</p> : null}
      {msg.ok ? <p className={s.ok}>{msg.ok}</p> : null}
      <div className={s.drawerFoot}>
        <button type="button" className={s.btn} onClick={onClose} data-autofocus>
          Close
        </button>
        <button type="button" className={s.btnRed} disabled={!picked.size || busy} onClick={restore}>
          Restore {picked.size || ''} selected
        </button>
      </div>
    </>
  );
}
