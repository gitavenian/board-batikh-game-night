'use client';

import { useState, type FormEvent } from 'react';
import { PhoneButton, Sheet } from './PhoneParts';
import styles from './phone2.module.css';

export interface MyNames {
  en: string;
  ar: string | null;
  hy: string | null;
}

/**
 * Phone ⚙️ menu (screens/settings/PhoneGear*.html): snowy bottom sheet titled with the player's
 * name. Lobby / menu: Rename + Leave tonight. Mid-game: only Leave tonight ("Rename is only in the
 * lobby or menu"). A real modal (background locked, focus kept inside, Escape = close).
 */
export function SettingsSheet({ name, canRename, closing, onRename, onLeave, onClose }: { name: string; canRename: boolean; closing?: boolean; onRename: () => void; onLeave: () => void; onClose: () => void }) {
  return (
    <Sheet title={name} onClose={onClose} closing={closing}>
      <button type="button" className={`${styles.option} ${styles.optionGold}`} disabled={!canRename} onClick={onRename}>
        <span className={styles.optionTitle}>Rename</span>
        <span className={styles.optionLine}>{canRename ? 'English · Arabic · Armenian names' : 'Rename is only in the lobby or menu'}</span>
      </button>
      <button type="button" className={`${styles.option} ${styles.optionRed}`} onClick={onLeave}>
        <span className={styles.optionTitle}>Leave tonight</span>
        <span className={styles.optionLine}>You can come back by scanning again</span>
      </button>
      <button type="button" className={styles.closeButton} onClick={onClose}>
        Close ✕
      </button>
    </Sheet>
  );
}

/** Rename: all three names (English shown everywhere · Arabic in Arabic cards · Armenian in Armenian cards). */
export function RenameSheet({ names, busy, error, closing, onSave, onCancel }: { names: MyNames; busy: boolean; error: string | null; closing?: boolean; onSave: (n: { en: string; ar: string; hy: string }) => void; onCancel: () => void }) {
  const [en, setEn] = useState(names.en);
  const [ar, setAr] = useState(names.ar ?? '');
  const [hy, setHy] = useState(names.hy ?? '');
  const ok = en.trim().length > 0 && en.trim().length <= 60 && ar.length <= 60 && hy.length <= 60;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (ok && !busy) onSave({ en: en.trim(), ar: ar.trim(), hy: hy.trim() });
  }
  return (
    <Sheet title="Rename" onClose={onCancel} closing={closing}>
      {en.trim().length === 0 ? (
        <p className={styles.formAlert} role="alert">
          The English name is required — it is shown everywhere.
        </p>
      ) : null}
      <form className={styles.form} onSubmit={submit}>
        <label className={styles.label} htmlFor="rn-en">
          English (shown everywhere)
        </label>
        <input id="rn-en" className={styles.input} value={en} maxLength={60} autoComplete="off" required onChange={(e) => setEn(e.target.value)} data-autofocus />
        <label className={styles.label} htmlFor="rn-ar">
          Arabic (used in Arabic cards)
        </label>
        <input id="rn-ar" className={styles.input} value={ar} maxLength={60} autoComplete="off" dir="rtl" lang="ar" placeholder="—" onChange={(e) => setAr(e.target.value)} />
        <label className={styles.label} htmlFor="rn-hy">
          Armenian (used in Armenian cards)
        </label>
        <input id="rn-hy" className={styles.input} value={hy} maxLength={60} autoComplete="off" lang="hy" placeholder="—" onChange={(e) => setHy(e.target.value)} />
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        <PhoneButton type="submit" label={busy ? 'Saving…' : 'Save ✓'} fill="#38D17A" disabled={!ok || busy} />
        <button type="button" className={styles.closeButton} onClick={onCancel}>
          Cancel
        </button>
      </form>
    </Sheet>
  );
}
