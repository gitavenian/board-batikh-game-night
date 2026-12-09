'use client';

import { GAME_KEYS } from '@board-batikh/shared';
import { GameTile } from '@/components/menu/GameTile';
import { useTileSelection } from '@/components/menu/useTileSelection';
import type { LobbyInfo } from '@/lib/view-types';
import styles from './phone2.module.css';

/**
 * Phone · Game menu (screens/menu/Menu-Phone.html): two clean aligned columns, equal tiles, no tilt.
 * First tap = details on the tile; second tap on the same tile = pick it (server: first tap wins).
 * "Scores" opens the scoreboard on the big screen.
 */
export function PhoneMenu({ lobby, onPick, onScores }: { lobby: LobbyInfo; onPick: (game: string) => void; onScores: () => void }) {
  const [selected, setSelected] = useTileSelection();
  const available = new Set(lobby.games ?? []);
  return (
    <div className={`${styles.menu} bb-phone-enter`}>
      <div className={styles.menuHead}>
        <h1 className={styles.menuTitle}>Pick a game!</h1>
        <button type="button" className={styles.scoresButton} onClick={onScores}>
          Scores
        </button>
      </div>
      <div className={styles.menuGrid}>
        {GAME_KEYS.map((key) => (
          <GameTile
            key={key}
            gameKey={key}
            variant="phone"
            selected={selected === key}
            available={available.has(key)}
            test={(lobby.testGames ?? []).includes(key)}
            played={lobby.played?.[key]}
            detailsAction={available.has(key) ? ((lobby.testGames ?? []).includes(key) ? 'Tap again to set up the TEST game ▶' : 'Tap again ▶') : 'Coming soon'}
            onClick={() => {
              if (selected !== key) setSelected(key);
              else onPick(key);
            }}
          />
        ))}
      </div>
    </div>
  );
}
