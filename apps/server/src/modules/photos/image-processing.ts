import { createHash } from 'node:crypto';
import sharp, { type Metadata, type OutputInfo } from 'sharp';
import { getPhotoLimits, type PhotoLimits } from './photo-limits';

/**
 * Reusable image processing for Photo documents (design.md Topic 10 + owner-approved limits).
 *
 *   input (JPEG / PNG / WebP, any size within the input limits)
 *     → decode & check (real format, real dimensions, not animated, not corrupt)
 *     → auto-rotate by EXIF orientation
 *     → resize per kind (aspect ratio always preserved, never stretched)
 *     → encode ONE static WebP, highest quality that meets the compression target
 *     → all metadata (EXIF, XMP, ICC, GPS…) dropped
 *     → re-decode the result to verify it, sha256 of the stored bytes
 *
 * Nothing here trusts uploader-supplied numbers: width, height, size, hasAlpha and sha256 are all
 * derived from the final bytes.
 */

export const PHOTO_KINDS = ['avatar', 'sticker', 'meme'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];
export const ACCEPTED_INPUT_FORMATS = ['jpeg', 'png', 'webp'] as const;

export type PhotoErrorCode =
  | 'empty'
  | 'inputTooLarge'
  | 'tooManyPixels'
  | 'unsupportedFormat'
  | 'corrupt'
  | 'animated'
  | 'tooLarge'
  | 'noTransparency'
  | 'notStorableAsIs';

export class PhotoProcessingError extends Error {
  constructor(
    readonly code: PhotoErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PhotoProcessingError';
  }
}

/** Everything a Photo document needs, derived from the final stored bytes. */
export interface ProcessedPhoto {
  kind: PhotoKind;
  data: Buffer;
  mime: 'image/webp';
  width: number;
  height: number;
  size: number;
  hasAlpha: boolean;
  sha256: string;
}

export function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** APNG: libvips decodes only the first frame, so detect the animation chunk ourselves. */
function isAnimatedPng(input: Buffer): boolean {
  const actl = input.indexOf('acTL', 8, 'ascii');
  const idat = input.indexOf('IDAT', 8, 'ascii');
  return actl !== -1 && (idat === -1 || actl < idat);
}

function decodeError(error: unknown, limits: PhotoLimits): PhotoProcessingError {
  const message = error instanceof Error ? error.message : String(error);
  if (/pixel limit/i.test(message)) {
    return new PhotoProcessingError('tooManyPixels', `Image has more than ${limits.input.maxPixels} pixels`);
  }
  if (/unsupported image format/i.test(message)) {
    return new PhotoProcessingError('unsupportedFormat', 'Not a supported image (JPEG, PNG or WebP)');
  }
  return new PhotoProcessingError('corrupt', 'The image is damaged or cannot be decoded');
}

