import { z } from 'zod';

/**
 * Every Photo number in one place (owner-approved 2026-12-06). All values are configurable:
 * defaults below, overridable at start-up with the PHOTO_LIMITS environment variable (JSON, any
 * subset), e.g. PHOTO_LIMITS={"meme":{"maxBytes":800000}}.
 * Sizes are in bytes, decimal (150 000 bytes = "150 KB"), like the content specs.
 * "targetBytes" are the existing compression targets (design.md Topic 10): the encoder aims for
 * them; "maxBytes" are hard limits.
 */
const positiveInt = z.number().int().positive();
const quality = z.number().int().min(1).max(100);

export const photoLimitsSchema = z
  .object({
    /** What an upload may be BEFORE processing. */
    input: z
      .object({
        maxBytes: positiveInt.default(20_000_000),
        /** width × height of the decoded input (protects memory). */
        maxPixels: positiveInt.default(40_000_000),
      })
      .prefault({}),
    encoding: z
      .object({
        qualityStart: quality.default(82),
        qualityMin: quality.default(40),
        qualityStep: positiveInt.default(6),
        /** libwebp effort 0 (fast) … 6 (smallest). */
        effort: z.number().int().min(0).max(6).default(4),
      })
      .prefault({}),
    avatar: z
      .object({
        width: positiveInt.default(512),
        height: positiveInt.default(512),
        maxBytes: positiveInt.default(150_000),
        targetBytes: positiveInt.default(40_000),
        /** cover = fill the square, centre-crop the excess · contain = fit inside, transparent padding. */
        fit: z.enum(['cover', 'contain']).default('cover'),
      })
      .prefault({}),
    sticker: z
      .object({
        width: positiveInt.default(512),
        height: positiveInt.default(512),
        maxBytes: positiveInt.default(200_000),
        targetBytes: positiveInt.default(40_000),
        /** Stickers must keep transparency (a fully opaque sticker would be stored without alpha). */
        requireTransparency: z.boolean().default(true),
      })
      .prefault({}),
    meme: z
      .object({
        maxWidth: positiveInt.default(1600),
        maxHeight: positiveInt.default(1600),
        maxBytes: positiveInt.default(1_000_000),
        targetBytes: positiveInt.default(300_000),
      })
      .prefault({}),
  })
  .superRefine((l, ctx) => {
    for (const kind of ['avatar', 'sticker', 'meme'] as const) {
      if (l[kind].targetBytes > l[kind].maxBytes) {
        ctx.addIssue({ code: 'custom', path: [kind, 'targetBytes'], message: 'targetBytes must not exceed maxBytes' });
      }
    }
    if (l.encoding.qualityMin > l.encoding.qualityStart) {
      ctx.addIssue({ code: 'custom', path: ['encoding', 'qualityMin'], message: 'qualityMin must not exceed qualityStart' });
    }
  });

export type PhotoLimits = z.infer<typeof photoLimitsSchema>;
export type PhotoLimitsInput = z.input<typeof photoLimitsSchema>;

export const DEFAULT_PHOTO_LIMITS: PhotoLimits = photoLimitsSchema.parse({});

/** Parses limits from an object or JSON text (PHOTO_LIMITS). Throws a readable error. */
export function resolvePhotoLimits(raw: PhotoLimitsInput | string | undefined): PhotoLimits {
  let value: unknown = raw ?? {};
  if (typeof raw === 'string') {
    if (raw.trim() === '') value = {};
    else {
      try {
        value = JSON.parse(raw);
      } catch {
        throw new Error('PHOTO_LIMITS must be valid JSON');
      }
    }
  }
  const parsed = photoLimitsSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid PHOTO_LIMITS: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}

/** Limits used by the Photo schema validation (set once at start-up; tests may change it). */
let activeLimits: PhotoLimits = DEFAULT_PHOTO_LIMITS;

export function getPhotoLimits(): PhotoLimits {
  return activeLimits;
}

export function setPhotoLimits(limits: PhotoLimits): void {
  activeLimits = limits;
}
