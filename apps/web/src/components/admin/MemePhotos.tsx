'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/admin-api';
import { photoSrc } from '@/lib/photo';
import { errText, Switch, useToast } from './ui';
import s from './admin.module.css';

interface PhotoRow {
  id: string;
  cardId: string;
  enabled: boolean;
  photoUrl: string | null;
  width?: number;
  height?: number;
  size?: number;
  updatedAt: string;
}
interface PhotoList {
  pack: { id: string; name: string; enabled: boolean; updatedAt: string };
  counts: { general: number; personal: number };
  photos: PhotoRow[];
}

/**
 * Meme photo packs (boards screens/admin/MemePhotos): General / Personal, real previews, card IDs
 * (WM-PG-### / WM-PP-###), on/off, upload (validated + converted to WebP ≤1600px by the server),
 * replace. Photos are shown only on the projector and the judge's phone. Live-game uploads are never
 * stored here. An empty pack can't be switched on.
 */
export function MemePhotos({ which: initial, onBack }: { which: 'general' | 'personal'; onBack: () => void }) {
  const toast = useToast();
  const [which, setWhich] = useState(initial);
  const [list, setList] = useState<PhotoList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; failed: string[] } | null>(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replacing = useRef<PhotoRow | null>(null);

  const load = useCallback(() => {
    api
      .get<PhotoList>(`/admin/content/meme-photos/${which}`)
      .then((l) => {
        setList(l);
        setError(null);
      })
      .catch((e) => setError(errText(e)));
  }, [which]);
  useEffect(load, [load]);

  async function upload(files: File[]) {
    const images = files.filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type));
    if (!images.length) return toast('Choose JPEG, PNG or WebP images', true);
    const failed: string[] = [];
    setProgress({ done: 0, total: images.length, failed });
    for (const [i, f] of images.entries()) {
      try {
        await api.upload(`/admin/content/meme-photos/${which}`, f);
      } catch (e) {
        failed.push(`${f.name}: ${errText(e)}`);
      }
      setProgress({ done: i + 1, total: images.length, failed: [...failed] });
    }
    toast(`${images.length - failed.length} photo(s) added${failed.length ? ` · ${failed.length} failed` : ''}`, failed.length > 0);
    load();
  }
  async function replace(file: File) {
    const row = replacing.current;
    if (!row) return;
    try {
      await api.upload(`/admin/content/meme-photos/card/${row.id}/replace`, file, { 'x-expected-updated-at': row.updatedAt });
      toast(`${row.cardId} replaced`);
      load();
    } catch (e) {
      toast(errText(e), true);
    }
  }
  async function toggle(p: PhotoRow, on: boolean) {
    try {
      await api.patch(`/admin/content/cards/${p.id}`, { enabled: on, expectedUpdatedAt: p.updatedAt });
      load();
    } catch (e) {
      toast(errText(e), true);
    }
  }
  async function togglePack(on: boolean) {
    if (!list) return;
    try {
      await api.patch(`/admin/content/packs/${list.pack.id}`, { enabled: on, expectedUpdatedAt: list.pack.updatedAt });
      load();
    } catch (e) {
      toast(errText(e), true);
    }
  }
  async function remove(p: PhotoRow) {
    if (!window.confirm(`Delete ${p.cardId} permanently? (Turning it Off keeps it.)`)) return;
    try {
      await api.post(`/admin/content/cards/${p.id}/delete`, { expectedUpdatedAt: p.updatedAt });
      toast(`${p.cardId} deleted`);
      load();
    } catch (e) {
      toast(errText(e), true);
    }
  }

  return (
    <>
      <header className={s.head}>
        <div>
          <button type="button" className={`${s.btnGhost} ${s.btnSmall}`} style={{ paddingLeft: 0 }} onClick={onBack}>
            ← All packs
          </button>
          <h1 className={s.title}>Meme – {which === 'general' ? 'General' : 'Personal'} (photos)</h1>
          <p className={s.sub}>{list ? `${list.photos.length} photos · shown only on the projector and the judge's phone` : 'Loading…'}</p>
        </div>
        <div className={s.actions}>
          {list ? (
            <span className={s.row} style={{ alignItems: 'center', gap: 8, fontWeight: 800 }}>
              Pack on <Switch on={list.pack.enabled} label="Photo pack on" disabled={!list.photos.length && !list.pack.enabled} onChange={(v) => void togglePack(v)} />
            </span>
          ) : null}
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => (e.target.files && void upload([...e.target.files]), (e.target.value = ''))} />
          <input ref={replaceRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => (e.target.files?.[0] && void replace(e.target.files[0]), (e.target.value = ''))} />
          <button type="button" className={s.btnRed} onClick={() => fileRef.current?.click()}>
            Upload photos
          </button>
        </div>
      </header>
      <div className={s.chips}>
        {(['general', 'personal'] as const).map((w) => (
          <button key={w} type="button" className={`${s.chip} ${which === w ? s.chipOn : ''}`} aria-pressed={which === w} onClick={() => setWhich(w)}>
            {w === 'general' ? 'General' : 'Personal'} {list?.counts[w] ?? ''}
          </button>
        ))}
      </div>
      <div
        className={`${s.drop} ${drag ? s.dropOn : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void upload([...e.dataTransfer.files]);
        }}
      >
        Drop photos here · saved as WebP up to 1600px (~150–300 KB, max 1 MB) · originals stay on the laptop
        {progress ? (
          <div style={{ marginTop: 12 }}>
            <div className={s.progress} role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
              <div className={s.progressBar} style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
            <p className={s.hint}>
              {progress.done} / {progress.total} uploaded
            </p>
            {progress.failed.map((f) => (
              <p key={f} className={s.error}>
                {f}
              </p>
            ))}
          </div>
        ) : null}
      </div>
      {error ? <p className={s.error}>{error}</p> : null}
      {list && !list.photos.length ? <div className={`${s.panel} ${s.empty}`}>No photos in this pack yet. It stays off until photos are added.</div> : null}
      <div className={s.photos}>
        {list?.photos.map((p) => {
          const src = photoSrc(p.photoUrl);
          return (
            <figure key={p.id} className={`${s.photo} ${p.enabled ? '' : s.photoOff}`} style={{ margin: 0 }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image */}
              {src ? <img src={src} alt={p.cardId} loading="lazy" /> : null}
              <figcaption className={s.photoBar}>
                <span className={s.mono}>{p.cardId}</span>
                <Switch on={p.enabled} label={`${p.cardId} on`} onChange={(v) => void toggle(p, v)} />
              </figcaption>
              <p className={s.hint} style={{ margin: 0, padding: '0 10px' }}>
                {p.width && p.height ? `${p.width}×${p.height}` : ''} {p.size ? `· ${Math.round(p.size / 1000)} KB` : ''}
              </p>
              <div className={s.photoBar}>
                <span style={{ display: 'flex', gap: 4, width: '100%', justifyContent: 'space-between' }}>
                  <button
                    type="button"
                    className={`${s.btnGhost} ${s.btnSmall}`}
                    onClick={() => {
                      replacing.current = p;
                      replaceRef.current?.click();
                    }}
                  >
                    Replace
                  </button>
                  <button type="button" className={`${s.btnGhost} ${s.btnSmall}`} style={{ color: '#C62D3B' }} onClick={() => void remove(p)}>
                    Delete
                  </button>
                </span>
              </div>
            </figure>
          );
        })}
      </div>
    </>
  );
}
