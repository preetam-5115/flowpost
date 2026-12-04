import { Router } from 'express';
import { query, transaction } from '../db.js';
import { decrypt, encrypt } from '../crypto.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../auth.js';
import { toUsers } from '../realtime.js';
import { mediaType, mediaUpload, removeUpload, storeEncrypted } from '../uploads.js';
import { validId } from '../validate.js';
import { cardSql } from './users.js';
import { assertCanSend, deliver, openDm } from './chats.js';
import { chatScope, loadConversation } from '../chatAccess.js';
import { notify } from '../notify.js';

const router = Router();
router.use(requireAuth);

router.param('id', (req, res, next, id) => {
  if (!validId(id)) throw new HttpError(404, 'Story not found.');
  next();
});

const scopeFor = (authorId) => `friends:${authorId}`;

// Stories this person may see, grouped by author. Your own come first.
router.get('/', async (req, res) => {
  const me = req.user.id;
  const { rows } = await query(
    `SELECT s.id::text AS id, s.audience, s.text, s.background, s.media_type AS "mediaType", s.media_url AS "mediaUrl",
       s.created_at AS "createdAt", s.expires_at AS "expiresAt",
       u.id::text AS "authorId", u.full_name AS "authorName", u.avatar_url AS "authorAvatar",
       EXISTS (SELECT 1 FROM story_views v WHERE v.story_id = s.id AND v.viewer_id = $1) AS seen,
       EXISTS (SELECT 1 FROM story_likes k WHERE k.story_id = s.id AND k.user_id = $1) AS liked,
       CASE WHEN s.author_id = $1 THEN (SELECT count(*)::int FROM story_likes k WHERE k.story_id = s.id) END AS likes
     FROM stories s JOIN users u ON u.id = s.author_id
     WHERE can_view_story(s.id, $1)
       AND NOT EXISTS (SELECT 1 FROM mutes mu WHERE mu.muter_id = $1 AND mu.muted_id = s.author_id)
     ORDER BY s.id`,
    [me],
  );
  const groups = new Map();
  for (const row of rows) {
    const story = { ...row, text: await decrypt(scopeFor(row.authorId), row.text) };
    if (!groups.has(row.authorId)) {
      groups.set(row.authorId, { authorId: row.authorId, authorName: row.authorName, authorAvatar: row.authorAvatar, stories: [] });
    }
    groups.get(row.authorId).stories.push(story);
  }
  const list = [...groups.values()].map((g) => ({ ...g, allSeen: g.stories.every((s) => s.seen) }));
  list.sort((a, b) => (b.authorId === String(me)) - (a.authorId === String(me)) || a.allSeen - b.allSeen);
  res.json({ groups: list });
});

async function storyAudience(authorId, audience) {
  const { rows } = await query('SELECT id FROM users WHERE can_see_audience($1, $2, id)', [authorId, audience]);
  return rows.map((r) => r.id);
}

