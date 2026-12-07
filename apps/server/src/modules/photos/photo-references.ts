import type { Connection, Types } from 'mongoose';

/**
 * Is a Photo still referenced anywhere? (Player.photo, Game.sticker, meme Card.photo,
 * Settings.championSticker.) Imports remove a replaced or just-created photo only when nothing
 * points to it; unrelated photos are never touched.
 */
export async function isPhotoReferenced(conn: Connection, id: Types.ObjectId): Promise<boolean> {
  const db = conn.db!;
  return (
    (await db.collection('players').countDocuments({ photo: id }, { limit: 1 })) > 0 ||
    (await db.collection('games').countDocuments({ sticker: id }, { limit: 1 })) > 0 ||
    (await db.collection('cards').countDocuments({ photo: id }, { limit: 1 })) > 0 ||
    (await db.collection('settings').countDocuments({ championSticker: id }, { limit: 1 })) > 0
  );
}
