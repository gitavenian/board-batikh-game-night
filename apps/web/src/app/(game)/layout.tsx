import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import '@/styles/motion.css';
import '../globals.css';
import { gameFontVariables } from '../fonts/game-fonts';
import { ContentLang } from '@/components/shell/ContentLang';

/** Title font (ux-ui.md: Lilita One, decided 2026-11-30). Local files only — no CDN in laptop mode. */
const title = localFont({
  src: [
    { path: '../fonts/lilita-one-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: '../fonts/lilita-one-latin-ext-400-normal.woff2', weight: '400', style: 'normal' },
  ],
  variable: '--font-title-face',
  display: 'swap',
});

/** Body font (ux-ui.md: Nunito). Weights used by the shared shell: 700 / 800 / 900. */
const body = localFont({
  src: [
    { path: '../fonts/nunito-latin-700-normal.woff2', weight: '700', style: 'normal' },
    { path: '../fonts/nunito-latin-ext-700-normal.woff2', weight: '700', style: 'normal' },
    { path: '../fonts/nunito-latin-800-normal.woff2', weight: '800', style: 'normal' },
    { path: '../fonts/nunito-latin-ext-800-normal.woff2', weight: '800', style: 'normal' },
    { path: '../fonts/nunito-latin-900-normal.woff2', weight: '900', style: 'normal' },
    { path: '../fonts/nunito-latin-ext-900-normal.woff2', weight: '900', style: 'normal' },
  ],
  variable: '--font-body-face',
  display: 'swap',
});

/** Phones: draw edge to edge and respect the safe areas (notch / home bar) with env(safe-area-inset-*). */
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export const metadata: Metadata = {
  title: 'Board Batikh',
  // Home-screen name + icons for phones (was app/manifest.ts; a static file now so the neutral
  // connection-check pages in (check) don't link it — spoiler protection, 2026-12-09).
  manifest: '/manifest.webmanifest',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" dir="ltr" className={`${title.variable} ${body.variable} ${gameFontVariables}`}>
      <body>
        <ContentLang />
        {children}
      </body>
    </html>
  );
}
