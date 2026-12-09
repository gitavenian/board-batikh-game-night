'use client';

import type { GameKey } from '@board-batikh/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/admin-api';
import { photoSrc } from '@/lib/photo';
import { Avatar, errText, useToast } from './ui';
import s from './admin.module.css';

type SettingSpec = { kind: 'int'; default: number; min: number; max: number } | { kind: 'seconds'; default: number | 'noLimit'; min: number; max: number; allowNoLimit: boolean } | { kind: 'bool'; default: boolean } | { kind: 'enum'; default: string; options: string[] };
interface GamesOverview {
  games: { key: GameKey; name: string; stickerUrl: string | null; gamesWon: number; settings: Record<string, SettingSpec> | null; updatedAt: string }[];
  champion: { stickerUrl: string | null };
  repetition: { avoidPlaythroughs: number; min: number; max: number; default: number; updatedAt: string };
  collections: { player: { id: string; name: string; color: string | null; photoUrl: string | null }; wins: number; stickers: { gameKey: GameKey; count: number }[] }[];
}

function Sticker({ url, size = 110, alt = '' }: { url: string | null; size?: number; alt?: string }) {
  const src = photoSrc(url);
  // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image
  return src ? <img src={src} alt={alt} className={s.sticker} style={{ width: size, height: size }} /> : <span className={s.stickerEmpty} style={{ width: size, height: size }} aria-label="No sticker yet">—</span>;
}

const describe = (spec: SettingSpec) =>
  spec.kind === 'bool' ? (spec.default ? 'on' : 'off') : spec.kind === 'enum' ? `${spec.default}` : spec.kind === 'seconds' ? `${spec.default === 'noLimit' ? 'no limit' : `${spec.default}s`} (${spec.min}–${spec.max}s${spec.allowNoLimit ? ', or no limit' : ''})` : `${spec.default} (${spec.min}–${spec.max})`;

/**
 * Games & stickers (boards screens/admin/Games): one sticker per game — changing it changes every
 * past win; Night champion sticker; per-player sticker collections; the global card-repetition
 * setting (owner 2026-12-09). Each game's setup defaults appear once that game's module exists.
 */
