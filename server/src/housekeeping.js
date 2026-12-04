import { query } from './db.js';
import { removeUpload } from './uploads.js';

// Removes disappearing posts and stories, with their files, once they expire.
export async function purgeExpired() {
  const media = await query(
    `SELECT m.url FROM post_media m JOIN posts p ON p.id = m.post_id WHERE p.expires_at <= now()
     UNION ALL
     SELECT media_url FROM stories WHERE expires_at <= now() AND media_url IS NOT NULL`,
  );
  await query('DELETE FROM posts WHERE expires_at <= now()');
  await query('DELETE FROM stories WHERE expires_at <= now()');
  await Promise.all(media.rows.map((m) => removeUpload(m.url)));
}
