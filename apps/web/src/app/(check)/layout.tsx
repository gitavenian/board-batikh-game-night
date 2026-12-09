import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';

/**
 * Neutral root layout for the pre-game connection check (/hostcheck, /checkphone — owner 2026-12-09).
 * Deliberately separate from the game's layout: no game name, icons, manifest, fonts or styles that
 * could spoil the surprise. Own neutral icon (icon.svg in this folder).
 */
const body = localFont({
  src: [
    { path: '../fonts/nunito-latin-700-normal.woff2', weight: '700', style: 'normal' },
    { path: '../fonts/nunito-latin-800-normal.woff2', weight: '800', style: 'normal' },
    { path: '../fonts/nunito-latin-900-normal.woff2', weight: '900', style: 'normal' },
  ],
  variable: '--font-check',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Connection check',
  description: 'Wi-Fi connection check',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: '#0f2a4a', width: 'device-width', initialScale: 1 };

export default function CheckLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" dir="ltr" className={body.variable}>
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
