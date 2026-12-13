'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useModal } from '@/components/shell/useModal';
import { usePresence } from '@/components/shell/usePresence';
import { AdminError, api } from '@/lib/admin-api';
import { initialOf, inkOn, photoSrc } from '@/lib/photo';
import s from './admin.module.css';

// ───────── toasts ─────────
type Toast = { id: number; text: string; error?: boolean };
const ToastCtx = createContext<(text: string, error?: boolean) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, error = false) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, error }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), error ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" role="status">
        {toasts.map((t, i) => (
          <div key={t.id} className={`${s.vars} ${s.toast} ${t.error ? s.toastErr : ''}`} style={{ bottom: 24 + i * 64 }}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const errText = (e: unknown) => (e instanceof AdminError ? e.message : e instanceof Error ? e.message : String(e));

// ───────── basic controls ─────────
export function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (v: boolean) => void }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`${s.switch} ${on ? s.switchOn : ''}`} onClick={() => onChange(!on)} />;
}

export function Avatar({ name, color, photoUrl, size = 40 }: { name: string; color: string | null; photoUrl: string | null; size?: number }) {
  const src = photoSrc(photoUrl);
  const bg = color ?? '#B9C2D9';
  // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image
  if (src) return <img src={src} alt="" width={size} height={size} className={s.avatar} style={{ width: size, height: size }} />;
  return (
    <span className={s.avatar} style={{ width: size, height: size, background: bg, color: inkOn(bg), fontSize: size * 0.42 }} aria-hidden="true">
      {initialOf(name)}
    </span>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className={s.field}>
      <span className={s.label}>{label}</span>
      {children}
      {hint ? <span className={s.hint}>{hint}</span> : null}
    </label>
  );
}

// ───────── overlays (full viewport, animated, focus-trapped, scroll-locked) ─────────
/** Overlays only ever open after a click, so the document always exists here. */
function Portal({ children }: { children: ReactNode }) {
  return typeof document === 'undefined' ? null : createPortal(children, document.body);
}

function DrawerBody({ title, onClose, closing, wide, children, footer }: { title: string; onClose: () => void; closing: boolean; wide?: boolean; children: ReactNode; footer?: ReactNode }) {
  const ref = useModal<HTMLDivElement>(onClose);
  return (
    <Portal>
      <div className={`${s.vars} ${s.backdrop} ${closing ? s.backdropOut : ''}`} onClick={onClose} aria-hidden="true" />
      <div ref={ref} className={`${s.vars} ${s.drawer} ${wide ? s.drawerWide : ''} ${closing ? s.drawerOut : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className={s.drawerHead}>
          <h2 className={s.drawerTitle}>{title}</h2>
          <button type="button" className={s.close} aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
        {footer ? <div className={s.drawerFoot}>{footer}</div> : null}
      </div>
    </Portal>
  );
}

/** Right-side editing drawer; `open` drives the enter/exit animation. */
export function Drawer({ open, ...rest }: { open: boolean; title: string; onClose: () => void; wide?: boolean; children: ReactNode; footer?: ReactNode }) {
  const p = usePresence(open, 260);
  return p.mounted ? <DrawerBody {...rest} closing={p.closing} /> : null;
}

function DialogBody({ title, onClose, closing, children }: { title: string; onClose: () => void; closing: boolean; children: ReactNode }) {
  const ref = useModal<HTMLDivElement>(onClose);
  return (
    <Portal>
      <div className={`${s.vars} ${s.backdrop} ${s.dialogBackdrop} ${closing ? s.backdropOut : ''}`} onClick={onClose} aria-hidden="true" />
      <div ref={ref} className={`${s.vars} ${s.dialog} ${closing ? s.dialogOut : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <h2 className={s.dialogTitle}>{title}</h2>
        {children}
      </div>
    </Portal>
  );
}

export function Dialog({ open, ...rest }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const p = usePresence(open, 180);
  return p.mounted ? <DialogBody {...rest} closing={p.closing} /> : null;
}

// ───────── guarded destructive operations ─────────
export interface Blocker {
  code: string;
  message: string;
}
export interface SafePreview {
  ok: boolean;
  blockers?: Blocker[] | string[];
  fingerprint: string;
  database?: string;
}

/**
 * The one flow every destructive admin operation uses (2026-12-08 safeguards):
 *  1 read-only preview with exact counts (shown by `renderPreview`) · 2 verified backup made now
 *  (also detects changes after the preview) · 3 explicit confirmation (database name + optional
 *  typed phrase) · 4 apply → server verifies again and reports the result.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- previews differ per operation; the server validates every field
type Loose = any;
export function SafeOperation(props: {
  open: boolean;
  title: string;
  purpose: string;
  loadPreview: () => Promise<Loose>;
  renderPreview: (p: Loose) => ReactNode;
  /** Extra client-side gate on the preview (e.g. nothing to remove → no backup / confirmation steps). */
  canApply?: (p: Loose) => boolean;
  needsBackup?: boolean;
  confirmPhrase?: string;
  confirmLabel?: string;
  actionLabel: string;
  apply: (p: Loose, ctx: { backupId?: string; confirmDatabase: string; phrase: string }) => Promise<Loose>;
  renderResult: (r: Loose) => ReactNode;
  onClose: () => void;
  onDone?: () => void;
}) {
  return (
    <Dialog open={props.open} title={props.title} onClose={props.onClose}>
      <SafeBody {...props} />
    </Dialog>
  );
}

