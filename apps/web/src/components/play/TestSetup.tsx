'use client';

import { LOBBY_EVENTS } from '@board-batikh/shared';
import gameStyles from '@/components/game/game.module.css';
import { PhoneButton } from './PhoneParts';

/**
 * Setup for the SYNTHETIC shared-controls TEST game (synthetic test environment only). Real games'
 * setup screens come with their own milestones. Only the setup owner sees this.
 */
export function TestSetup({ settings, allowEdits, canStartNow, emit }: { settings: Record<string, unknown>; allowEdits: boolean; canStartNow: boolean; emit: (e: string, b: unknown) => void }) {
  const secs = settings.writeSeconds;
  const set = (key: string, value: unknown) => emit(LOBBY_EVENTS.changeSetting, { key, value });
  return (
    <div className={gameStyles.phoneGame}>
      <div className={gameStyles.phoneCard}>
        <p style={{ color: '#8CC8FF', fontWeight: 900, letterSpacing: '0.08em', fontSize: 12 }}>TEST · SHARED CONTROLS</p>
        <h2>Test game setup</h2>
        <p>Answer timer</p>
        <div className={gameStyles.smallRow}>
          {[20, 45, 'noLimit'].map((v) => (
            <button key={String(v)} type="button" className={gameStyles.smallButton} aria-pressed={secs === v} style={secs === v ? { background: '#FFC94A' } : undefined} onClick={() => set('writeSeconds', v)}>
              {v === 'noLimit' ? 'No limit' : `${v} s`}
            </button>
          ))}
        </div>
        <p>First to</p>
        <div className={gameStyles.smallRow}>
          {[2, 3, 5].map((v) => (
            <button key={v} type="button" className={gameStyles.smallButton} aria-pressed={settings.target === v} style={settings.target === v ? { background: '#FFC94A' } : undefined} onClick={() => set('target', v)}>
              {v}
            </button>
          ))}
        </div>
        <button type="button" className={gameStyles.smallButton} aria-pressed={allowEdits} style={allowEdits ? { background: '#FFC94A' } : undefined} onClick={() => set('allowEdits', !allowEdits)}>
          Allow edits after submit: {allowEdits ? 'on' : 'off'}
        </button>
      </div>
      <PhoneButton label="Start ▶" fill="#38D17A" onClick={() => emit(LOBBY_EVENTS.start, {})} />
      {canStartNow ? <PhoneButton label="Start now (without the missing players)" fill="#FFC94A" shape="b" onClick={() => emit(LOBBY_EVENTS.startNow, {})} /> : null}
      <PhoneButton label="Back to the menu" fill="#F4F7FF" shape="b" onClick={() => emit(LOBBY_EVENTS.backFromSetup, {})} />
    </div>
  );
}
