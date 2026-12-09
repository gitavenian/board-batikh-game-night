'use client';

import { GAME_KEYS } from '@board-batikh/shared';
import { useState } from 'react';
import { GameTile } from '@/components/menu/GameTile';
import { useTileSelection } from '@/components/menu/useTileSelection';
import type { LobbyInfo } from '@/lib/view-types';
import { GearIcon } from './icons';
import { LateJoinQr } from './LateJoinQr';
import styles from './screens.module.css';

/**
 * Projector · Game menu (screens/menu/Menu.html). Shared menu (owner 2026-12-08): opened by the
 * first "Pick a game" on a phone. The laptop mouse only shows details (hover / first click); a
 * second click says to set it up on a phone — setup always belongs to a player.
 */
export function Menu({ lobby, joinUrl, onSettings }: { lobby: LobbyInfo; joinUrl: string; onSettings: () => void }) {
  const [selected, setSelected] = useTileSelection();
  const [hovered, setHovered] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const available = new Set(lobby.games ?? []);

  function click(key: string) {
    if (selected !== key) {
      setSelected(key);
      setNote(null);
      return;
    }
    setNote(available.has(key) ? 'Set it up on a phone — tap the tile twice there.' : 'This game comes with its own milestone — not ready yet.');
  }

  return (
    <div className={`${styles.menu} bb-screen-enter`}>
      <header className={styles.menuHeader}>
        <h1 className={styles.bigTitle}>Pick a game!</h1>
        <div className={styles.menuHint}>
          <span>Click once for details, again to set up</span>
          <LateJoinQr joinUrl={joinUrl} />
          <button type="button" className={styles.gearButton} aria-label="Settings" onClick={onSettings}>
            <GearIcon />
          </button>
        </div>
      </header>
      <div className={styles.menuGrid}>
        {GAME_KEYS.map((key) => (
          <GameTile
            key={key}
            gameKey={key}
            variant="projector"
            selected={selected === key}
            hovered={hovered === key && selected !== key}
            available={available.has(key)}
            test={(lobby.testGames ?? []).includes(key)}
            played={lobby.played?.[key]}
            detailsAction={available.has(key) ? 'Click again to set up ▶' : 'Coming soon'}
            onClick={() => click(key)}
            onHover={(on) => setHovered((h) => (on ? key : h === key ? null : h))}
          />
        ))}
      </div>
      {note && selected ? (
        <p className={styles.menuNote} role="status">
          {note}
        </p>
      ) : null}
    </div>
  );
}
