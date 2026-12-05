import { Schema, type InferSchemaType } from 'mongoose';

/** design.md Topic 10 — Photo: one WebP per upload, own collection so normal queries never load images. */
export const PHOTO_MODEL = 'Photo';
export const PHOTO_KINDS = ['avatar', 'sticker', 'meme'] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];

/** Max stored width per kind (design.md Topic 10). */
export const PHOTO_MAX_WIDTH: Record<PhotoKind, number> = { avatar: 512, sticker: 512, meme: 1600 };

export function isWebp(data: Buffer): boolean {
  return data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
}

export const PhotoSchema = new Schema(
  {
    /** Image bytes — excluded from queries unless explicitly selected. */
    data: { type: Buffer, required: true, select: false },
    mime: { type: String, enum: ['image/webp'], default: 'image/webp' },
    kind: { type: String, enum: PHOTO_KINDS, required: true },
    width: { type: Number, required: true, min: 1, validate: Number.isInteger },
    height: { type: Number, required: true, min: 1, validate: Number.isInteger },
    size: { type: Number, required: true, min: 1 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

PhotoSchema.pre('validate', function () {
  const kind = this.kind as PhotoKind;
  if (this.data && !isWebp(this.data)) this.invalidate('data', 'Photo data must be WebP');
  if (this.data && this.size !== this.data.length) this.invalidate('size', 'size must equal the byte length of data');
  if (kind in PHOTO_MAX_WIDTH && this.width > PHOTO_MAX_WIDTH[kind]) {
    this.invalidate('width', `${kind} photos are at most ${PHOTO_MAX_WIDTH[kind]}px wide`);
  }
});

export type PhotoDoc = InferSchemaType<typeof PhotoSchema>;
