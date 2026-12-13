'use client';

import type { GameKey } from '@board-batikh/shared';
import type { ReactNode } from 'react';
import { NightScene } from '@/components/shell/NightScene';
import { CahBackdrop } from './cah/CahArt';
import { HerdBackdrop } from './herd/HerdArt';
import { MemeBackdrop } from './meme/MemeArt';
import { FishyBackdrop } from './fishy/FishyArt';
import { EayBackdrop } from './eay/EayArt';
import { QuipBackdrop } from './quiplash/QuipArt';
import { HuesBackdrop } from './hues/HuesArt';
import { WaveBackdrop } from './wavelength/WaveArt';
import t from './themes.module.css';

/**
 * Game-specific full-screen look (owner correction 2026-12-09 — applies to ALL eight games).
 *
 * The moment a game is picked, its OWN background replaces the Christmas lobby scene on the projector
 * (the whole window, not only the centred 1920×1080 stage), on the setup owner's phone, on every
 * waiting phone and on every later screen of that game (intro → rounds → winner). The shared snowy
 * pause / disconnect panels stay recognisable on top (ux-ui.md). Each game registers one entry here:
 *  - `Backdrop`: full-viewport background for 'projector' (fills the window edge to edge) and 'phone'
 *    (fills the phone page behind the column); decorative only, never above text;
 *  - `phone`: the phone page class (colours / fonts for the shared header, gear and brand line).
 * Games without an entry yet keep the shared night scene (their screens arrive with their milestone).
 */
export interface GameTheme {
  Backdrop: (props: { variant: 'projector' | 'phone' }) => ReactNode;
  /** Applied to the phone page (PhoneFrame) while this game's screens show. */
  phoneClass: string;
}

export const GAME_THEMES: Partial<Record<GameKey, GameTheme>> = {
  herd: { Backdrop: ({ variant }) => <HerdBackdrop variant={variant} />, phoneClass: t.herdPhone! },
  cah: { Backdrop: ({ variant }) => <CahBackdrop variant={variant} />, phoneClass: t.cahPhone! },
  meme: { Backdrop: ({ variant }) => <MemeBackdrop variant={variant} />, phoneClass: t.memePhone! },
  fishy: { Backdrop: ({ variant }) => <FishyBackdrop variant={variant} />, phoneClass: t.fishyPhone! },
  eay: { Backdrop: ({ variant }) => <EayBackdrop variant={variant} />, phoneClass: t.eayPhone! },
  quiplash: { Backdrop: ({ variant }) => <QuipBackdrop variant={variant} />, phoneClass: t.quipPhone! },
  hues: { Backdrop: ({ variant }) => <HuesBackdrop variant={variant} />, phoneClass: t.huesPhone! },
  wavelength: { Backdrop: ({ variant }) => <WaveBackdrop variant={variant} />, phoneClass: t.wavePhone! },
};

interface ViewLike {
  screen?: string;
  game?: unknown;
}

/**
 * Which game's look applies to this view: the game being set up (setup screen) or the game running /
 * just finished (game + winner screens). The synthetic shared-controls test game keeps the shared look.
 */
export function themedGame(view: ViewLike | null | undefined): GameKey | null {
  if (!view) return null;
  const g = view.game as { setup?: { game?: string } | null; gameKey?: string; test?: boolean; lobby?: { testGames?: string[] } } | null | undefined;
  let key: string | undefined;
  if (view.screen === 'setup') key = g?.setup?.game;
  else if (view.screen === 'game' || view.screen === 'winner') key = g?.test ? undefined : g?.gameKey;
  if (!key || (g?.lobby?.testGames ?? []).includes(key)) return null;
  return key in GAME_THEMES ? (key as GameKey) : null;
}

/** The background for a device: the active game's own backdrop, or the shared Christmas night scene. */
export function ThemedBackground({ game, variant }: { game: GameKey | null; variant: 'projector' | 'phone' }) {
  const theme = game ? GAME_THEMES[game] : undefined;
  if (!theme) return <NightScene variant={variant} />;
  return <theme.Backdrop variant={variant} />;
}