export function GamesPage() {
  const toast = useToast();
  const [data, setData] = useState<GamesOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [rep, setRep] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef<GameKey | 'champion' | null>(null);

  const load = useCallback(() => {
    api
      .get<GamesOverview>('/admin/games')
      .then((d) => {
        setData(d);
        setRep(d.repetition.avoidPlaythroughs);
      })
      .catch((e) => setError(errText(e)));
  }, []);
  useEffect(load, [load]);

  async function upload(file: File) {
    const t = target.current;
    if (!t) return;
    setBusy(t);
    try {
      setData(await api.upload<GamesOverview>(t === 'champion' ? '/admin/games/champion/sticker' : `/admin/games/${t}/sticker`, file));
      toast('Sticker changed — every past win shows the new design');
    } catch (e) {
      toast(errText(e), true);
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }
  async function saveRep() {
    if (!data || rep === null) return;
    try {
      setData(await api.patch<GamesOverview>('/admin/games/repetition', { avoidPlaythroughs: rep, expectedUpdatedAt: data.repetition.updatedAt }));
      toast('Card repetition saved');
    } catch (e) {
      toast(errText(e), true);
    }
  }
  const pick = (t: GameKey | 'champion') => {
    target.current = t;
    fileRef.current?.click();
  };
  const stickerOf = (k: GameKey) => data?.games.find((g) => g.key === k)?.stickerUrl ?? null;

  return (
    <>
      <header className={s.head}>
        <div>
          <h1 className={s.title}>Games &amp; stickers</h1>
          <p className={s.sub}>One sticker per game · changing it updates every past win</p>
        </div>
      </header>
      <input ref={fileRef} type="file" accept="image/png,image/webp" hidden onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
      {error ? <p className={s.error}>{error}</p> : null}
      <div className={s.cards4}>
        {(data?.games ?? []).map((g) => (
          <div key={g.key} className={`${s.panel} ${s.gameCard}`}>
            <Sticker url={g.stickerUrl} alt={`${g.name} sticker`} />
            <div className={s.gameName}>{g.name}</div>
            <div className={s.hint} style={{ margin: 0 }}>
              {g.gamesWon} win{g.gamesWon === 1 ? '' : 's'} so far
            </div>
            <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={busy === g.key} onClick={() => pick(g.key)}>
              {busy === g.key ? 'Saving…' : 'Change sticker'}
            </button>
            {g.settings ? (
              <details style={{ width: '100%', textAlign: 'left' }}>
                <summary className={s.hint} style={{ cursor: 'pointer' }}>
                  Setup defaults (chosen on the setup phone)
                </summary>
                <ul className={s.hint} style={{ paddingLeft: 18 }}>
                  {Object.entries(g.settings).map(([k, spec]) => (
                    <li key={k}>
                      {k}: {describe(spec)}
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <span className={s.hint} style={{ margin: 0 }}>
                Setup defaults arrive with this game
              </span>
            )}
          </div>
        ))}
      </div>
      <div className={s.grid2} style={{ marginTop: 16 }}>
        <div className={`${s.panel} ${s.panelPad}`} style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
          <Sticker url={data?.champion.stickerUrl ?? null} size={90} alt="Night champion sticker" />
          <div>
            <h2 className={s.panelTitle}>Night champion sticker</h2>
            <p className={s.hint}>Shown at the end of every night for the champion(s).</p>
            <button type="button" className={`${s.btn} ${s.btnSmall}`} style={{ marginTop: 8 }} disabled={busy === 'champion'} onClick={() => pick('champion')}>
              Change sticker
            </button>
          </div>
        </div>
        <div className={`${s.panel} ${s.panelPad}`}>
          <h2 className={s.panelTitle}>Card repetition (all games)</h2>
          <p className={s.hint}>Avoid cards shown in the last N playthroughs of the same game (0–20, default 3). Seen / Asked rules stay strict regardless.</p>
          <div className={s.row} style={{ marginTop: 10, alignItems: 'center' }}>
            <input className={s.input} type="number" min={0} max={20} step={1} style={{ width: 100 }} aria-label="Playthroughs to avoid" value={rep ?? ''} onChange={(e) => setRep(Math.max(0, Math.min(20, Math.round(Number(e.target.value)))))} />
            <button type="button" className={s.btnNavy} disabled={!data || rep === data.repetition.avoidPlaythroughs} onClick={saveRep}>
              Save
            </button>
          </div>
        </div>
      </div>
      <div className={`${s.panel} ${s.panelPad}`} style={{ marginTop: 16 }}>
        <div className={s.row} style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h2 className={s.panelTitle} style={{ margin: 0 }}>
            Sticker collection
          </h2>
          <input className={s.search} type="search" placeholder="Player" aria-label="Filter players" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        {data && !data.collections.length ? <p className={s.empty}>No stickers earned yet — they come from real nights.</p> : null}
        <table className={s.table}>
          <tbody>
            {(data?.collections ?? [])
              .filter((c) => !filter.trim() || c.player.name.toLowerCase().includes(filter.trim().toLowerCase()))
              .map((c) => (
                <tr key={c.player.id}>
                  <td style={{ width: 220 }}>
                    <div className={s.who}>
                      <Avatar name={c.player.name} color={c.player.color} photoUrl={c.player.photoUrl} size={36} />
                      <b>{c.player.name}</b>
                    </div>
                  </td>
                  <td>
                    <div className={s.row} style={{ gap: 8 }}>
                      {c.stickers.map((st) => (
                        <span key={st.gameKey} className={s.gameChip} style={{ padding: '4px 8px' }} title={data?.games.find((g) => g.key === st.gameKey)?.name}>
                          {stickerOf(st.gameKey) ? <Sticker url={stickerOf(st.gameKey)} size={30} alt={data?.games.find((g) => g.key === st.gameKey)?.name ?? st.gameKey} /> : <span style={{ fontSize: 12 }}>{data?.games.find((g) => g.key === st.gameKey)?.name}</span>}×{st.count}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
