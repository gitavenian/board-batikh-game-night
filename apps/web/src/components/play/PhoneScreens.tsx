'use client';

import { useState, type FormEvent } from 'react';
import { Avatar } from '@/components/shell/Avatar';
import { BlobBadge, WobblyPanel } from '@/components/shell/Shapes';
import { InfoCard, PhoneButton, PhoneLead, PhoneTitle } from './PhoneParts';
import styles from './play.module.css';

export interface JoinPlayer {
  id: string;
  name: string;
  color: string;
  photoUrl: string | null;
  onAnotherPhone: boolean;
  inTonight: boolean;
  leftTonight: boolean;
}
export interface Who {
  name: string;
  color: string;
  photoUrl: string | null;
}

const TILTS = [-5, 4, -3, 6, -4, 3, -6, 5, -2];

/** Phone · Join (who are you?) — Join-Phone board. */
export function JoinList({ players, returnAs, onPick, onNotOnList, onComeBack }: { players: JoinPlayer[]; returnAs: JoinPlayer | null; onPick: (p: JoinPlayer) => void; onNotOnList: () => void; onComeBack: () => void }) {
  return (
    <div className={`${styles.screen} bb-phone-enter`}>
      <PhoneTitle>Who are you?</PhoneTitle>
      <PhoneLead>Tap your avatar to join tonight.</PhoneLead>
      {returnAs ? (
        <div className={styles.returnRow}>
          <InfoCard title={`Welcome back, ${returnAs.name}!`}>You left tonight. Come back whenever you like.</InfoCard>
          <PhoneButton label="Come back" fill="#E8302E" ink="#FFFFFF" shape="b" onClick={onComeBack} />
        </div>
      ) : null}
      <div className={styles.avatarGrid}>
        {players.map((p, i) => (
          <button key={p.id} type="button" className={styles.avatarPick} onClick={() => onPick(p)} aria-label={p.onAnotherPhone ? `${p.name} (on another phone)` : p.name}>
            <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={84} outline={3} tilt={TILTS[i % TILTS.length]} muted={p.onAnotherPhone}>
              {p.onAnotherPhone ? (
                <BlobBadge fill="#E8302E" stroke={3} className={styles.anotherPhone}>
                  On another phone
                </BlobBadge>
              ) : null}
            </Avatar>
            <span className={styles.pickName}>{p.name}</span>
          </button>
        ))}
      </div>
      <div className={styles.bottom}>
        <PhoneButton label="I'm not on the list" fill="#FFC94A" onClick={onNotOnList} />
      </div>
    </div>
  );
}

export interface HiddenResult {
  id: string;
  name: string;
  color: string;
  photoUrl: string | null;
  nightsPlayed: number;
}

/** Phone · Not on the list? — Join-Phone-NotOnList board (hidden players by English name). */
export function NotOnList({ results, searched, onSearch, onPick, onNew, onBack }: { results: HiddenResult[]; searched: string | null; onSearch: (name: string) => void; onPick: (r: HiddenResult) => void; onNew: () => void; onBack: () => void }) {
  const [name, setName] = useState('');
  return (
    <div className={`${styles.screen} bb-phone-enter`}>
      <PhoneTitle>Not on the list?</PhoneTitle>
      <PhoneLead>Type your name — maybe you played before.</PhoneLead>
      <label className={styles.fieldLabel} htmlFor="hidden-name">
        Your name
      </label>
      <input
        id="hidden-name"
        className={styles.input}
        value={name}
        autoComplete="off"
        maxLength={40}
        onChange={(e) => {
          setName(e.target.value);
          if (e.target.value.trim().length >= 2) onSearch(e.target.value.trim());
        }}
      />
      {searched && name.trim().length >= 2 ? (
        <WobblyPanel path="card" fill="#16155E" stroke={4} offset={[1.2, 2.4]} className={styles.found}>
          <div className={styles.foundInner}>
            <p className={styles.foundHead}>{results.length === 0 ? 'Nobody found' : `Found ${results.length} player${results.length === 1 ? '' : 's'}`}</p>
            {results.map((r) => (
              <div key={r.id} className={styles.foundRow}>
                <div className={styles.foundWho}>
                  <Avatar name={r.name} color={r.photoUrl ? r.color : '#B9C2D9'} photoUrl={r.photoUrl} size={56} outline={3} />
                  <div>
                    <p className={styles.foundName}>{r.name}</p>
                    <p className={styles.foundMeta}>{r.nightsPlayed === 0 ? 'no saved nights yet' : `played ${r.nightsPlayed} night${r.nightsPlayed === 1 ? '' : 's'} before`}</p>
                  </div>
                </div>
                <PhoneButton label="That's me ✓" fill="#FFC94A" shape="c" onClick={() => onPick(r)} />
              </div>
            ))}
          </div>
        </WobblyPanel>
      ) : null}
      <div className={styles.bottom}>
        <PhoneButton label="I'm new — create me" fill="#EAF0FF" shape="b" onClick={onNew} />
        <p className={styles.pill}>Either way, the laptop approves you first</p>
        <button type="button" className={styles.textLink} onClick={onBack}>
          Back to the list
        </button>
      </div>
    </div>
  );
}

