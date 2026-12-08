import { serverUrl } from '@/lib/server-url';

/**
 * Photos are delivered only through the short-lived signed links the server puts into a device's
 * view (`/photos/:id?e=…&s=…`). They are served by the API, so relative links get the server origin.
 */
export function photoSrc(url: string | null | undefined): string | null {
  if (!url) return null;
  return url.startsWith('/') ? `${serverUrl()}${url}` : url;
}

/** First letter of a name for the temporary coloured avatar. */
export function initialOf(name: string): string {
  return [...name.trim()][0]?.toUpperCase() ?? '?';
}

/** Dark player colours get white letters (ux-ui.md: dark blue, cocoa). */
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return '#0E0F24';
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x!, 16) / 255);
  const lum = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return lum < 0.42 ? '#FFFFFF' : '#0E0F24';
}
