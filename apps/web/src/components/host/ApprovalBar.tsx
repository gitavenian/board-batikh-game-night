'use client';

import { useState } from 'react';
import { Avatar } from '@/components/shell/Avatar';
import { WobblyPanel } from '@/components/shell/Shapes';
import styles from './lobby.module.css';

export interface PendingApproval {
  requestId: string;
  action: 'claimProfile' | 'rejoinKicked' | 'takeover' | 'returnTransfer' | 'newPlayer';
  name: string;
  color: string;
  photoUrl: string | null;
  hidden: boolean;
  isNew: boolean;
  nightsPlayed: number;
}

function reason(p: PendingApproval): string {
  if (p.isNew) return 'New player wants in';
  if (p.action === 'rejoinKicked') return 'Was removed tonight — let back in?';
  if (p.action === 'takeover') return 'Wants to play on a new phone';
  if (p.action === 'returnTransfer') return 'Coming back on a new phone';
  if (p.hidden) return `Hidden player · ${p.nightsPlayed} night${p.nightsPlayed === 1 ? '' : 's'} played`;
  return 'Wants to join tonight';
}

const APPROVE = 'M2 12 L97 2 L100 88 L4 100 Z';
const REJECT = 'M4 4 L98 10 L96 98 L1 90 Z';

/**
 * Lobby "Approve [name]?" bar (ux-ui.md spacing rules: a slim wide bar UNDER the player panel, never
 * over it). One request at a time, oldest first; a "+N" badge on the avatar when more are waiting.
 */
/**
 * During a game's setup and while a game runs (owner D4 2026-12-14): approvals stay reachable but never cover
 * gameplay — a small pill in the bottom-right corner beside the laptop ⚙️ (an area no game layout uses). Clicking
 * it opens the full bar; it closes again after the decision or on "Hide". The lobby keeps the full bar.
 */
export function CompactApprovalBar(props: { pending: PendingApproval[]; busy: string | null; onApprove: (id: string) => void; onReject: (id: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const p = props.pending[0];
  if (!p) return null;
  const isOpen = open === p.requestId;
  const more = props.pending.length - 1;
  return (
    <>
      {isOpen ? <ApprovalBar {...props} /> : null}
      <button type="button" className={`${styles.approvalPill} bb-pop`} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : p.requestId)}>
        <Avatar name={p.name} color={p.photoUrl ? p.color : '#D9D9D9'} photoUrl={p.photoUrl} size={34} outline={2} />
        <span className={styles.approvalPillText}>{isOpen ? 'Hide' : `${p.name} · ${reason(p).toLowerCase()}`}</span>
        {!isOpen ? <b className={styles.approvalPillAction}>Review</b> : null}
        {more > 0 ? <span className={styles.approvalPillMore}>+{more}</span> : null}
      </button>
    </>
  );
}

export function ApprovalBar({ pending, busy, onApprove, onReject }: { pending: PendingApproval[]; busy: string | null; onApprove: (id: string) => void; onReject: (id: string) => void }) {
  const p = pending[0];
  if (!p) return null;
  const disabled = busy === p.requestId;
  return (
    <div className={`${styles.approvalWrap} bb-pop`} key={p.requestId}>
      <WobblyPanel path="bar" fill="#FFF4D6" offset={[2, 5]} className={styles.approvalBar}>
        <div className={styles.approvalInner}>
          <span className={styles.approvalAvatar}>
            <Avatar name={p.name} color={p.photoUrl ? p.color : '#D9D9D9'} photoUrl={p.photoUrl} size={70} outline={4}>
              {pending.length > 1 ? (
                <span className={styles.moreWaiting} aria-label={`${pending.length - 1} more waiting`}>
                  +{pending.length - 1}
                </span>
              ) : null}
            </Avatar>
          </span>
          <div className={styles.approvalText}>
            <p className={styles.approvalReason}>{reason(p)}</p>
            <p className={styles.approvalName}>Approve {p.name}?</p>
          </div>
          <div className={styles.approvalButtons}>
            <button type="button" className={styles.barButton} disabled={disabled} onClick={() => onApprove(p.requestId)}>
              <svg className={styles.barButtonShape} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <path d={APPROVE} fill="#0E0F24" transform="translate(0 11)" />
                <path d={APPROVE} fill="#38D17A" stroke="#0E0F24" strokeWidth={4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </svg>
              <span className={styles.barButtonLabel}>Approve</span>
            </button>
            <button type="button" className={styles.barButton} disabled={disabled} onClick={() => onReject(p.requestId)}>
              <svg className={styles.barButtonShape} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <path d={REJECT} fill="#0E0F24" transform="translate(0 11)" />
                <path d={REJECT} fill="#E8302E" stroke="#0E0F24" strokeWidth={4} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              </svg>
              <span className={styles.barButtonLabel} style={{ color: '#FFFFFF' }}>
                Reject
              </span>
            </button>
          </div>
        </div>
      </WobblyPanel>
    </div>
  );
}