/**
 * Phone · Welcome! (new player) — Join-Phone-NewPlayer board. English name required, Arabic and
 * Armenian optional, he / she. The optional photo button of the board is NOT enabled (HQ ruling:
 * temporary coloured avatar now, photo assigned later in /admin).
 */
export function NewPlayer({ onSubmit, onBack, busy }: { onSubmit: (v: { en: string; ar: string; hy: string; pronoun: 'he' | 'she' }) => void; onBack: () => void; busy: boolean }) {
  const [en, setEn] = useState('');
  const [ar, setAr] = useState('');
  const [hy, setHy] = useState('');
  const [pronoun, setPronoun] = useState<'he' | 'she' | null>(null);
  const ready = en.trim().length > 0 && pronoun !== null;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (ready && !busy) onSubmit({ en: en.trim(), ar: ar.trim(), hy: hy.trim(), pronoun: pronoun! });
  }
  return (
    <form className={`${styles.screen} bb-phone-enter`} onSubmit={submit} noValidate>
      <PhoneTitle>Welcome!</PhoneTitle>
      <PhoneLead>Tell us your name.</PhoneLead>
      <label className={styles.fieldLabel} htmlFor="np-en">
        Name (English) *
      </label>
      <input id="np-en" className={styles.input} value={en} maxLength={60} autoComplete="off" onChange={(e) => setEn(e.target.value)} />
      <div className={styles.twoCols}>
        <div>
          <label className={styles.fieldLabel} htmlFor="np-ar">
            Arabic
          </label>
          <input id="np-ar" className={styles.input} dir="rtl" lang="ar" value={ar} maxLength={60} autoComplete="off" onChange={(e) => setAr(e.target.value)} />
        </div>
        <div>
          <label className={styles.fieldLabel} htmlFor="np-hy">
            Armenian
          </label>
          <input id="np-hy" className={styles.input} lang="hy" value={hy} maxLength={60} autoComplete="off" onChange={(e) => setHy(e.target.value)} />
        </div>
      </div>
      <p className={styles.fieldLabel} id="np-pronoun">
        Cards should say
      </p>
      <div className={styles.twoCols} role="radiogroup" aria-labelledby="np-pronoun">
        {(['he', 'she'] as const).map((p) => (
          <button key={p} type="button" role="radio" aria-checked={pronoun === p} className={`${styles.toggle} ${pronoun === p ? styles.toggleOn : ''}`} onClick={() => setPronoun(p)}>
            {p}
          </button>
        ))}
      </div>
      <div className={styles.colourRow}>
        <Avatar name={en.trim() || '?'} color="#9DB4C0" size={52} outline={3} />
        <span className={styles.colourText}>A colour is chosen for you when the laptop approves. Your photo is added later.</span>
      </div>
      <div className={styles.bottom}>
        <PhoneButton type="submit" label={busy ? 'Asking…' : 'Ask to join ▶'} fill="#E8302E" ink="#FFFFFF" shape="a" disabled={!ready || busy} />
        <button type="button" className={styles.textLink} onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}

