import type { CSSProperties, ReactNode } from 'react';
import { initialOf, inkOn, photoSrc } from '@/lib/photo';
import styles from './shell.module.css';

/**
 * Shape D · player avatar (ux-ui.md): a big round avatar in the player's colour with a dark outline
 * and a slight tilt; the photo (signed link) fills it, otherwise the initial on the player colour
 * (temporary coloured avatar for new players). `muted` = greyed like the mockups (photo kept, grayscale + faded) for on another phone / disconnected.
 */
export function Avatar({
  name,
  color,
  photoUrl,
  size,
  tilt = 0,
  outline = 4,
  muted = false,
  children,
}: {
  name: string;
  color: string;
  photoUrl?: string | null;
  size: number;
  tilt?: number;
  outline?: number;
  muted?: boolean;
  children?: ReactNode;
}) {
  const src = photoSrc(photoUrl);
  const style: CSSProperties = {
    width: size,
    height: size,
    borderWidth: outline,
    background: muted && !src ? '#C8CCDD' : color,
    color: muted && !src ? '#0E0F24' : inkOn(color),
    fontSize: Math.round(size * 0.4),
    transform: tilt ? `rotate(${tilt}deg)` : undefined,
    filter: muted ? 'grayscale(1)' : undefined,
    opacity: muted ? 0.55 : 1,
  };
  return (
    <span className={styles.avatarWrap}>
      <span className={styles.avatar} style={style} role="img" aria-label={name}>
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived API image
          <img src={src} alt="" className={styles.avatarImg} draggable={false} />
        ) : (
          <span aria-hidden="true">{initialOf(name)}</span>
        )}
      </span>
      {children}
    </span>
  );
}