/** Mounted fresh every time the dialog opens (its state starts clean). */
function SafeBody({ purpose, loadPreview, renderPreview, canApply, needsBackup = true, confirmPhrase, confirmLabel, actionLabel, apply, renderResult, onClose, onDone }: Parameters<typeof SafeOperation>[0]) {
  const [preview, setPreview] = useState<SafePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [backupId, setBackupId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [db, setDb] = useState('');
  const [phrase, setPhrase] = useState('');
  const [result, setResult] = useState<Loose>(null);

  useEffect(() => {
    let alive = true;
    loadPreview()
      .then((p) => alive && setPreview(p))
      .catch((e: unknown) => alive && setError(errText(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per opening
  }, []);

  const blockers = (preview?.blockers ?? []).map((b) => (typeof b === 'string' ? (BLOCKER_TEXT[b] ?? b) : b.message));
  const database = preview?.database ?? '';

  async function makeBackup() {
    setBusy(true);
    setError(null);
    try {
      setBackupId((await api.post<{ id: string }>('/admin/backups', { purpose })).id);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  async function run() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      setResult((await apply(preview, { backupId: backupId ?? undefined, confirmDatabase: db.trim(), phrase })) ?? {});
      onDone?.();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  }
  const usable = !!preview?.ok && (!canApply || canApply(preview));
  const ready = usable && (!needsBackup || backupId) && db.trim() === database && (!confirmPhrase || phrase === confirmPhrase);

  if (result)
    return (
      <>
        <p className={s.ok}>Done — checked after the change.</p>
        {renderResult(result)}
        <div className={s.drawerFoot}>
          <span />
          <button type="button" className={s.btnNavy} onClick={onClose} data-autofocus>
            Close
          </button>
        </div>
      </>
    );
  return (
    <>
      {!preview && !error ? <p className={s.hint}>Checking what would change (read-only)…</p> : null}
      {preview ? renderPreview(preview) : null}
      {blockers.length ? (
        <div className={s.error} role="alert">
          Not possible right now:
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {usable ? (
        <ol className={s.steps}>
          <li className={`${s.step} ${s.stepDone}`}>
            <span className={s.stepNum}>1</span> Preview checked (nothing changed yet).
          </li>
          {needsBackup ? (
            <li className={`${s.step} ${backupId ? s.stepDone : ''}`}>
              <span className={s.stepNum}>2</span>
              <span>
                {backupId ? (
                  <>
                    Verified backup made: <span className={s.mono}>{backupId}</span>
                  </>
                ) : (
                  <>
                    Make a verified backup of the whole database first.{' '}
                    <button type="button" className={`${s.btn} ${s.btnSmall}`} disabled={busy} onClick={makeBackup}>
                      {busy ? 'Backing up…' : 'Make backup now'}
                    </button>
                  </>
                )}
              </span>
            </li>
          ) : null}
          <li className={s.step}>
            <span className={s.stepNum}>{needsBackup ? 3 : 2}</span>
            <span style={{ flex: 1 }}>
              {confirmLabel ?? 'Confirm by typing the database name'}: <b className={s.mono}>{database}</b>
              <input className={s.input} style={{ width: '100%', marginTop: 6 }} value={db} onChange={(e) => setDb(e.target.value)} aria-label="Database name" autoComplete="off" spellCheck={false} />
              {confirmPhrase ? (
                <>
                  <span className={s.hint} style={{ display: 'block', marginTop: 8 }}>
                    and type <b className={s.mono}>{confirmPhrase}</b>
                  </span>
                  <input className={s.input} style={{ width: '100%', marginTop: 6 }} value={phrase} onChange={(e) => setPhrase(e.target.value)} aria-label="Confirmation phrase" autoComplete="off" spellCheck={false} />
                </>
              ) : null}
            </span>
          </li>
        </ol>
      ) : null}
      {error ? (
        <p className={s.error} role="alert">
          {error}
        </p>
      ) : null}
      <div className={s.drawerFoot}>
        <button type="button" className={s.btn} onClick={onClose} disabled={busy} data-autofocus>
          Cancel
        </button>
        <button type="button" className={s.btnRed} disabled={!ready || busy} onClick={run}>
          {busy ? 'Working…' : actionLabel}
        </button>
      </div>
    </>
  );
}

const BLOCKER_TEXT: Record<string, string> = {
  unfinishedNight: 'A night is open — end it first.',
  noAdminPlayer: 'No admin player is set.',
  multipleAdminPlayers: 'More than one admin player is set.',
};

/**
 * Per-player history reset wording (ADM-01): BEFORE the confirmation the preview says what WILL be removed
 * (the exact records the server will delete); AFTER it the result says what WAS removed. A preview with
 * nothing to remove says so instead of showing a bare 0 (and the dialog offers no backup / confirm steps).
 */
export function ResetPreview({ remove, what }: { remove: number; what: string }) {
  if (!remove) return <p className={s.hint}>Nothing to remove — there are no {what} records for this player right now.</p>;
  return (
    <>
      <p>Nothing has changed yet. After you confirm, these {what} records will be removed:</p>
      <Counts items={[['will be removed', remove]]} />
    </>
  );
}
export function ResetResult({ removed }: { removed: number }) {
  return <Counts items={[['removed', removed]]} />;
}

export function Counts({ items }: { items: [string, number | string][] }) {
  return (
    <div className={s.counts}>
      {items.map(([k, v]) => (
        <div key={k} className={s.count}>
          <b>{v}</b>
          <span>{k}</span>
        </div>
      ))}
    </div>
  );
}

/** Highlights {player…} placeholders and ___ blanks in a card's text. */
export function Marked({ text }: { text: string }) {
  const parts = text.split(/(\{player[^}]*\}|_{3,})/g);
  return (
    <>
      {parts.map((p, i) =>
        /^\{player/.test(p) || /^_{3,}$/.test(p) ? (
          <span key={i} className={s.ph}>
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  );
}

// ───────── icons (simple line icons, no emoji) ─────────
const I = ({ d }: { d: string }) => (
  <svg className={s.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
export const Icons = {
  players: () => <I d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.15a3.5 3.5 0 0 1 0 6.7" />,
  packs: () => <I d="M8 4h10a2 2 0 0 1 2 2v12M4 8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />,
  import: () => <I d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4M4 14l2.5-8h11l2.5 8M4 14h4.5l1 2h5l1-2H20" />,
  games: () => <I d="M3 11.5V4h7.5L20 13.5 13.5 20zM7.5 7.5h.01" />,
  seen: () => <I d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6" />,
  nights: () => <I d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />,
  cloud: () => <I d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6 10.5 3.75 3.75 0 0 0 7 18z" />,
  download: () => <I d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
};