/** Converts an uploaded JPEG/PNG/WebP into the one stored WebP for this kind. Throws PhotoProcessingError. */
export async function processImage(input: Buffer, kind: PhotoKind, limits: PhotoLimits = getPhotoLimits()): Promise<ProcessedPhoto> {
  if (!Buffer.isBuffer(input) || input.length === 0) throw new PhotoProcessingError('empty', 'No image data');
  if (input.length > limits.input.maxBytes) {
    throw new PhotoProcessingError('inputTooLarge', `Upload is ${input.length} bytes; the limit is ${limits.input.maxBytes}`);
  }
  const decodeOptions = { limitInputPixels: limits.input.maxPixels, failOn: 'warning' as const };

  // 1. Inspect the real file (header-level) before any heavy work.
  let meta: Metadata;
  try {
    meta = await sharp(input, decodeOptions).metadata();
  } catch (error) {
    throw decodeError(error, limits);
  }
  if (!meta.format || !(ACCEPTED_INPUT_FORMATS as readonly string[]).includes(meta.format)) {
    throw new PhotoProcessingError('unsupportedFormat', `Format "${meta.format ?? 'unknown'}" is not accepted (JPEG, PNG or WebP)`);
  }
  if ((meta.pages ?? 1) > 1 || (meta.format === 'png' && isAnimatedPng(input))) {
    throw new PhotoProcessingError('animated', 'Animated images are not accepted');
  }
  if (!meta.width || !meta.height) throw new PhotoProcessingError('corrupt', 'Image has no dimensions');
  if (meta.width * meta.height > limits.input.maxPixels) {
    throw new PhotoProcessingError('tooManyPixels', `Image has ${meta.width * meta.height} pixels; the limit is ${limits.input.maxPixels}`);
  }

  // 2. Decode fully (catches truncated/corrupt data), orient, resize per kind → raw pixels.
  let pipeline = sharp(input, decodeOptions).rotate(); // apply EXIF orientation, then it is dropped
  if (kind === 'avatar') {
    const a = limits.avatar;
    pipeline =
      a.fit === 'cover'
        ? pipeline.resize(a.width, a.height, { fit: 'cover', position: 'centre' })
        : pipeline.ensureAlpha().resize(a.width, a.height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
  } else if (kind === 'sticker') {
    const s = limits.sticker;
    pipeline = pipeline.ensureAlpha().resize(s.width, s.height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
  } else {
    const m = limits.meme;
    pipeline = pipeline.resize(m.maxWidth, m.maxHeight, { fit: 'inside', withoutEnlargement: true });
  }
  let raw: { data: Buffer; info: OutputInfo };
  try {
    raw = await pipeline.raw().toBuffer({ resolveWithObject: true });
  } catch (error) {
    throw decodeError(error, limits);
  }

  // 3. Encode: highest quality that meets the target; fall back to the smallest within the hard limit.
  const kindLimits = limits[kind];
  const { qualityStart, qualityMin, qualityStep, effort } = limits.encoding;
  let chosen: Buffer | undefined;
  for (let q = qualityStart; q >= qualityMin; q -= qualityStep) {
    const encoded = await sharp(raw.data, { raw: { width: raw.info.width, height: raw.info.height, channels: raw.info.channels } })
      .webp({ quality: q, alphaQuality: 90, effort, smartSubsample: true })
      .toBuffer();
    chosen = encoded;
    if (encoded.length <= kindLimits.targetBytes) break;
    if (q - qualityStep < qualityMin) break;
  }
  if (!chosen || chosen.length > kindLimits.maxBytes) {
    throw new PhotoProcessingError('tooLarge', `Even at the lowest quality the ${kind} is ${chosen?.length ?? 0} bytes; the limit is ${kindLimits.maxBytes}`);
  }

  // 4. Verify the stored bytes and derive every field from them.
  const out = await sharp(chosen).metadata();
  const processed: ProcessedPhoto = {
    kind,
    data: chosen,
    mime: 'image/webp',
    width: out.width!,
    height: out.height!,
    size: chosen.length,
    hasAlpha: !!out.hasAlpha,
    sha256: sha256Hex(chosen),
  };
  if (kind === 'sticker' && limits.sticker.requireTransparency && !processed.hasAlpha) {
    throw new PhotoProcessingError('noTransparency', 'Stickers need transparent areas (this image is fully opaque)');
  }
  const issues = await verifyStoredPhoto(processed, limits);
  if (issues.length) throw new PhotoProcessingError('corrupt', `Processed image failed verification: ${issues.join('; ')}`);
  return processed;
}

/**
 * Accepts an image that is ALREADY a valid stored photo, keeping its exact bytes (no re-encoding,
 * no quality loss). Every field is derived from the bytes and the full Photo validation is run
 * (WebP, static, no metadata, kind dimensions/size/transparency). Anything that would need
 * conversion is rejected with the reasons — use processImage() for those instead.
 */
export async function acceptValidWebp(data: Buffer, kind: PhotoKind, limits: PhotoLimits = getPhotoLimits()): Promise<ProcessedPhoto> {
  if (!Buffer.isBuffer(data) || data.length === 0) throw new PhotoProcessingError('empty', 'No image data');
  if (data.length > limits.input.maxBytes) {
    throw new PhotoProcessingError('inputTooLarge', `Image is ${data.length} bytes; the limit is ${limits.input.maxBytes}`);
  }
  let meta: Metadata;
  try {
    meta = await sharp(data, { limitInputPixels: limits.input.maxPixels, failOn: 'warning' }).metadata();
  } catch (error) {
    throw decodeError(error, limits);
  }
  const photo: ProcessedPhoto = {
    kind,
    data,
    mime: 'image/webp',
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    size: data.length,
    hasAlpha: !!meta.hasAlpha,
    sha256: sha256Hex(data),
  };
  const issues = await verifyStoredPhoto(photo, limits);
  if (issues.length) throw new PhotoProcessingError('notStorableAsIs', `Cannot be stored as-is: ${issues.join('; ')}`);
  return photo;
}

export interface StoredPhotoFields {
  kind: string;
  data: Buffer;
  mime?: string | null;
  width?: number | null;
  height?: number | null;
  size?: number | null;
  hasAlpha?: boolean | null;
  sha256?: string | null;
}

/**
 * Checks a stored photo against its ACTUAL bytes and the kind rules. Returns problems (empty = valid).
 * Used by processImage (self-check) and by the Photo schema before every insert.
 */
export async function verifyStoredPhoto(photo: StoredPhotoFields, limits: PhotoLimits = getPhotoLimits()): Promise<string[]> {
  const issues: string[] = [];
  const data = photo.data;
  if (!Buffer.isBuffer(data) || data.length === 0) return ['data: missing image bytes'];
  if (photo.mime && photo.mime !== 'image/webp') issues.push('mime: only image/webp is stored');

  let meta: Metadata;
  try {
    meta = await sharp(data, { failOn: 'warning' }).metadata();
    await sharp(data, { failOn: 'warning' }).raw().toBuffer(); // full decode: catches corrupt bytes
  } catch {
    return [...issues, 'data: not a decodable image'];
  }
  if (meta.format !== 'webp') issues.push(`data: stored image must be WebP (found ${meta.format ?? 'unknown'})`);
  if ((meta.pages ?? 1) > 1) issues.push('data: animated images are not stored');
  if (photo.width !== meta.width) issues.push(`width: says ${photo.width}, image is ${meta.width}`);
  if (photo.height !== meta.height) issues.push(`height: says ${photo.height}, image is ${meta.height}`);
  if (photo.size !== data.length) issues.push(`size: says ${photo.size}, data is ${data.length} bytes`);
  if (photo.hasAlpha !== !!meta.hasAlpha) issues.push(`hasAlpha: says ${photo.hasAlpha}, image ${meta.hasAlpha ? 'has' : 'has no'} alpha`);
  if (photo.sha256 !== sha256Hex(data)) issues.push('sha256: does not match the image bytes');
  if (meta.exif || meta.xmp || meta.iptc) issues.push('data: metadata must be stripped');

  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (photo.kind === 'avatar') {
    const a = limits.avatar;
    if (w !== a.width || h !== a.height) issues.push(`width/height: avatars are exactly ${a.width}×${a.height} (image is ${w}×${h})`);
    if (data.length > a.maxBytes) issues.push(`size: avatars are at most ${a.maxBytes} bytes`);
  } else if (photo.kind === 'sticker') {
    const s = limits.sticker;
    if (w !== s.width || h !== s.height) issues.push(`width/height: stickers are exactly ${s.width}×${s.height} (image is ${w}×${h})`);
    if (data.length > s.maxBytes) issues.push(`size: stickers are at most ${s.maxBytes} bytes`);
    if (s.requireTransparency && !meta.hasAlpha) issues.push('hasAlpha: stickers must keep transparency');
  } else if (photo.kind === 'meme') {
    const m = limits.meme;
    if (w > m.maxWidth || h > m.maxHeight) issues.push(`width/height: memes are at most ${m.maxWidth}×${m.maxHeight} (image is ${w}×${h})`);
    if (data.length > m.maxBytes) issues.push(`size: memes are at most ${m.maxBytes} bytes`);
  } else {
    issues.push(`kind: unknown photo kind "${photo.kind}"`);
  }
  return issues;
}
