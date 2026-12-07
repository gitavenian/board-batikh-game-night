import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { animated, animatedPng, cutout, garbage, jpegWithExif, noise, solid, truncatedJpeg } from '../../../test/fixtures/images';
import { PhotoProcessingError, processImage, verifyStoredPhoto, type ProcessedPhoto } from './image-processing';
import { DEFAULT_PHOTO_LIMITS, resolvePhotoLimits } from './photo-limits';

/** All inputs are synthetic images generated in memory (test/fixtures/images.ts). */

async function decoded(p: ProcessedPhoto) {
  return sharp(p.data).metadata();
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(PhotoProcessingError);
  await expect(promise).rejects.toMatchObject({ code });
}

async function alphaAt(p: ProcessedPhoto, x: number, y: number): Promise<number> {
  const { data, info } = await sharp(p.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return data[(y * info.width + x) * info.channels + 3]!;
}

describe('photo limits (configurable)', () => {
  it('defaults are the approved numbers', () => {
    expect(DEFAULT_PHOTO_LIMITS.avatar).toMatchObject({ width: 512, height: 512, maxBytes: 150_000, targetBytes: 40_000 });
    expect(DEFAULT_PHOTO_LIMITS.sticker).toMatchObject({ width: 512, height: 512, maxBytes: 200_000, targetBytes: 40_000, requireTransparency: true });
    expect(DEFAULT_PHOTO_LIMITS.meme).toMatchObject({ maxWidth: 1600, maxHeight: 1600, maxBytes: 1_000_000, targetBytes: 300_000 });
    expect(DEFAULT_PHOTO_LIMITS.input).toMatchObject({ maxBytes: 20_000_000, maxPixels: 40_000_000 });
  });

  it('any subset can be overridden (object or PHOTO_LIMITS JSON); invalid values are rejected', () => {
    const custom = resolvePhotoLimits('{"meme":{"maxBytes":800000},"avatar":{"width":256,"height":256}}');
    expect(custom.meme.maxBytes).toBe(800_000);
    expect(custom.meme.maxWidth).toBe(1600); // untouched defaults kept
    expect(custom.avatar.width).toBe(256);
    expect(resolvePhotoLimits(undefined)).toEqual(DEFAULT_PHOTO_LIMITS);
    expect(() => resolvePhotoLimits('{not json')).toThrow(/valid JSON/);
    expect(() => resolvePhotoLimits({ meme: { maxBytes: -1 } })).toThrow(/meme.maxBytes/);
    expect(() => resolvePhotoLimits({ avatar: { targetBytes: 200_000 } })).toThrow(/targetBytes must not exceed maxBytes/);
  });
});

describe('processImage — conversion and dimensions', () => {
  it('meme: PNG/JPEG/WebP → one static WebP, at most 1600×1600, aspect ratio preserved', async () => {
    for (const format of ['png', 'jpeg', 'webp'] as const) {
      const p = await processImage(await solid(2000, 1000, format), 'meme');
      expect(p).toMatchObject({ kind: 'meme', mime: 'image/webp', width: 1600, height: 800 });
      expect((await decoded(p)).format).toBe('webp');
    }
    const tall = await processImage(await solid(1000, 4000, 'png'), 'meme');
    expect([tall.width, tall.height]).toEqual([400, 1600]);
  });

  it('meme: smaller images are never enlarged', async () => {
    const p = await processImage(await solid(800, 600, 'jpeg'), 'meme');
    expect([p.width, p.height]).toEqual([800, 600]);
  });

  it('avatar: always exactly 512×512 (centre crop by default), small inputs are scaled up', async () => {
    const wide = await processImage(await solid(1024, 768, 'jpeg'), 'avatar');
    expect([wide.width, wide.height, wide.hasAlpha]).toEqual([512, 512, false]);
    const tiny = await processImage(await solid(100, 100, 'png'), 'avatar');
    expect([tiny.width, tiny.height]).toEqual([512, 512]);
  });

  it('avatar fit is configurable: "contain" keeps the whole image on a transparent square', async () => {
    const limits = resolvePhotoLimits({ avatar: { fit: 'contain' } });
    const p = await processImage(await solid(1024, 512, 'jpeg'), 'avatar', limits);
    expect([p.width, p.height, p.hasAlpha]).toEqual([512, 512, true]);
    expect(await alphaAt(p, 256, 10)).toBe(0); // padding above the 512×256 image
    expect(await alphaAt(p, 256, 256)).toBe(255);
  });

  it('sticker: 512×512 transparent canvas, aspect ratio and transparency preserved', async () => {
    const p = await processImage(await cutout(300, 600), 'sticker'); // tall cut-out → 256×512 inside the canvas
    expect([p.width, p.height, p.hasAlpha]).toEqual([512, 512, true]);
    expect(await alphaAt(p, 0, 0)).toBe(0); // corner transparent
    expect(await alphaAt(p, 50, 256)).toBe(0); // side padding transparent (content spans x=128..384)
    expect(await alphaAt(p, 256, 256)).toBe(255); // centre of the opaque shape
  });

  it('sticker: a fully opaque square has no transparency → rejected (configurable)', async () => {
    await expectCode(processImage(await solid(512, 512, 'png'), 'sticker'), 'noTransparency');
    const relaxed = resolvePhotoLimits({ sticker: { requireTransparency: false } });
    const p = await processImage(await solid(512, 512, 'png'), 'sticker', relaxed);
    expect(p.hasAlpha).toBe(false);
  });

  it('limits are configurable: a 256×256 avatar setting produces 256×256', async () => {
    const p = await processImage(await solid(900, 900, 'png'), 'avatar', resolvePhotoLimits({ avatar: { width: 256, height: 256 } }));
    expect([p.width, p.height]).toEqual([256, 256]);
  });
});

describe('processImage — metadata, fingerprint and compression', () => {
  it('strips EXIF/XMP/ICC metadata and applies the EXIF rotation', async () => {
    const input = await jpegWithExif(400, 200, 6); // orientation 6 = rotate 90°
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const p = await processImage(input, 'meme');
    const m = await decoded(p);
    expect([p.width, p.height]).toEqual([200, 400]); // rotated
    expect(m.exif).toBeUndefined();
    expect(m.xmp).toBeUndefined();
    expect(m.icc).toBeUndefined();
    expect(m.orientation).toBeUndefined();
  });

  it('every derived field matches the stored bytes (metadata accuracy)', async () => {
    const p = await processImage(await cutout(700, 500), 'sticker');
    const m = await decoded(p);
    expect(p.width).toBe(m.width);
    expect(p.height).toBe(m.height);
    expect(p.hasAlpha).toBe(!!m.hasAlpha);
    expect(p.size).toBe(p.data.length);
    expect(m.pages ?? 1).toBe(1);
    expect(p.sha256).toBe(createHash('sha256').update(p.data).digest('hex'));
    expect(p.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifyStoredPhoto(p)).toEqual([]);
  });

  it('fingerprint: identical input → identical sha256; different image → different sha256', async () => {
    const input = await solid(640, 480, 'png');
    const a = await processImage(input, 'meme');
    const b = await processImage(input, 'meme');
    const c = await processImage(await solid(640, 480, 'png', { r: 1, g: 2, b: 3, alpha: 1 }), 'meme');
    expect(a.sha256).toBe(b.sha256);
    expect(a.sha256).not.toBe(c.sha256);
  });

  it('meets the compression targets for simple images and stays within the hard limits for hard ones', async () => {
    const avatar = await processImage(await solid(800, 800, 'png'), 'avatar');
    expect(avatar.size).toBeLessThanOrEqual(DEFAULT_PHOTO_LIMITS.avatar.targetBytes);
    // Random noise is the worst case (it barely compresses). A full 1600×1200 noise image does not fit
    // 1 MB even at the lowest quality and is correctly rejected (see the "tooLarge" test below);
    // a 1024×768 noise image must still fit within the hard limit.
    const hardMeme = await processImage(await noise(1024, 768), 'meme');
    expect(hardMeme.size).toBeLessThanOrEqual(DEFAULT_PHOTO_LIMITS.meme.maxBytes);
    const hardAvatar = await processImage(await noise(512, 512), 'avatar');
    expect(hardAvatar.size).toBeLessThanOrEqual(DEFAULT_PHOTO_LIMITS.avatar.maxBytes);
  }, 30_000);

  it('rejects an image that cannot fit the size limit even at the lowest quality', async () => {
    const tight = resolvePhotoLimits({ meme: { maxBytes: 20_000, targetBytes: 10_000 } });
    // 800×800 random noise cannot reach 20 000 bytes even at the lowest quality → same rule as with a
    // full-size image, at a quarter of the CPU cost (this test used to dominate parallel test runs).
    await expectCode(processImage(await noise(800, 800), 'meme', tight), 'tooLarge');
  }, 30_000);
});

describe('processImage — invalid input', () => {
  it('rejects empty, garbage, truncated and unsupported images', async () => {
    await expectCode(processImage(Buffer.alloc(0), 'meme'), 'empty');
    await expect(processImage(garbage(), 'meme')).rejects.toMatchObject({ code: expect.stringMatching(/unsupportedFormat|corrupt/) });
    await expectCode(processImage(await truncatedJpeg(), 'meme'), 'corrupt');
    const staticGif = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#ff0000' } }).gif().toBuffer();
    await expectCode(processImage(staticGif, 'meme'), 'unsupportedFormat');
  });

  it('rejects animated WebP and animated PNG (APNG)', async () => {
    await expectCode(processImage(await animated('webp'), 'meme'), 'animated');
    await expectCode(processImage(animatedPng(), 'meme'), 'animated');
  });

  it('enforces the configurable input byte and pixel limits before decoding', async () => {
    const input = await solid(200, 200, 'png');
    await expectCode(processImage(input, 'meme', resolvePhotoLimits({ input: { maxBytes: 100 } })), 'inputTooLarge');
    await expectCode(processImage(input, 'meme', resolvePhotoLimits({ input: { maxPixels: 10_000 } })), 'tooManyPixels');
  });
});
