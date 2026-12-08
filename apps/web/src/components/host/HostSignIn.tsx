'use client';

import { useId, useState, type FormEvent } from 'react';
import { BrandTitle } from '@/components/shell/BrandTitle';
import { HandCutButton } from '@/components/shell/HandCutButton';
import { OffsetPanel } from '@/components/shell/OffsetPanel';
import styles from './host.module.css';

export type SignInError = 'wrong' | 'rateLimited' | 'notConfigured' | 'notThisLaptop' | 'unreachable' | 'unknown';

const MESSAGES: Record<SignInError, string> = {
  wrong: 'Wrong passphrase. Try again.',
  rateLimited: 'Too many tries. Wait a few minutes, then try again.',
  notConfigured: 'Sign-in is not set up on this laptop yet.',
  notThisLaptop: 'Sign-in only works on the game laptop.',
  unreachable: 'Can’t reach the game server. Is it running?',
  unknown: 'Something went wrong. Try again.',
};

/**
 * Laptop sign-in (ux-ui.md, decided 2026-12-08): a simple passphrase screen before /host;
 * wrong passphrase → small error; repeated failures are slowed down by the server.
 * No approved board exists for this screen — built from the shared-shell rules (scene, logo,
 * offset-outline panel, hand-cut button) for review.
 */
export function HostSignIn({ onSubmit }: { onSubmit: (passphrase: string) => Promise<SignInError | null> }) {
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SignInError | null>(null);
  const inputId = useId();
  const errorId = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !passphrase) return;
    setBusy(true);
    setError(null);
    const result = await onSubmit(passphrase);
    setBusy(false);
    if (result) {
      setError(result);
      if (result === 'wrong') setPassphrase('');
    }
  }

  return (
    <div className={`${styles.content} bb-screen-enter`}>
      <BrandTitle compact />
      <OffsetPanel width={820}>
        <form className={styles.signInForm} onSubmit={submit} noValidate>
          <h2 className={styles.panelTitle}>Laptop sign-in</h2>
          <label className={styles.fieldLabel} htmlFor={inputId}>
            Host passphrase
          </label>
          <input
            id={inputId}
            className={styles.passphrase}
            type="password"
            autoComplete="current-password"
            autoFocus
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            disabled={busy || error === 'notConfigured'}
          />
          <div className={styles.signInFooter}>
            <p id={errorId} className={styles.error} role="alert" aria-live="assertive">
              {error ? MESSAGES[error] : ' '}
            </p>
            <HandCutButton
              type="submit"
              label={busy ? 'Signing in…' : 'Sign in'}
              fill="#E8302E"
              ink="#FFFFFF"
              shape="c"
              tilt={-1.5}
              size="large"
              disabled={busy || !passphrase || error === 'notConfigured'}
            />
          </div>
          {error === 'notConfigured' ? <p className={styles.hint}>Run “pnpm host:passphrase” on the laptop, add the line it prints to apps/server/.env, then restart the server.</p> : null}
        </form>
      </OffsetPanel>
    </div>
  );
}
