import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Hues and Cues board (decisions.md §12, content-hues.md): 16 rows (A–P) × 30 columns (1–30) = 480 coordinates.
 * The ORIGINAL dataset (exact RGB/HEX per coordinate, 3 identical-colour pairs kept as separate coordinates) is a
 * private, git-ignored file (`docs/import/hues-colors.json`, or HUES_BOARD_FILE) loaded at runtime — never committed,
 * never altered. Automated tests and the isolated synthetic environment use a CLEARLY LABELLED synthetic board
 * (`synthetic: true`, generated HSL ramps) — it is never presented as the original.
 */
export const ROWS = 'ABCDEFGHIJKLMNOP'.split('');
export const COLS = 30;

export interface HuesBoard {
  synthetic: boolean;
  /** hex colour per coordinate, index = rowIndex * 30 + (column - 1) */
  hex: string[];
}

export const coordOf = (row: number, col: number) => `${ROWS[row]}${col + 1}`;
export function parseCoord(c: unknown): { row: number; col: number } | null {
  if (typeof c !== 'string') return null;
  const m = /^([A-P])([1-9]|[12][0-9]|30)$/.exec(c);
  if (!m) return null;
  return { row: ROWS.indexOf(m[1]!), col: Number(m[2]) - 1 };
}
export const ALL_COORDS: readonly string[] = ROWS.flatMap((_, r) => Array.from({ length: COLS }, (_, c) => coordOf(r, c)));

/** Grid distance (owner 2026-12-13): max(|row difference|, |column difference|). */
export function distance(a: string, b: string): number {
  const x = parseCoord(a);
  const y = parseCoord(b);
  if (!x || !y) return Infinity;
  return Math.max(Math.abs(x.row - y.row), Math.abs(x.col - y.col));
}

function hslHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/** Synthetic test board — NOT the original colours (hue across columns, lightness down the rows). */
export function syntheticBoard(): HuesBoard {
  const hex = ROWS.flatMap((_, r) => Array.from({ length: COLS }, (_, c) => hslHex((c * 12) % 360, 0.75, 0.2 + (r / (ROWS.length - 1)) * 0.6)));
  return { synthetic: true, hex };
}

let cached: HuesBoard | null = null;

/** The board for this server: the original private dataset when present (and not a test run), else the synthetic one. */
export function loadBoard(): HuesBoard {
  if (cached) return cached;
  if (process.env.VITEST || process.env.HUES_BOARD === 'synthetic') return (cached = syntheticBoard());
  const candidates = [process.env.HUES_BOARD_FILE, resolve(process.cwd(), '../../docs/import/hues-colors.json'), resolve(process.cwd(), 'docs/import/hues-colors.json'), resolve(__dirname, '../../../../../../docs/import/hues-colors.json')].filter(Boolean) as string[];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as { colors?: { coordinate: string; hex: string }[] };
      const hex: string[] = new Array(ALL_COORDS.length).fill('');
      for (const c of data.colors ?? []) {
        const p = parseCoord(c.coordinate);
        if (p && /^#[0-9A-Fa-f]{6}$/.test(c.hex)) hex[p.row * COLS + p.col] = c.hex.toUpperCase();
      }
      if (hex.every(Boolean)) return (cached = { synthetic: false, hex });
    } catch {
      /* unreadable → next candidate / synthetic */
    }
  }
  return (cached = syntheticBoard()); // original dataset missing → synthetic (reported in the views)
}

/** Tests only. */
export function resetBoardCache(): void {
  cached = null;
}
