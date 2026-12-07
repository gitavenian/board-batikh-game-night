import { Schema, type InferSchemaType } from 'mongoose';
import { PHOTO_KINDS, verifyStoredPhoto, type PhotoKind } from '../image-processing';
import { getPhotoLimits } from '../photo-limits';

/**
 * design.md Topic 10 — Photo: ONE static WebP per image, in its own collection so normal queries
 * never load image bytes. Player.photo, Game.sticker and meme cards point here.
 *
 * Every field is derived from the stored bytes (use processImage() to create one) and verified
 * against the actual decoded image before insert. Photos are immutable: replacing an image means
 * creating a new Photo and re-pointing the reference — every update path is rejected.
 */
export const PHOTO_MODEL = 'Photo';
export { PHOTO_KINDS, type PhotoKind };

export const SHA256_HEX = /^[0-9a-f]{64}$/;

export const PhotoSchema = new Schema(
  {
    /** Image bytes — excluded from queries unless explicitly selected (`.select('+data')`). */
    data: { type: Buffer, required: true, select: false, immutable: true },
    mime: { type: String, enum: ['image/webp'], default: 'image/webp', immutable: true },
    kind: { type: String, enum: PHOTO_KINDS, required: true, immutable: true },
    width: { type: Number, required: true, min: 1, validate: Number.isInteger, immutable: true },
    height: { type: Number, required: true, min: 1, validate: Number.isInteger, immutable: true },
    size: { type: Number, required: true, min: 1, immutable: true },
    /** Derived from the stored WebP (stickers must keep transparency). */
    hasAlpha: { type: Boolean, required: true, immutable: true },
    /** SHA-256 of the stored bytes (lowercase hex): duplicates, integrity, caching. NOT unique. */
    sha256: { type: String, required: true, match: [SHA256_HEX, 'sha256 must be 64 lowercase hex characters'], immutable: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

/** Non-unique: the same image may legitimately be stored more than once. */
PhotoSchema.index({ sha256: 1 });

/** Before insert: decode the real bytes and check every field and the kind rules. */
PhotoSchema.pre('validate', async function () {
  if (!this.isNew) return; // existing photos cannot change (immutable fields, update hooks below)
  if (!this.data) return; // "required" reports the missing data
  const issues = await verifyStoredPhoto(
    {
      kind: this.kind,
      data: this.data,
      mime: this.mime,
      width: this.width,
      height: this.height,
      size: this.size,
      hasAlpha: this.hasAlpha,
      sha256: this.sha256,
    },
    getPhotoLimits(),
  );
  for (const issue of issues) {
    const sep = issue.indexOf(':');
    const path = issue.slice(0, sep).split('/')[0]!.trim();
    this.invalidate(PhotoSchema.path(path) ? path : 'data', issue.slice(sep + 1).trim());
  }
});

const IMMUTABLE_MESSAGE = 'Photos are immutable: create a new Photo with processImage() and re-point the reference instead';

/** Block every query-level update/replace (they would bypass document validation). */
for (const op of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace'] as const) {
  PhotoSchema.pre(op, function () {
    throw new Error(IMMUTABLE_MESSAGE);
  });
}

/** bulkWrite does not run query middleware — only insertOne (validated like create) is allowed. */
PhotoSchema.pre('bulkWrite', function (ops: unknown) {
  const list = Array.isArray(ops) ? (ops as Record<string, unknown>[]) : [];
  if (list.some((op) => Object.keys(op).some((key) => key !== 'insertOne' && key !== 'deleteOne' && key !== 'deleteMany'))) {
    throw new Error(IMMUTABLE_MESSAGE);
  }
});

export type PhotoDoc = InferSchemaType<typeof PhotoSchema>;
