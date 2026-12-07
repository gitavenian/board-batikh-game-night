/**
 * SYNTHETIC test images, generated in memory with sharp. No real photos are used anywhere in tests.
 */
import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';

type Rgba = { r: number; g: number; b: number; alpha: number };
const RED: Rgba = { r: 220, g: 40, b: 40, alpha: 1 };

/** Solid-colour image (opaque unless `alpha` < 1). */
export function solid(width: number, height: number, format: 'png' | 'jpeg' | 'webp', color: Rgba = RED): Promise<Buffer> {
  const img = sharp({ create: { width, height, channels: 4, background: color } });
  return (format === 'png' ? img.png() : format === 'jpeg' ? img.jpeg() : img.webp()).toBuffer();
}

/** Random-noise image: practically incompressible, used to test size limits. */
export function noise(width: number, height: number, format: 'png' | 'jpeg' = 'png'): Promise<Buffer> {
  const img = sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } });
  return (format === 'png' ? img.png() : img.jpeg({ quality: 95 })).toBuffer();
}

/** Transparent PNG with an opaque rectangle in the middle (a sticker-like cut-out). */
export async function cutout(width: number, height: number): Promise<Buffer> {
  const inner = await sharp({ create: { width: Math.max(1, Math.floor(width / 2)), height: Math.max(1, Math.floor(height / 2)), channels: 4, background: RED } })
    .png()
    .toBuffer();
  return sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: inner, gravity: 'centre' }])
    .png()
    .toBuffer();
}

/** JPEG with EXIF metadata (incl. an orientation tag that rotates it 90°). */
export function jpegWithExif(width: number, height: number, orientation = 6): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 10, g: 120, b: 200 } } })
    .jpeg()
    .withExif({ IFD0: { Copyright: 'synthetic test fixture', Artist: 'synthetic' } })
    .withMetadata({ orientation })
    .toBuffer();
}

/** Two-frame animated image. */
export async function animated(format: 'webp' | 'gif'): Promise<Buffer> {
  const a = await solid(64, 64, 'png');
  const b = await solid(64, 64, 'png', { r: 0, g: 0, b: 255, alpha: 1 });
  const joined = sharp([a, b], { join: { animated: true } });
  return (format === 'webp' ? joined.webp({ loop: 0 }) : joined.gif({ loop: 0 })).toBuffer();
}

/** Minimal APNG (animated PNG) — a static PNG plus an acTL chunk before IDAT. */
export function animatedPng(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(2, 0); // 2 frames
  const raw = Buffer.from([0, 255, 0, 0, 255, 0, 0, 0, 0, 0, 255, 0, 0, 255]); // 2 rows: filter byte + 2 RGB pixels
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('acTL', actl),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** First half of a valid JPEG (corrupt / truncated upload). */
export async function truncatedJpeg(): Promise<Buffer> {
  const full = await noise(256, 256, 'jpeg');
  return full.subarray(0, Math.floor(full.length / 2));
}

export const garbage = (): Buffer => Buffer.from('definitely not an image, just synthetic text bytes');
