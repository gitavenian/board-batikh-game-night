'use client';

import type { PublicPlayer } from '@board-batikh/shared';
import { Avatar } from '@/components/shell/Avatar';
import { HandCutButton } from '@/components/shell/HandCutButton';
import { BlobBadge, WobblyPanel } from '@/components/shell/Shapes';
import { ApprovalBar, type PendingApproval } from './ApprovalBar';
import { GearIcon } from './icons';
import { QrCard } from './QrCard';
import styles from './lobby.module.css';

/** Board tilts for the avatars (Lobby board), repeated. */
const TILTS = [-5, 4, -3, 6, -4, 3, -6, 5, -2, 4];

export interface LobbyState {
  ready: boolean;
  missing: string[];
  notJoinedYet: number;
}

/**
 * Projector · Lobby (approved board screens/lobby/Lobby.html): QR card, "Who's here?" with each
 * member's avatar, join-order # badge and name; disconnected members greyed with a phone-off mark
 * (they stay on the list — Start waits for them, Start now skips them); "Waiting…" slots for roster
 * players who haven't joined yet; the readiness banner; the Approve bar under the panel.
 * Top right: night chip · Connection check · ⚙️ · Back (Milestone 2 added the middle two).
 */
export function Lobby({
  isTest,
  players,
  lobby,
  pending,
  approving,
  joinUrl,
  onApprove,
  onReject,
  onBack,
  onSettings,
  onConnectionCheck,
}: {
  isTest: boolean;
  players: PublicPlayer[];
  lobby: LobbyState;
  pending: PendingApproval[];
  approving: string | null;
  joinUrl: string;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onBack: () => void;
  onSettings: () => void;
  onConnectionCheck: () => void;
}) {
  // Counter = joined tonight / expected (joined + roster players not joined yet); a disconnected
  // player still counts as joined — connectivity is shown separately (offline chip + greyed avatar).
  const offline = players.filter((p) => !p.connected).length;
  const total = players.length + lobby.notJoinedYet;
  const slots = Math.max(0, Math.min(lobby.notJoinedYet, 15 - players.length));
  const big = players.length + slots <= 10;
  const missingNames = players.filter((p) => lobby.missing.includes(p.id)).map((p) => p.name);
  // The banner keeps one line: up to 3 names, then "and N more".
  // "Everyone's here" only when all expected players have joined and are connected (owner 2026-12-08)
  const everyoneHere = players.length > 0 && lobby.ready && missingNames.length === 0 && lobby.notJoinedYet === 0;
  const missingText = missingNames.length <= 3 ? missingNames.join(', ') : `${missingNames.slice(0, 2).join(', ')} and ${missingNames.length - 2} more`;

  return (
    <div className={`${styles.lobby} bb-screen-enter`}>
      <header className={styles.header}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static local artwork */}
        <img className={styles.headerLogo} src="/images/brand/logo-sticker.png" alt="Board Batikh logo" />
        <div className={styles.headerText}>
          <p className={styles.kicker}>Christmas Game Night</p>
          <h1 className={styles.title}>Board Batikh</h1>
        </div>
      </header>

      <div className={styles.topRight}>
        <BlobBadge fill={isTest ? '#38D17A' : '#E8302E'} ink={isTest ? '#0E0F24' : '#FFFFFF'} className={styles.nightChip}>
          {isTest ? 'Test night' : 'Real night'}
        </BlobBadge>
        <HandCutButton label="Connection check" fill="#F4F7FF" ink="#0E0F24" shape="a" tilt={1} size="large" className={styles.backButton} onClick={onConnectionCheck} />
        <button type="button" className={styles.gearButton} aria-label="Settings" onClick={onSettings}>
          <GearIcon />
        </button>
        <HandCutButton label="Back" fill="#F4F7FF" ink="#0E0F24" shape="b" tilt={-1} size="large" className={styles.backButton} onClick={onBack} />
      </div>

      <QrCard joinUrl={joinUrl} />

      <WobblyPanel path="who" fill="#16155E" className={styles.who}>
        <div className={styles.whoInner}>
          <div className={styles.whoHead}>
            <h2 className={styles.whoTitle}>Who&apos;s here?</h2>
            <div className={styles.whoChips}>
              {offline > 0 ? (
                <BlobBadge fill="#F4F7FF" ink="#0E0F24" className={styles.offlineChip}>
                  <span className={styles.offlineInner}>
                  <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#0E0F24" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="7" y="2" width="10" height="20" rx="2" />
                    <path d="M3 3l18 18" />
                  </svg>
                  {offline} offline
                  </span>
                </BlobBadge>
              ) : null}
              <BlobBadge fill="#FFC94A" ink="#0E0F24" shadow className={styles.countChip}>
                <span aria-label={`${players.length} of ${total} joined`}>
                  {players.length} / {total}
                </span>
              </BlobBadge>
            </div>
          </div>
          <div className={`${styles.grid} ${big ? '' : styles.gridSmall}`}>
            {players.map((p, i) => (
              <div key={p.id} className={`${styles.member} bb-pop`} style={{ ['--r' as string]: '0deg' }}>
                <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={big ? 132 : 96} tilt={TILTS[i % TILTS.length]} muted={!p.connected}>
                  <BlobBadge fill="#E8302E" className={styles.joinBadge}>
                    #{p.joinNumber}
                  </BlobBadge>
                  {!p.connected ? (
                    <span className={styles.offline} aria-label="Disconnected">
                      <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#0E0F24" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="7" y="2" width="10" height="20" rx="2" />
                        <path d="M3 3l18 18" />
                      </svg>
                    </span>
                  ) : null}
                </Avatar>
                <span className={`${styles.memberName} ${p.connected ? '' : styles.memberNameOff}`}>{p.name}</span>
              </div>
            ))}
            {Array.from({ length: slots }, (_, i) => (
              <div key={`wait-${i}`} className={styles.member}>
                <span className={`${styles.waitingSlot} ${big ? '' : styles.waitingSlotSmall}`} />
                <span className={styles.waitingText}>Waiting…</span>
              </div>
            ))}
          </div>
          <WobblyPanel path="banner" fill={everyoneHere ? '#38D17A' : '#FFC94A'} stroke={5} offset={[0.8, 9]} className={styles.banner}>
            <div className={styles.bannerInner} role="status" aria-live="polite">
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#0E0F24" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="7" y="2" width="10" height="20" rx="2" />
                <path d="M11 18h2" />
              </svg>
              <span className={styles.bannerText}>
                {players.length === 0
                  ? 'Scan the QR code to join!'
                  : missingNames.length
                    ? `Waiting for ${missingText} to reconnect…`
                    : lobby.notJoinedYet > 0
                      ? `Waiting for ${lobby.notJoinedYet} more player${lobby.notJoinedYet === 1 ? '' : 's'} to join — or pick a game on any phone`
                      : 'Everyone’s here! Pick a game on any phone!'}
              </span>
            </div>
          </WobblyPanel>
        </div>
      </WobblyPanel>

      <ApprovalBar pending={pending} busy={approving} onApprove={onApprove} onReject={onReject} />
    </div>
  );
}