/** Phone · Almost in… — Join-Phone-WaitApproval board. */
export function Waiting({ who, reason, onCancel }: { who: Who; reason: string; onCancel: () => void }) {
  const takeover = reason === 'takeover' || reason === 'returnTransfer';
  return (
    <div className={`${styles.screen} bb-phone-enter`}>
      <PhoneTitle>Almost in…</PhoneTitle>
      <div className={styles.centerWho}>
        <Avatar name={who.name} color={who.photoUrl ? who.color : '#B9C2D9'} photoUrl={who.photoUrl} size={120} outline={5} />
        <p className={styles.whoName}>{who.name}</p>
      </div>
      <InfoCard title={takeover ? 'Waiting for your other phone to say yes' : 'Waiting for the laptop to approve you'} tilt={-1}>
        {takeover ? '…or the host can approve it on the laptop' : 'Ask the host to look at the screen'}
      </InfoCard>
      <div className={styles.bottom}>
        <PhoneButton label="Cancel" fill="#EAF0FF" shape="b" onClick={onCancel} />
      </div>
    </div>
  );
}

/** Phone · Not this time — Join-Phone-Rejected board. */
export function Rejected({ who, onBack }: { who: Who | null; onBack: () => void }) {
  return (
    <div className={`${styles.screen} bb-phone-enter`}>
      <PhoneTitle>Not this time</PhoneTitle>
      <div className={styles.centerWho}>{who ? <Avatar name={who.name} color="#B9C2D9" size={120} outline={5} muted /> : null}</div>
      <InfoCard title="The laptop didn’t approve you." tilt={1}>
        Talk to the host, then try again.
      </InfoCard>
      <div className={styles.bottom}>
        <PhoneButton label="Back to the list" fill="#FFC94A" onClick={onBack} />
      </div>
    </div>
  );
}

/** Phone · Already playing? — Join-Phone-TakeOver board (also used for a return on another phone). */
export function TakeOver({ who, transfer, onYes, onCancel }: { who: Who; transfer: boolean; onYes: () => void; onCancel: () => void }) {
  return (
    <div className={`${styles.screen} bb-phone-enter`}>
      <PhoneTitle>{transfer ? 'Coming back?' : 'Already playing?'}</PhoneTitle>
      <div className={styles.centerWho}>
        <Avatar name={who.name} color={who.color} photoUrl={who.photoUrl} size={120} outline={5} />
      </div>
      <InfoCard title={transfer ? `${who.name} left tonight on another phone.` : `${who.name} is already connected on another phone.`} tilt={1}>
        {transfer ? 'Come back on this one? The other phone stops.' : 'Take over on this one? The other phone will stop.'}
      </InfoCard>
      <div className={styles.bottom}>
        <PhoneButton label={transfer ? 'Yes, come back here' : 'Yes, take over'} fill="#E8302E" ink="#FFFFFF" shape="b" onClick={onYes} />
        <PhoneButton label="Cancel" fill="#EAF0FF" shape="a" onClick={onCancel} />
      </div>
    </div>
  );
}

/** Phone · Moved — Join-Phone-TakenOver board (the old phone after a take-over). */
export function Moved({ who, onPlayHere }: { who: Who | null; onPlayHere: () => void }) {
  const name = who?.name ?? 'you';
  return (
    <div className={`${styles.screen} bb-phone-enter`}>
      <PhoneTitle>Moved</PhoneTitle>
      <div className={styles.centerWho}>{who ? <Avatar name={who.name} color={who.color} photoUrl={who.photoUrl} size={100} outline={5} muted /> : null}</div>
      <InfoCard title={`You’re playing as ${name} on another phone now.`}>Your score and spot moved with you.</InfoCard>
      <div className={styles.bottom}>
        <PhoneButton label="Play here again" sub={`takes ${name} back to this phone`} fill="#FFC94A" onClick={onPlayHere} />
      </div>
    </div>
  );
}

