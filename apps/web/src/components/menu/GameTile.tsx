'use client';

import { GAME_DISPLAY_NAMES, isGameKey } from '@board-batikh/shared';
import { photoSrc } from '@/lib/photo';
import type { PlayedInfo } from '@/lib/view-types';
import { GameTileArt } from './GameTileArt';
import styles from './menu.module.css';

/**
 * One game menu tile (ux-ui.md "Game menu", boards screens/menu/Menu.html + Menu-Phone.html).
 * States are separate (owner review 2026-12-08):
 *  - hover (laptop mouse only): a temporary lift + details preview, gone as soon as the pointer leaves;
 *  - selected (click / tap): details stay until another tile is chosen or you click elsewhere;
 *    the second click / tap sets the game up (handled by the parent).
 * Games whose milestone isn't built yet: the whole card is muted (grey) with a large "Coming soon"
 * stamp across it. "✓ Played" + every winner's avatar (all members of a winning team, every shared winner) stays on
 * the corner; more than five wrap onto a second row so each avatar stays readable.
 */
export function GameTile({
  gameKey,
  variant,
  selected,
  hovered = false,
  test = false,
  available,
  played,
  detailsAction,
  onClick,
  onHover,
}: {
  gameKey: string;
  variant: 'projector' | 'phone';
  selected: boolean;
  hovered?: boolean;
  /** Synthetic test environment only: this tile runs the shared-controls TEST game. */
  test?: boolean;
  available: boolean;
  played?: PlayedInfo;
  detailsAction: string;
  onClick: () => void;
  onHover?: (on: boolean) => void;
}) {
  const name = isGameKey(gameKey) ? GAME_DISPLAY_NAMES[gameKey] : gameKey;
  const phone = variant === 'phone';
  // owner WL-WIN-01 2026-12-14: EVERY winner of the latest play (a Wavelength team, shared wins), up to 9 players
  const winners = played && !played.cancelled ? played.winners : [];
  const showDetails = selected || hovered;
  return (
    <button
      type="button"
      data-game-tile=""
      className={`${styles.tile} ${phone ? styles.tilePhone : ''} ${selected ? styles.tileSelected : ''} ${hovered ? styles.tileHovered : ''} ${available ? '' : styles.tileMuted}`}
      aria-pressed={selected}
      aria-label={`${test ? 'Test game' : name}${available ? '' : ' (coming soon)'}${played ? ', played tonight' : ''}`}
      onClick={onClick}
      onPointerEnter={onHover ? (e) => e.pointerType === 'mouse' && onHover(true) : undefined}
      onPointerLeave={onHover ? (e) => e.pointerType === 'mouse' && onHover(false) : undefined}
    >
      <span className={styles.tileFill} aria-hidden="true" />
      <span className={styles.tileOutline} aria-hidden="true" />
      <span className={styles.tileBody}>
        <span className={styles.art}>
          <span className={styles.artInner}>
            <GameTileArt gameKey={gameKey} />
          </span>
          {showDetails ? (
            <span className={styles.details}>
              {available ? null : <span className={styles.detailsNote}>Not ready yet — it comes with its game milestone.</span>}
              <span className={styles.detailsAction}>{detailsAction}</span>
            </span>
          ) : null}
        </span>
        <span className={styles.caption}>{name}</span>
      </span>
      {test && !showDetails ? (
        <span className={`${styles.stamp} ${styles.stampTest}`} aria-hidden="true">
          Test game
        </span>
      ) : null}
      {!available && !showDetails ? (
        <span className={styles.stamp} aria-hidden="true">
          Coming soon
        </span>
      ) : null}
      {played ? (
        phone ? (
          <span className={styles.playedCheck} aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0E0F24" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </span>
        ) : (
          <span className={styles.played} aria-hidden="true" data-winners={winners.length}>
            <span className={styles.playedChip}>✓ Played</span>
            {winners.length ? (
              <span className={styles.playedWinners}>
                {winners.map((w) => (
                  <span key={w.id} className={styles.playedAvatar} style={{ background: w.color }} title={w.name} data-winner-id={w.id}>
                    {photoSrc(w.photoUrl) ? (
                      // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image
                      <img src={photoSrc(w.photoUrl)!} alt="" />
                    ) : (
                      w.name.slice(0, 1)
                    )}
                  </span>
                ))}
              </span>
            ) : null}
          </span>
        )
      ) : null}
    </button>
  );
}
