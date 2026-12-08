'use client';

import { BrandTitle } from '@/components/shell/BrandTitle';
import { HandCutButton } from '@/components/shell/HandCutButton';
import styles from './host.module.css';

/**
 * Projector · Start night (approved board screens/lobby/Start.html): choose Real or Test.
 * Real = winners, stickers and history are saved; Test = no game results; only the admin player's
 * Sounds Fishy seen cards persist (approved caption; the admin's name comes from the server so no
 * real name is written in the source).
 */
export function StartNight({ busy, error, adminName, onStart }: { busy: 'real' | 'test' | null; error: string | null; adminName: string | null; onStart: (isTest: boolean) => void }) {
  return (
    <div className={`${styles.content} ${styles.startContent} bb-screen-enter`}>
      <BrandTitle />
      <div className={styles.startButtons}>
        <HandCutButton
          label={busy === 'real' ? 'Starting…' : 'Start real night'}
          subtitle="Winners, stickers and history are saved."
          fill="#E8302E"
          ink="#FFFFFF"
          subtitleInk="#FFF1F2"
          shape="a"
          tilt={-1.5}
          width={540}
          disabled={busy !== null}
          onClick={() => onStart(false)}
        />
        <HandCutButton
          label={busy === 'test' ? 'Starting…' : 'Start test night'}
          subtitle={adminName ? `No game results saved. Only ${adminName}’s seen cards are remembered.` : 'No game results saved. Only the admin’s seen cards are remembered.'}
          fill="#38D17A"
          ink="#0E0F24"
          subtitleInk="#0E2A1A"
          shape="b"
          tilt={1.5}
          width={540}
          disabled={busy !== null}
          onClick={() => onStart(true)}
        />
      </div>
      <p className={styles.startError} role="alert" aria-live="assertive">
        {error ?? ' '}
      </p>
    </div>
  );
}
