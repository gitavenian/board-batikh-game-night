import sharp from 'sharp';

/**
 * Neutral test image for the pre-game connection check (2026-12-09): a small snowflake, generated in
 * memory (never stored, no branding). Served through the normal signed /photos route under a reserved
 * id, so the check exercises exactly the image path the game uses (signature, CORP/Referer rules).
 */
export const CHECK_IMAGE_ID = '000000000000000000000c4e';

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="-48 -48 96 96">
<rect x="-48" y="-48" width="96" height="96" rx="20" fill="#1b4d8c"/>
<g stroke="#ffffff" stroke-width="6" stroke-linecap="round">${[0, 60, 120].map((a) => `<line x1="0" y1="-30" x2="0" y2="30" transform="rotate(${a})"/>`).join('')}</g>
<circle r="7" fill="#ffd34d"/></svg>`;

let cached: Promise<Buffer> | null = null;
export function checkImage(): Promise<Buffer> {
  cached ??= sharp(Buffer.from(SVG)).webp({ quality: 90 }).toBuffer();
  return cached;
}
