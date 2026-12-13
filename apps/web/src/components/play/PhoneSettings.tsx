'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { TimerSetting } from '../game/TimerSetting';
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
/** Game management data the server sends ONLY to the designated admin phone (server-verified). */
export interface ManageInfo {
  canSkip: boolean;
  canEnd: boolean;
  canAddTime: boolean;
  addTimeSeconds: number;
  timers: { key: string; label: string; value: number | 'noLimit'; min: number; max: number; step: number; allowNoLimit: boolean }[];
}

/** In-game ⚙️ controls (owner 2026-12-14). Opening the sheet never pauses the game. */
export interface GameControls {
  canPause: boolean;
  canResume: boolean;
  manage?: ManageInfo;
}

export type ManageAction = 'pause' | 'resume' | 'skip' | 'addTime' | 'timers' | 'finish' | 'cancel';

export function SettingsSheet({ name, canRename, closing, controls, onAction, onRename, onLeave, onClose }: { name: string; canRename: boolean; closing?: boolean; controls?: GameControls | null; onAction?: (action: ManageAction) => void; onRename: () => void; onLeave: () => void; onClose: () => void }) {
  const m = controls?.manage;
  const act = (a: ManageAction) => () => onAction?.(a);
  return (
    <Sheet title={name} onClose={onClose} closing={closing}>
      {controls?.canPause ? (
        <button type="button" className={`${styles.option} ${styles.optionGold}`} onClick={act('pause')}>
          <span className={styles.optionTitle}>Pause game ⏸</span>
          <span className={styles.optionLine}>Everyone sees the pause — anyone can resume</span>
        </button>
      ) : null}
      {controls?.canResume ? (
        <button type="button" className={`${styles.option} ${styles.optionGreen}`} onClick={act('resume')}>
          <span className={styles.optionTitle}>Resume game ▶</span>
          <span className={styles.optionLine}>The timer continues where it stopped</span>
        </button>
      ) : null}
      {m ? (
        <section className={styles.manage} aria-label="Game controls">
          <p className={styles.manageTitle}>Game controls · admin</p>
          {m.canAddTime ? (
            <button type="button" className={`${styles.option} ${styles.optionBlue}`} onClick={act('addTime')}>
              <span className={styles.optionTitle}>+{m.addTimeSeconds} seconds now</span>
              <span className={styles.optionLine}>Adds time to this step only</span>
            </button>
          ) : null}
          {m.timers.length > 0 ? (
            <button type="button" className={`${styles.option} ${styles.optionBlue}`} onClick={act('timers')}>
              <span className={styles.optionTitle}>Timers</span>
              <span className={styles.optionLine}>Change durations for the next steps</span>
            </button>
          ) : null}
          {m.canSkip ? (
            <button type="button" className={`${styles.option} ${styles.optionBlue}`} onClick={act('skip')}>
              <span className={styles.optionTitle}>Skip this round</span>
              <span className={styles.optionLine}>Moves on — asks first</span>
            </button>
          ) : null}
          {m.canEnd ? (
            <>
              <button type="button" className={`${styles.option} ${styles.optionDanger}`} onClick={act('finish')}>
                <span className={styles.optionTitle}>Finish game</span>
                <span className={styles.optionLine}>Ends now — the current leader wins</span>
              </button>
              <button type="button" className={`${styles.option} ${styles.optionDanger}`} onClick={act('cancel')}>
                <span className={styles.optionTitle}>Cancel game</span>
                <span className={styles.optionLine}>Ends now — nobody wins</span>
              </button>
            </>
          ) : null}
        </section>
      ) : null}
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

/** Confirmations for the admin's Skip / Finish / Cancel (owner 2026-12-14). */
export const MANAGE_CONFIRM = {
  skip: { title: 'Skip this round?', text: 'This round ends now without points and the game moves on.', yes: 'Yes, skip it' },
  finish: { title: 'Finish the game?', text: 'The game ends now. Whoever is leading wins — tied leaders all win.', yes: 'Yes, finish — leaders win' },
  cancel: { title: 'Cancel the game?', text: 'The game ends now and nobody wins. It is not counted as a win for anyone.', yes: 'Yes, cancel — no winner' },
} as const;

export function ConfirmManageSheet({ kind, closing, onYes, onNo }: { kind: keyof typeof MANAGE_CONFIRM; closing?: boolean; onYes: () => void; onNo: () => void }) {
  const c = MANAGE_CONFIRM[kind];
  const danger = kind !== 'skip';
  return (
    <Sheet title={c.title} onClose={onNo} closing={closing}>
      <p className={styles.manageText}>{c.text}</p>
      <PhoneButton label={c.yes} fill={danger ? '#E8302E' : '#FFD23F'} ink={danger ? '#FFFFFF' : '#0E0F24'} onClick={onYes} />
      <PhoneButton label="Keep playing" fill="#EAF0FF" shape="b" onClick={onNo} />
    </Sheet>
  );
}

/** Live timer durations (admin phone). Each tap is sent at once; a change applies from the next timed step. */
export function TimersSheet({ manage, closing, onSet, onBack }: { manage: ManageInfo; closing?: boolean; onSet: (key: string, value: number | 'noLimit') => void; onBack: () => void }) {
  // newest value per timer, including taps still on their way to the server (rapid taps)
  const pending = useRef<Record<string, number | 'noLimit'>>({});
  const signature = manage.timers.map((x) => `${x.key}=${x.value}`).join('|');
  useEffect(() => {
    pending.current = {};
  }, [signature]);
  return (
    <Sheet title="Timers" onClose={onBack} closing={closing}>
      <p className={styles.manageText}>Changes apply from the next timed step. The timer running now is not changed.</p>
      {manage.timers.map((x) => (
        <TimerSetting
          key={x.key}
          label={x.label}
          value={x.value}
          min={x.min}
          max={x.max}
          step={x.step}
          fallback={Math.min(x.max, Math.max(x.min, 60))}
          latest={() => pending.current[x.key] ?? x.value}
          onSet={(v) => {
            if (v === 'noLimit' && !x.allowNoLimit) return;
            pending.current[x.key] = v;
            onSet(x.key, v);
          }}
          theme={{ row: styles.manageTimerRow, stepBtn: styles.manageStep, noLimit: styles.manageNoLimit, noLimitOn: styles.manageNoLimitOn }}
        />
      ))}
      <button type="button" className={styles.closeButton} onClick={onBack}>
        Done ✓
      </button>
    </Sheet>
  );
}