router.post('/', mediaUpload.single('media'), async (req, res) => {
  const me = req.user.id;
  const text = String(req.body.text || '').trim();
  const audience = req.body.audience === 'close' ? 'close' : 'friends';
  const background = /^#[0-9a-f]{6}$/i.test(req.body.background || '') ? req.body.background : '#12355B';
  if (!text && !req.file) throw new HttpError(400, 'Add a photo, a video or some text.');
  if (text.length > 500) throw new HttpError(400, 'Story text can be up to 500 characters.');

  const scope = scopeFor(me);
  const id = await transaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO stories (author_id, audience, text, background) VALUES ($1, $2, $3, $4) RETURNING id`,
      [me, audience, await encrypt(scope, text), background],
    );
    if (req.file) {
      const url = await storeEncrypted(db, req.file, scope, { story_id: rows[0].id });
      await db.query('UPDATE stories SET media_type = $1, media_url = $2 WHERE id = $3', [mediaType(req.file), url, rows[0].id]);
    }
    return rows[0].id;
  });
  toUsers(await storyAudience(me, audience), 'stories:changed', {});
  res.status(201).json({ id: String(id) });
});

router.post('/:id/view', async (req, res) => {
  const { id } = req.params;
  const me = req.user.id;
  const { rows } = await query('SELECT can_view_story($1, $2) AS yes, (SELECT author_id FROM stories WHERE id = $1) AS author', [id, me]);
  if (!rows[0].yes) throw new HttpError(404, 'Story not found.');
  if (String(rows[0].author) !== String(me)) {
    await query('INSERT INTO story_views (story_id, viewer_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, me]);
  }
  res.json({ ok: true });
});

router.get('/:id/viewers', async (req, res) => {
  const { id } = req.params;
  const owner = await query('SELECT 1 FROM stories WHERE id = $1 AND author_id = $2', [id, req.user.id]);
  if (!owner.rowCount) throw new HttpError(404, 'Story not found.');
  const { rows } = await query(
    `SELECT ${cardSql}, EXISTS (SELECT 1 FROM story_likes k WHERE k.story_id = v.story_id AND k.user_id = u.id) AS liked
     FROM story_views v JOIN users u ON u.id = v.viewer_id WHERE v.story_id = $1 ORDER BY v.viewed_at DESC`,
    [id],
  );
  res.json({ viewers: rows });
});

async function viewableStory(id, viewerId) {
  const { rows } = await query(
    'SELECT id, author_id, text, media_type FROM stories WHERE id = $1 AND can_view_story(id, $2)',
    [id, viewerId],
  );
  if (!rows[0]) throw new HttpError(404, 'This story is no longer available.');
  return rows[0];
}

router.post('/:id/like', async (req, res) => {
  const me = req.user.id;
  const story = await viewableStory(req.params.id, me);
  if (String(story.author_id) === String(me)) throw new HttpError(400, 'You cannot like your own story.');
  const removed = await query('DELETE FROM story_likes WHERE story_id = $1 AND user_id = $2', [story.id, me]);
  if (!removed.rowCount) {
    await query('INSERT INTO story_likes (story_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [story.id, me]);
    await notify({ userId: story.author_id, type: 'story_like', actorId: me });
  }
  res.json({ liked: !removed.rowCount });
});

export const STORY_REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👏'];

// Replies and reactions to a story arrive in the author's DMs, with a preview of the story.
router.post('/:id/reply', async (req, res) => {
  const me = req.user.id;
  const story = await viewableStory(req.params.id, me);
  if (String(story.author_id) === String(me)) throw new HttpError(400, 'This is your own story.');
  const text = String(req.body.text || '').trim();
  const reaction = req.body.reaction ? String(req.body.reaction) : null;
  if (reaction && !STORY_REACTIONS.includes(reaction)) throw new HttpError(400, 'Unknown reaction.');
  if (!reaction && !text) throw new HttpError(400, 'Write a reply first.');
  if (text.length > 1000) throw new HttpError(400, 'Reply is too long (max 1000 characters).');

  const conversationId = await openDm(req.user, story.author_id, { viaStory: true });
  const conv = await loadConversation(conversationId, me);
  await assertCanSend(conv, me);
  const storyText = await decrypt(scopeFor(story.author_id), story.text);
  const previewText = storyText ? storyText.slice(0, 120) : (story.media_type === 'video' ? 'Video story' : 'Photo story');
  const scope = chatScope(conv);
  const { rows } = await query(
    `INSERT INTO messages (conversation_id, sender_id, kind, body, story_id, story_preview, reaction)
     VALUES ($1, $2, 'story', $3, $4, $5, $6) RETURNING id`,
    [conv.id, me, await encrypt(scope, reaction ? '' : text), story.id, await encrypt(scope, previewText), reaction],
  );
  await query('UPDATE conversation_members SET last_read_id = $1 WHERE conversation_id = $2 AND user_id = $3', [rows[0].id, conv.id, me]);
  await deliver(conv, rows[0].id, me);
  res.status(201).json({ conversationId });
});

export async function deleteStory(id) {
  const { rows } = await query('SELECT author_id, audience, media_url FROM stories WHERE id = $1', [id]);
  if (!rows[0]) return;
  const audience = await storyAudience(rows[0].author_id, rows[0].audience);
  await query('DELETE FROM stories WHERE id = $1', [id]);
  await removeUpload(rows[0].media_url);
  toUsers(audience, 'stories:changed', {});
}

router.delete('/:id', async (req, res) => {
  const owner = await query('SELECT 1 FROM stories WHERE id = $1 AND author_id = $2', [req.params.id, req.user.id]);
  if (!owner.rowCount && !req.user.is_admin) throw new HttpError(404, 'Story not found.');
  await deleteStory(req.params.id);
  res.json({ ok: true });
});

export default router;
