import { Router } from 'express';
import { decryptRange } from '../crypto.js';
import { query } from '../db.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../auth.js';

const router = Router();
router.use(requireAuth);

// Files are decrypted only for someone allowed to see the post, story or message they belong to.
async function canAccess(file, userId) {
  if (file.post_id) return (await query('SELECT can_view_post($1, $2) AS yes', [file.post_id, userId])).rows[0].yes;
  if (file.story_id) return (await query('SELECT can_view_story($1, $2) AS yes', [file.story_id, userId])).rows[0].yes;
  if (file.message_id) {
    const { rows } = await query(
      `SELECT 1 FROM messages m JOIN conversation_members c ON c.conversation_id = m.conversation_id
       WHERE m.id = $1 AND c.user_id = $2`,
      [file.message_id, userId],
    );
    return rows.length > 0;
  }
  return false;
}

// May this file be saved to someone's device? The post's author, or the chat, decides.
async function canDownload(file, userId) {
  if (file.post_id) {
    const { rows } = await query('SELECT allow_download OR author_id = $2 AS yes FROM posts WHERE id = $1', [file.post_id, userId]);
    return Boolean(rows[0]?.yes);
  }
  if (file.message_id) {
    const { rows } = await query(
      `SELECT c.allow_download OR m.sender_id = $2 AS yes FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = $1`,
      [file.message_id, userId],
    );
    return Boolean(rows[0]?.yes);
  }
  if (file.story_id) {
    const { rows } = await query('SELECT author_id = $2 AS yes FROM stories WHERE id = $1', [file.story_id, userId]);
    return Boolean(rows[0]?.yes);
  }
  return false;
}

const EXTENSIONS = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv', 'video/quicktime': 'mov',
};

router.get('/:id', async (req, res) => {
  if (!/^[0-9a-f-]{36}$/.test(req.params.id)) throw new HttpError(404, 'File not found.');
  const { rows } = await query('SELECT * FROM media_files WHERE id = $1', [req.params.id]);
  const file = rows[0];
  if (!file || !(await canAccess(file, req.user.id))) throw new HttpError(404, 'File not found.');

  const download = req.query.download === '1';
  if (download && !(await canDownload(file, req.user.id))) throw new HttpError(403, 'Downloading is turned off for this.');

  const size = Number(file.size);
  let start = 0;
  let end = size - 1;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), size - 1);
    } else {
      start = Math.max(size - Number(range[2]), 0);
    }
    if (start > end || start >= size) {
      res.status(416).set('Content-Range', `bytes */${size}`).end();
      return;
    }
    res.status(206).set('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  res.set({
    'Content-Type': file.mime,
    'Content-Length': String(end - start + 1),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Content-Disposition': download ? `attachment; filename="flowpost-${file.id.slice(0, 8)}.${EXTENSIONS[file.mime] || 'bin'}"` : 'inline',
  });
  await decryptRange({ scope: file.scope, id: file.id, iv: file.iv, start, end, destination: res });
});

export default router;