/** Phone · Lobby (you're in) — Lobby-Phone board. "Pick a game" / "Show scoreboard" come in Milestone 2. */
export function PhoneLobby({ me, players, expected, readyText, ready, onPickGame, onScores }: { me: { name: string; color: string; photoUrl: string | null }; players: { id: string; name: string; color: string; photoUrl: string | null; connected: boolean }[]; expected: number; readyText: string; ready: boolean; onPickGame: () => void; onScores: () => void }) {
  // joined tonight / expected; disconnected players still count as joined (offline shown separately)
  const offline = players.filter((p) => !p.connected).length;
  return (
    <div className={`${styles.screen} bb-phone-enter`}>
      <div className={styles.meWrap}>
        <span className={styles.meRing}>
          <Avatar name={me.name} color={me.color} photoUrl={me.photoUrl} size={140} outline={4}>
            <span className={styles.check} aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0E0F24" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
          </Avatar>
        </span>
      </div>
      <h1 className={`${styles.title} ${styles.titleCenter}`}>You&apos;re in, {me.name}!</h1>
      <p className={`${styles.lead} ${styles.leadCenter}`}>Look at the big screen to see who&apos;s here.</p>
      <WobblyPanel path="card" fill="#16155E" stroke={4} offset={[1.2, 2.4]} className={styles.strip}>
        <div className={styles.stripInner}>
          <div className={styles.stripAvatars}>
            {players.map((p) => (
              <span key={p.id} className={styles.stripAvatar}>
                <Avatar name={p.name} color={p.color} photoUrl={p.photoUrl} size={34} outline={2} muted={!p.connected} />
              </span>
            ))}
          </div>
          <div className={styles.stripChips}>
            <BlobBadge fill="#FFC94A" ink="#0E0F24" stroke={3} className={styles.stripCount}>
              <span aria-label={`${players.length} of ${expected} joined`}>
                {players.length} / {expected}
              </span>
            </BlobBadge>
            {offline > 0 ? <span className={styles.offlineText}>{offline} offline</span> : null}
          </div>
        </div>
      </WobblyPanel>
      {readyText.trim() ? (
        <p className={`${styles.readyLine} ${ready ? styles.readyLineOk : ''}`} role="status">
          {readyText}
        </p>
      ) : null}
      <div className={styles.bottom}>
        <PhoneButton label="Pick a game" fill="#E8302E" ink="#FFFFFF" onClick={onPickGame} />
        <PhoneButton label="Show scoreboard" fill="#F4F7FF" shape="b" onClick={onScores} />
      </div>
    </div>
  );
}

/** Phone · Joining GameInProgress board (joined while a game runs → plays from the next game). */
export function GameInProgress({ name, gameName }: { name: string; gameName: string }) {
  return (
    <div className={`${styles.screen} bb-phone-enter`}>
      <PhoneTitle>You&apos;re in!</PhoneTitle>
      <PhoneLead>{name} · joined tonight</PhoneLead>
      <InfoCard title={gameName}>Game in progress</InfoCard>
      <div className={styles.centerWho}>
        <p className={styles.whoName}>You’ll join the next game</p>
        <p className={styles.lead}>Look at the screen</p>
      </div>
    </div>
  );
}

/** Simple status screens: no night yet, removed from tonight, night over, connection lost. */
export function Notice({ title, line, sub, action }: { title: string; line: string; sub?: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className={`${styles.screen} bb-phone-enter`}>
      <PhoneTitle>{title}</PhoneTitle>
      <InfoCard title={line} tilt={-1}>
        {sub}
      </InfoCard>
      {action ? (
        <div className={styles.bottom}>
          <PhoneButton label={action.label} fill="#FFC94A" onClick={action.onClick} />
        </div>
      ) : null}
    </div>
  );
}
