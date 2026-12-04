import { Router } from 'express';
import { loadConversation, chatScope } from '../chatAccess.js';
import { decrypt, postScope } from '../crypto.js';
import { query } from '../db.js';
import { HttpError } from '../errors.js';
import { requireAdmin, requireAuth } from '../auth.js';
import { plainText } from '../sanitize.js';
import { removeUpload } from '../uploads.js';
import { validId } from '../validate.js';
import { deletePost } from './posts.js';
import { deleteStory } from './stories.js';

const router = Router();
router.use(requireAuth);

const REASONS = ['Spam', 'Harassment or bullying', 'Hate or abuse', 'Sexual content', 'Violence or threats', 'A child may be at risk', 'Something else'];

// You can only report what you are able to see.
async function assertVisible(type, id, me) {
  const checks = {
    post: 'SELECT can_view_post($1, $2) AS yes',
    story: 'SELECT can_view_story($1, $2) AS yes',
    reply: `SELECT COALESCE((SELECT can_view_post(r.post_id, $2) AND (r.thread_id IS NULL OR in_friend_circle(t.starter_id, $2))
              FROM replies r LEFT JOIN post_threads t ON t.id = r.thread_id WHERE r.id = $1), FALSE) AS yes`,
    user: 'SELECT EXISTS (SELECT 1 FROM users WHERE id = $1) AND $2::bigint IS NOT NULL AS yes',
  };
  if (type === 'message') {
    const { rows } = await query('SELECT conversation_id FROM messages WHERE id = $1', [id]);
    if (!rows[0]) throw new HttpError(404, 'Not found.');
    await loadConversation(rows[0].conversation_id, me);
    return;
  }
  const { rows } = await query(checks[type], [id, me]);
  if (!rows[0].yes) throw new HttpError(404, 'Not found.');
}

router.post('/', async (req, res) => {
  const { targetType, targetId, reason } = req.body;
  if (!['post', 'reply', 'message', 'story', 'user'].includes(targetType) || !validId(targetId)) {
    throw new HttpError(400, 'Invalid report.');
  }
  if (!REASONS.includes(reason)) throw new HttpError(400, 'Please choose a reason.');
  await assertVisible(targetType, targetId, req.user.id);
  await query(
    'INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES ($1, $2, $3, $4)',
    [req.user.id, targetType, targetId, reason],
  );
  res.status(201).json({ ok: true });
});

/** The reported content, for the reviewing admin only. */
async function describe(type, id) {
  if (type === 'post') {
    const { rows } = await query('SELECT id, title, body, scope, author_id, lobby_id FROM posts WHERE id = $1', [id]);
    if (!rows[0]) return null;
    const scope = postScope(rows[0]);
    const title = await decrypt(scope, rows[0].title);
    const body = plainText(await decrypt(scope, rows[0].body));
    return { authorId: rows[0].author_id, text: [title, body].filter(Boolean).join(' — ') || '(photo or video)', where: rows[0].scope };
  }
  if (type === 'reply') {
    const { rows } = await query(
      `SELECT r.body, r.author_id, r.thread_id, t.starter_id, p.scope, p.author_id AS post_author, p.lobby_id
       FROM replies r JOIN posts p ON p.id = r.post_id LEFT JOIN post_threads t ON t.id = r.thread_id WHERE r.id = $1`,
      [id],
    );
    if (!rows[0]) return null;
    const r = rows[0];
    const scope = r.thread_id ? `friends:${r.starter_id}` : postScope({ scope: r.scope, author_id: r.post_author, lobby_id: r.lobby_id });
    return { authorId: r.author_id, text: await decrypt(scope, r.body), where: r.thread_id ? 'friends thread' : r.scope };
  }
  if (type === 'message') {
    const { rows } = await query(
      `SELECT m.body, m.sender_id, c.id, c.kind, c.lobby_id FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = $1`,
      [id],
    );
    if (!rows[0]) return null;
    return { authorId: rows[0].sender_id, text: (await decrypt(chatScope(rows[0]), rows[0].body)) || '(file)', where: rows[0].kind === 'dm' ? 'DM' : 'lobby chat' };
  }
  if (type === 'story') {
    const { rows } = await query('SELECT text, author_id FROM stories WHERE id = $1', [id]);
    if (!rows[0]) return null;
    return { authorId: rows[0].author_id, text: (await decrypt(`friends:${rows[0].author_id}`, rows[0].text)) || '(photo or video)', where: 'story' };
  }
  const { rows } = await query('SELECT id, full_name, username, bio FROM users WHERE id = $1', [id]);
  if (!rows[0]) return null;
  return { authorId: rows[0].id, text: `${rows[0].full_name} (@${rows[0].username}) ${rows[0].bio}`, where: 'profile' };
}

router.get('/admin', requireAdmin, async (req, res) => {
  const { rows } = await query(
    `SELECT r.id::text AS id, r.target_type AS "targetType", r.target_id::text AS "targetId", r.reason,
       r.created_at AS "createdAt", u.full_name AS "reporterName", u.username AS "reporterUsername"
     FROM reports r JOIN users u ON u.id = r.reporter_id WHERE r.status = 'open' ORDER BY r.id DESC LIMIT 100`,
  );
  const reports = await Promise.all(rows.map(async (report) => {
    const target = await describe(report.targetType, report.targetId);
    const author = target?.authorId
      ? (await query('SELECT full_name, username, suspended_at FROM users WHERE id = $1', [target.authorId])).rows[0]
      : null;
    return {
      ...report,
      content: target?.text ?? '(already removed)',
      where: target?.where ?? '',
      authorId: target?.authorId ? String(target.authorId) : null,
      authorName: author ? `${author.full_name} (@${author.username})` : '',
      suspended: Boolean(author?.suspended_at),
    };
  }));
  res.json({ reports });
});

async function removeContent(type, id) {
  if (type === 'post') {
    const { rows } = await query('SELECT scope FROM posts WHERE id = $1', [id]);
    if (rows[0]) await deletePost(id, rows[0].scope);
  } else if (type === 'reply') {
    await query('DELETE FROM replies WHERE id = $1', [id]);
  } else if (type === 'message') {
    const files = await query('SELECT url FROM message_media WHERE message_id = $1', [id]);
    await query('DELETE FROM messages WHERE id = $1', [id]);
    await Promise.all(files.rows.map((f) => removeUpload(f.url)));
  } else if (type === 'story') {
    await deleteStory(id);
  }
}

router.post('/admin/:id', requireAdmin, async (req, res) => {
  if (!validId(req.params.id)) throw new HttpError(404, 'Report not found.');
  const { rows } = await query('SELECT * FROM reports WHERE id = $1', [req.params.id]);
  const report = rows[0];
  if (!report) throw new HttpError(404, 'Report not found.');
  const { action } = req.body;
  if (!['dismiss', 'remove', 'suspend'].includes(action)) throw new HttpError(400, 'Invalid action.');

  const target = await describe(report.target_type, report.target_id);
  if (action === 'suspend' && target?.authorId) {
    await query('UPDATE users SET suspended_at = now() WHERE id = $1 AND NOT is_admin', [target.authorId]);
  }
  if (action !== 'dismiss') await removeContent(report.target_type, report.target_id);
  await query(
    'UPDATE reports SET status = $1 WHERE target_type = $2 AND target_id = $3 AND status = $4',
    [action === 'dismiss' ? 'dismissed' : 'resolved', report.target_type, report.target_id, 'open'],
  );
  res.json({ ok: true });
});

export default router;
