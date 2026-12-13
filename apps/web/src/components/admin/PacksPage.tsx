'use client';

import { GAME_DISPLAY_NAMES, GAME_KEYS, type GameKey } from '@board-batikh/shared';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/admin-api';
import { CardsView } from './CardsView';
import { MemePhotos } from './MemePhotos';
import { Drawer, errText, Field, Switch, useToast } from './ui';
import s from './admin.module.css';

export interface PackRow {
  id: string;
  game: GameKey;
  kind: 'cards' | 'photos';
  language: 'en' | 'ar' | 'hy' | null;
  style: string;
  name: string;
  credit: string | null;
  license: string | null;
  enabled: boolean;
  cards: number;
  cardsOn: number;
  tones: string[];
  types: string[];
  updatedAt: string;
}
export const LANG_NAME = { en: 'English', ar: 'Arabic', hy: 'Armenian' } as const;
const TONE_NAME: Record<string, string> = { family: 'Family', general: 'General', dark: 'Dark', personal: 'Personal' };

export function PacksPage({ onImport }: { onImport: () => void }) {
  const toast = useToast();
  const [game, setGame] = useState<GameKey>('cah');
  const [summary, setSummary] = useState<{ game: GameKey; packs: number; cards: number }[]>([]);
  const [packs, setPacks] = useState<PackRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openPack, setOpenPack] = useState<PackRow | null>(null);
  const [edit, setEdit] = useState<PackRow | 'new' | null>(null);
  const [drawer, setDrawer] = useState(false);

  const load = useCallback(() => {
    api.get<typeof summary>('/admin/content/summary').then(setSummary).catch(() => undefined);
    if (game === 'hues') return;
    api
      .get<PackRow[]>(`/admin/content/packs?game=${game}`)
      .then((p) => {
        setPacks(p);
        setError(null);
      })
      .catch((e) => setError(errText(e)));
  }, [game]);
  useEffect(load, [load]);

  async function toggle(p: PackRow, on: boolean) {
    try {
      await api.patch(`/admin/content/packs/${p.id}`, { enabled: on, expectedUpdatedAt: p.updatedAt });
      toast(`${p.name} ${on ? 'on' : 'off'}`);
      load();
    } catch (e) {
      toast(errText(e), true);
    }
  }

  if (openPack) {
    return openPack.kind === 'photos' ? (
      <MemePhotos which={/personal/i.test(openPack.name) ? 'personal' : 'general'} onBack={() => (setOpenPack(null), load())} />
    ) : (
      <CardsView pack={openPack} onBack={() => (setOpenPack(null), load())} />
    );
  }

  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={s.title}>Packs &amp; cards</h1>
          <p className={s.sub}>A pack = one game + one language + one style. Off = kept but never used.</p>
        </div>
        <div className={s.actions}>
          <button type="button" className={s.btn} onClick={onImport}>
            Import Excel
          </button>
          <button
            type="button"
            className={s.btnRed}
            disabled={game === 'hues'}
            onClick={() => {
              setEdit('new');
              setDrawer(true);
            }}
          >
            + New pack
          </button>
        </div>
      </header>
      <div className={s.tabs} role="tablist" aria-label="Games">
        {GAME_KEYS.map((g) => (
          <button key={g} type="button" role="tab" aria-selected={game === g} className={`${s.tab} ${game === g ? s.tabOn : ''}`} onClick={() => g !== game && (setGame(g), setPacks(null))}>
            {GAME_DISPLAY_NAMES[g]}
            <span>{summary.find((x) => x.game === g)?.packs ?? 0}</span>
          </button>
        ))}
      </div>
      {error ? <p className={s.error}>{error}</p> : null}
      {game === 'hues' ? (
        <div className={`${s.panel} ${s.empty}`}>Hues and Cues uses its colour board — it has no card packs.</div>
      ) : (
        <div className={`${s.panel} ${s.tableWrap}`}>
          <table className={s.table}>
            <thead>
              <tr>
                <th>Pack</th>
                <th>Language</th>
                <th>Tones</th>
                <th>Cards</th>
                <th>Credit</th>
                <th>Licence</th>
                <th>On</th>
                <th>
                  <span className={s.sr}>Edit</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {packs === null ? (
                <tr>
                  <td colSpan={8} className={s.empty}>
                    Loading…
                  </td>
                </tr>
              ) : packs.length === 0 ? (
                <tr>
                  <td colSpan={8} className={s.empty}>
                    No packs yet.
                  </td>
                </tr>
              ) : (
                packs.map((p) => (
                  <tr key={p.id} className={p.enabled ? '' : s.rowOff}>
                    <td>
                      <button type="button" className={s.btnGhost} style={{ padding: 0, minHeight: 0, fontWeight: 900 }} onClick={() => setOpenPack(p)}>
                        {p.name}
                      </button>
                    </td>
                    <td>{p.kind === 'photos' ? 'Photos' : p.language ? LANG_NAME[p.language] : '—'}</td>
                    <td style={{ color: '#5F6378' }}>{p.tones.length ? p.tones.map((t) => TONE_NAME[t]).join(' · ') : '—'}</td>
                    <td style={{ fontWeight: 900 }}>
                      {p.cards}
                      {p.cardsOn !== p.cards ? <span className={s.hint}> ({p.cards - p.cardsOn} off)</span> : null}
                    </td>
                    <td style={{ color: '#5F6378', maxWidth: 220 }}>{p.credit ?? '—'}</td>
                    <td style={{ color: '#5F6378' }}>{p.license ?? '—'}</td>
                    <td>
                      <Switch on={p.enabled} label={`${p.name} on`} onChange={(v) => void toggle(p, v)} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className={s.more}
                        aria-label={`Edit ${p.name}`}
                        onClick={() => {
                          setEdit(p);
                          setDrawer(true);
                        }}
                      >
                        ···
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
      <p className={s.hint} style={{ marginTop: 14 }}>
        Credit and licence are shown here only; the Classic CAH credit line appears on that game&apos;s intro when the pack is chosen. Click a pack to open its cards.
      </p>
      <PackDrawer open={drawer} game={game} pack={edit} onClose={() => setDrawer(false)} onSaved={(m) => (toast(m), load())} />
    </>
  );
}

type DrawerProps = { open: boolean; game: GameKey; pack: PackRow | 'new' | null; onClose: () => void; onSaved: (m: string) => void };
/** Remounted per opening (fresh form state). */
function PackDrawer(props: DrawerProps) {
  const [n, setN] = useState(0);
  const [wasOpen, setWasOpen] = useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setN(n + 1);
  }
  return <PackDrawerBody key={n} {...props} />;
}

function PackDrawerBody({ open, game, pack, onClose, onSaved }: DrawerProps) {
  const isNew = pack === 'new';
  const base = pack && pack !== 'new' ? pack : null;
  const [language, setLanguage] = useState<'en' | 'ar' | 'hy'>(base?.language ?? 'en');
  const [style, setStyle] = useState(base?.style ?? '');
  const [typedName, setName] = useState(base?.name ?? '');
  const [nameTouched, setNameTouched] = useState(!!base);
  const [credit, setCredit] = useState(base?.credit ?? '');
  const [license, setLicense] = useState(base?.license ?? '');
  const [enabled, setEnabled] = useState(base?.enabled ?? false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const short = { cah: 'CAH', meme: 'Meme', quiplash: 'Quiplash', herd: 'Herd', fishy: 'Sounds Fishy', wavelength: 'Wavelength', eay: 'EAY', hues: 'Hues' }[game];

  const name = isNew && !nameTouched ? (style ? `${short} - ${LANG_NAME[language]} - ${style}` : '') : typedName;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      if (isNew) await api.post('/admin/content/packs', { game, kind: 'cards', language, style: style.trim(), name: name.trim(), credit: credit.trim() || null, license: license.trim() || null, enabled });
      else await api.patch(`/admin/content/packs/${base!.id}`, { style: style.trim(), name: name.trim(), credit: credit.trim() || null, license: license.trim() || null, enabled, expectedUpdatedAt: base!.updatedAt });
      onSaved(isNew ? 'Pack created' : 'Pack saved');
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!base) return;
    if (!window.confirm(`Delete the empty pack "${base.name}"?`)) return;
    setBusy(true);
    try {
      await api.del(`/admin/content/packs/${base.id}`);
      onSaved('Pack deleted');
      onClose();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={open}
      title={isNew ? 'New pack' : 'Edit pack'}
      onClose={onClose}
      footer={
        <>
          {base ? (
            <button type="button" className={s.btnDanger} disabled={busy || base.cards > 0} title={base.cards ? 'Only empty packs can be deleted — turn it Off instead' : undefined} onClick={remove}>
              Delete pack
            </button>
          ) : (
            <span />
          )}
          <span className={s.actions}>
            <button type="button" className={s.btn} onClick={onClose}>
              Cancel
            </button>
            <button type="button" className={s.btnRed} disabled={busy || !style.trim() || name.trim().length < 3} onClick={save}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </span>
        </>
      }
    >
      <p className={s.hint}>{GAME_DISPLAY_NAMES[game]} · game and language are part of the pack&apos;s identity and can&apos;t change later.</p>
      <div className={s.grid2}>
        <Field label="Language">
          <select className={s.select} value={language} disabled={!isNew || base?.kind === 'photos'} onChange={(e) => setLanguage(e.target.value as 'en')}>
            {(game === 'quiplash' ? (['en', 'ar'] as const) : (['en', 'ar', 'hy'] as const)).map((l) => (
              <option key={l} value={l}>
                {LANG_NAME[l]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Style">
          <input className={s.input} value={style} maxLength={40} placeholder="General / Dark / Local / Personal / All tones" onChange={(e) => setStyle(e.target.value)} />
        </Field>
      </div>
      <Field label="Pack name" hint="Game - Language - Style, e.g. CAH - English - Dark">
        <input
          className={s.input}
          value={name}
          maxLength={80}
          onChange={(e) => {
            setName(e.target.value);
            setNameTouched(true);
          }}
        />
      </Field>
      <div className={s.grid2}>
        <Field label="Credit">
          <input className={s.input} value={credit} maxLength={200} onChange={(e) => setCredit(e.target.value)} />
        </Field>
        <Field label="Licence">
          <input className={s.input} value={license} maxLength={120} onChange={(e) => setLicense(e.target.value)} />
        </Field>
      </div>
      <div className={s.panel}>
        <div className={s.toggleRow}>
          <div>
            <div className={s.toggleTitle}>On</div>
            <div className={s.hint}>Off = kept but never used in games</div>
          </div>
          <Switch on={enabled} label="Pack on" onChange={setEnabled} />
        </div>
      </div>
      {error ? (
        <p className={s.error} role="alert">
          {error}
        </p>
      ) : null}
    </Drawer>
  );
}
