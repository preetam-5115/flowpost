import { Router } from 'express';
import { query, transaction } from '../db.js';
import { decrypt, encrypt, postScope } from '../crypto.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../auth.js';
import { notify, notifyMentions } from '../notify.js';
import { emitPost, toUsers } from '../realtime.js';
import { cleanBody, hasText, plainText } from '../sanitize.js';
import { mediaType, mediaUpload, removeUpload, storeEncrypted } from '../uploads.js';
import { validId } from '../validate.js';

const router = Router();
router.use(requireAuth);

const PAGE_SIZE = 20;
const MAX_MEDIA = 20;
const SEARCH_WINDOW = 5000; // text is encrypted, so search decrypts this many recent posts

// $1 is always the viewer's user id.
const POST_SELECT = `
  SELECT p.id::text AS id, p.title, p.body, p.created_at AS "createdAt",
    p.scope, p.audience, p.expires_at AS "expiresAt",
    p.allow_repost AS "allowRepost", p.allow_download AS "allowDownload",
    p.lobby_id::text AS "lobbyId", l.name AS "lobbyName",
    t.name AS topic,
    u.id::text AS "authorId", u.username AS author, u.full_name AS "authorName", u.avatar_url AS "authorAvatar",
    (u.id = $1) AS "isOwn",
    (SELECT count(*)::int FROM reposts r WHERE r.post_id = p.id) AS reposts,
    (SELECT r.visibility FROM reposts r WHERE r.post_id = p.id AND r.user_id = $1) AS "myRepost",
    COALESCE((
      SELECT json_agg(x) FROM (
        SELECT ru.id::text AS id, ru.full_name AS name, r.visibility FROM reposts r JOIN users ru ON ru.id = r.user_id
        WHERE r.post_id = p.id AND can_see_repost(r.user_id, r.visibility, $1)
        ORDER BY (r.user_id = $1) DESC, are_friends(r.user_id, $1) DESC, r.created_at DESC LIMIT 3
      ) x
    ), '[]') AS "repostedBy",
    (SELECT count(*)::int FROM post_votes v WHERE v.post_id = p.id AND v.value = 1) AS likes,
    (SELECT count(*)::int FROM replies r WHERE r.post_id = p.id AND r.thread_id IS NULL) AS "replyCount",
    (SELECT count(*)::int FROM post_votes v WHERE v.post_id = p.id AND v.value = -1) AS dislikes,
    COALESCE((SELECT v.value FROM post_votes v WHERE v.post_id = p.id AND v.user_id = $1), 0)::int AS "myVote",
    EXISTS (SELECT 1 FROM saved_posts s WHERE s.post_id = p.id AND s.user_id = $1) AS saved,
    (SELECT count(*)::int FROM post_votes v
       JOIN friend_edges e ON e.friend_id = v.user_id AND e.user_id = $1
       JOIN users fu ON fu.id = v.user_id AND fu.share_activity
     WHERE v.post_id = p.id AND v.value = 1) AS "friendLikes",
    COALESCE((
      SELECT json_agg(json_build_object('type', m.type, 'url', m.url) ORDER BY m.position)
      FROM post_media m WHERE m.post_id = p.id
    ), '[]') AS media
  FROM posts p
  JOIN users u ON u.id = p.author_id
  LEFT JOIN topics t ON t.id = p.topic_id
  LEFT JOIN lobbies l ON l.id = p.lobby_id`;

/** Decrypts posts and adds only the replies and polls this viewer may see. */
async function hydrate(rows, viewerId) {
  if (!rows.length) return rows;
  const ids = rows.map((p) => p.id);
  const replies = await query(
    `SELECT r.id::text AS id, r.post_id::text AS "postId", r.body,
       r.created_at AS "createdAt", u.id::text AS "authorId", u.username AS author, u.full_name AS "authorName", u.avatar_url AS "authorAvatar"
     FROM replies r JOIN users u ON u.id = r.author_id
     WHERE r.post_id = ANY($1) AND r.thread_id IS NULL AND NOT is_blocked(r.author_id, $2)
     ORDER BY r.id`,
    [ids, viewerId],
  );
  const options = await query(
    `SELECT o.id::text AS id, o.post_id::text AS "postId", o.label,
       (SELECT count(*)::int FROM poll_votes v WHERE v.option_id = o.id) AS votes,
       EXISTS (SELECT 1 FROM poll_votes v WHERE v.option_id = o.id AND v.user_id = $2) AS mine
     FROM poll_options o WHERE o.post_id = ANY($1) ORDER BY o.position`,
    [ids, viewerId],
  );

  return Promise.all(rows.map(async (row) => {
    const scope = postScope(row);
    const post = { ...row, title: await decrypt(scope, row.title), body: await decrypt(scope, row.body) };
    post.poll = await Promise.all(options.rows.filter((o) => o.postId === row.id)
      .map(async (o) => ({ ...o, label: await decrypt(scope, o.label) })));
    post.replies = await Promise.all(replies.rows.filter((r) => r.postId === row.id)
      .map(async (r) => ({ ...r, body: await decrypt(scope, r.body) })));
    return post;
  }));
}

async function getPost(id, viewerId) {
  const { rows } = await query(`${POST_SELECT} WHERE p.id = $2 AND can_view_post(p.id, $1)`, [viewerId, id]);
  if (!rows[0]) throw new HttpError(404, 'Post not found.');
  return (await hydrate(rows, viewerId))[0];
}

/** Basic row, only if this viewer may see the post. Hidden and missing look identical. */
async function visiblePost(id, viewerId) {
  const { rows } = await query(
    'SELECT id, scope, audience, author_id, lobby_id FROM posts WHERE id = $1 AND can_view_post(id, $2)',
    [id, viewerId],
  );
  if (!rows[0]) throw new HttpError(404, 'Post not found.');
  return rows[0];
}

router.param('id', (req, res, next, id) => {
  if (!validId(id)) throw new HttpError(404, 'Post not found.');
  next();
});

async function topicIdFor(db, rawName) {
  const name = String(rawName || '').trim().replace(/\s+/g, ' ') || 'General';
  if (name.length > 24) throw new HttpError(400, 'Topic name is too long (max 24 characters).');
  await db.query('INSERT INTO topics (name) VALUES ($1) ON CONFLICT DO NOTHING', [name]);
  const { rows } = await db.query('SELECT id FROM topics WHERE lower(name) = lower($1)', [name]);
  return rows[0].id;
}

router.get('/', async (req, res) => {
  const me = req.user.id;
  const { scope, sort, topic, view, lobbyId, authorId, feed } = req.query;
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const params = [me];
  const add = (value) => {
    params.push(value);
    return `$${params.length}`;
  };
  const where = ['can_view_post(p.id, $1)'];
  let order = 'p.id DESC';

  // Reposts this viewer may see bring a post back to the top, as on other social apps.
  const repostTime = (filter) => `(SELECT max(r.created_at) FROM reposts r WHERE r.post_id = p.id AND ${filter})`;
  const friendReposts = `(r.user_id = $1 OR (r.visibility = 'public' AND are_friends(r.user_id, $1))
    OR (r.visibility <> 'public' AND can_see_repost(r.user_id, r.visibility, $1)))`;
  if (scope === 'global') {
    where.push(`p.scope = 'global'`);
    // The 24h section holds the Global posts that disappear; the other tabs hold the rest.
    where.push(req.query.section === '24h' ? 'p.expires_at IS NOT NULL' : 'p.expires_at IS NULL');
    if (req.query.section !== '24h') {
      order = `GREATEST(p.created_at, ${repostTime(`r.visibility = 'public' AND NOT is_blocked(r.user_id, $1)`)}) DESC NULLS LAST, p.id DESC`;
    }
  } else if (scope === 'friends') {
    // Friends' posts, plus Global posts that someone in the circle reposted for this viewer to see.
    where.push(`(p.scope = 'friends' OR (p.scope = 'global' AND EXISTS (
      SELECT 1 FROM reposts r WHERE r.post_id = p.id AND ${friendReposts})))`);
    order = `GREATEST(p.created_at, ${repostTime(friendReposts)}) DESC NULLS LAST, p.id DESC`;
  } else if (scope === 'lobby') {
    if (!validId(lobbyId)) throw new HttpError(404, 'Lobby not found.');
    where.push(`p.scope = 'lobby' AND p.lobby_id = ${add(lobbyId)}`);
  }
  if (scope && scope !== 'lobby') {
    where.push('NOT EXISTS (SELECT 1 FROM mutes mu WHERE mu.muter_id = $1 AND mu.muted_id = p.author_id)');
  }
  if (topic) where.push(`lower(t.name) = lower(${add(String(topic))})`);
  if (feed === 'following') {
    where.push('EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.followee_id = p.author_id)');
  }
  if (feed === 'communities') {
    where.push('EXISTS (SELECT 1 FROM topic_members tm WHERE tm.user_id = $1 AND tm.topic_id = p.topic_id)');
  }
  if (view === 'mine') where.push('p.author_id = $1');
  if (view === 'saved') where.push('EXISTS (SELECT 1 FROM saved_posts s WHERE s.post_id = p.id AND s.user_id = $1)');
  if (validId(authorId)) {
    // A profile shows that person's posts and the reposts this viewer is allowed to see.
    const who = add(authorId);
    const theirRepost = `r.post_id = p.id AND r.user_id = ${who} AND can_see_repost(r.user_id, r.visibility, $1)`;
    where.push(`((p.author_id = ${who} AND p.scope <> 'lobby') OR EXISTS (SELECT 1 FROM reposts r WHERE ${theirRepost}))`);
    order = `GREATEST(p.created_at, ${repostTime(theirRepost.replace('r.post_id = p.id AND ', ''))}) DESC NULLS LAST, p.id DESC`;
  }
  if (sort === 'trending') {
    where.push(`p.created_at > now() - interval '14 days'`);
    order = `(
      (SELECT count(*) FROM post_votes v WHERE v.post_id = p.id AND v.value = 1) * 2
      + (SELECT count(*) FROM replies r WHERE r.post_id = p.id AND r.thread_id IS NULL)
      + 1
    ) / power(extract(epoch FROM now() - p.created_at) / 3600 + 2, 1.3) DESC, p.id DESC`;
  }

  const clause = where.join(' AND ');
  const q = String(req.query.q || '').trim().toLowerCase();
  let rows;
  let hasMore;
  if (q) {
    const found = await query(
      `SELECT p.id::text AS id, p.title, p.scope, p.author_id, p.lobby_id FROM posts p LEFT JOIN topics t ON t.id = p.topic_id
       WHERE ${clause} ORDER BY ${order} LIMIT ${SEARCH_WINDOW}`,
      params,
    );
    const matches = [];
    for (const row of found.rows) {
      if ((await decrypt(postScope(row), row.title)).toLowerCase().includes(q)) matches.push(row.id);
    }
    const page = matches.slice(offset, offset + PAGE_SIZE);
    hasMore = matches.length > offset + PAGE_SIZE;
    const result = await query(`${POST_SELECT} WHERE p.id = ANY($2)`, [me, page]);
    rows = page.map((id) => result.rows.find((r) => r.id === id));
  } else {
    const result = await query(
      `${POST_SELECT} WHERE ${clause} ORDER BY ${order} LIMIT ${PAGE_SIZE + 1} OFFSET ${offset}`,
      params,
    );
    hasMore = result.rows.length > PAGE_SIZE;
    rows = result.rows.slice(0, PAGE_SIZE);
  }
  res.json({ posts: await hydrate(rows, me), hasMore });
});

router.get('/:id', async (req, res) => {
  res.json({ post: await getPost(req.params.id, req.user.id) });
});

router.post('/', mediaUpload.array('media', MAX_MEDIA), async (req, res) => {
  const me = req.user.id;
  const scope = ['global', 'friends', 'lobby'].includes(req.body.scope) ? req.body.scope : 'global';
  const lobbyId = scope === 'lobby' ? req.body.lobbyId : null;
  const audience = scope === 'friends' && req.body.audience === 'close' ? 'close' : 'friends';
  const disappearing = req.body.disappearing === 'true';
  const allowRepost = scope === 'global' && req.body.allowRepost !== 'false';
  const allowDownload = req.body.allowDownload === 'true';
  const title = String(req.body.title || '').trim();
  const body = cleanBody(req.body.body);
  const files = req.files || [];
  let pollOptions = [];
  try {
    pollOptions = JSON.parse(req.body.poll || '[]').map((o) => String(o).trim()).filter(Boolean);
  } catch {
    throw new HttpError(400, 'Invalid poll.');
  }

  if (scope === 'lobby') {
    if (!validId(lobbyId)) throw new HttpError(404, 'Lobby not found.');
    const member = await query('SELECT 1 FROM lobby_members WHERE lobby_id = $1 AND user_id = $2', [lobbyId, me]);
    if (!member.rowCount) throw new HttpError(404, 'Lobby not found.');
  }
  if (title.length > 300) throw new HttpError(400, 'Title is too long (max 300 characters).');
  if (body.length > 200000) throw new HttpError(400, 'Post is too long.');
  if (pollOptions.length && scope === 'global') throw new HttpError(400, 'Polls are for Friends and custom lobbies.');
  if (pollOptions.length === 1) throw new HttpError(400, 'A poll needs at least two options.');
  if (pollOptions.length > 6) throw new HttpError(400, 'A poll can have up to six options.');
  if (pollOptions.some((o) => o.length > 100)) throw new HttpError(400, 'Poll options can be up to 100 characters.');
  const bodyHasText = hasText(body);
  if (scope === 'global' && !title) throw new HttpError(400, 'Please add a title');
  if (!title && !bodyHasText && !files.length && !pollOptions.length) {
    throw new HttpError(400, 'Please add content or attach a photo/video');
  }
  if (scope === 'global' && !bodyHasText && !files.length) {
    throw new HttpError(400, 'Please add content or attach a photo/video');
  }

  const keyScope = postScope({ scope, authorId: me, lobbyId });
  const id = await transaction(async (db) => {
    const topicId = scope === 'global' ? await topicIdFor(db, req.body.topic) : null;
    const { rows } = await db.query(
      `INSERT INTO posts (author_id, topic_id, title, body, scope, lobby_id, audience, expires_at, allow_repost, allow_download)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $8::boolean THEN now() + interval '24 hours' END, $9, $10)
       RETURNING id::text`,
      [me, topicId, await encrypt(keyScope, title), await encrypt(keyScope, bodyHasText ? body : ''), scope, lobbyId, audience,
        disappearing, allowRepost, allowDownload],
    );
    const postId = rows[0].id;
    for (const [position, file] of files.entries()) {
      const url = await storeEncrypted(db, file, keyScope, { post_id: postId });
      await db.query(
        'INSERT INTO post_media (post_id, type, url, position) VALUES ($1, $2, $3, $4)',
        [postId, mediaType(file), url, position],
      );
    }
    for (const [position, label] of pollOptions.entries()) {
      await db.query(
        'INSERT INTO poll_options (post_id, label, position) VALUES ($1, $2, $3)',
        [postId, await encrypt(keyScope, label), position],
      );
    }
    return postId;
  });

  const post = await getPost(id, me);
  await emitPost('post:created', id, scope);
  await notifyMentions(`${title} ${plainText(body)}`, {
    actorId: me,
    postId: id,
    canSee: async (u) => (await query('SELECT can_view_post($1, $2) AS yes', [id, u])).rows[0].yes,
  });
  if (scope === 'lobby') {
    const members = await query('SELECT user_id FROM lobby_members WHERE lobby_id = $1', [lobbyId]);
    for (const { user_id: userId } of members.rows) {
      await notify({ userId, type: 'lobby_post', actorId: me, postId: id, lobbyId });
    }
  }
  res.status(201).json({ post });
});

export async function deletePost(id, scope) {
  const audience = scope === 'global' ? [] : (await query('SELECT id FROM users WHERE can_view_post($1, id)', [id])).rows.map((r) => r.id);
  const media = await query('SELECT url FROM post_media WHERE post_id = $1', [id]);
  await query('DELETE FROM posts WHERE id = $1', [id]);
  await Promise.all(media.rows.map((m) => removeUpload(m.url)));
  if (scope === 'global') await emitPost('post:deleted', id, 'global');
  else toUsers(audience, 'post:deleted', { id });
}

router.delete('/:id', async (req, res) => {
  const { id } = req.params;
  const post = await visiblePost(id, req.user.id);
  let allowed = String(post.author_id) === String(req.user.id) || req.user.is_admin;
  if (!allowed && post.lobby_id) {
    const owner = await query('SELECT 1 FROM lobbies WHERE id = $1 AND owner_id = $2', [post.lobby_id, req.user.id]);
    allowed = owner.rowCount > 0;
  }
  if (!allowed) throw new HttpError(403, 'You can only delete your own posts.');
  await deletePost(id, post.scope);
  res.json({ ok: true });
});

router.post('/:id/vote', async (req, res) => {
  const { id } = req.params;
  const me = req.user.id;
  const value = { up: 1, down: -1 }[req.body.dir];
  if (!value) throw new HttpError(400, 'Invalid vote.');
  const post = await visiblePost(id, me);

  // Pressing the same button twice removes the vote; the other button switches it.
  const removed = await query(
    'DELETE FROM post_votes WHERE post_id = $1 AND user_id = $2 AND value = $3',
    [id, me, value],
  );
  if (!removed.rowCount) {
    await query(
      `INSERT INTO post_votes (post_id, user_id, value) VALUES ($1, $2, $3)
       ON CONFLICT (post_id, user_id) DO UPDATE SET value = EXCLUDED.value`,
      [id, me, value],
    );
    if (value === 1) await notify({ userId: post.author_id, type: 'like', actorId: me, postId: id });
  }
  await emitPost('post:changed', id, post.scope);
  res.json({ post: await getPost(id, me) });
});

const REPOST_VISIBILITY = ['friends', 'close', 'public'];

async function repostAudience(userId, visibility) {
  if (visibility === 'public') return null;
  const { rows } = await query('SELECT id FROM users WHERE can_see_repost($1, $2, id)', [userId, visibility]);
  return rows.map((r) => r.id);
}

// Repost a Global post to all friends, close friends or everyone. Sending it again changes who sees it.
router.post('/:id/repost', async (req, res) => {
  const { id } = req.params;
  const me = req.user.id;
  const visibility = String(req.body.visibility || '');
  if (!REPOST_VISIBILITY.includes(visibility)) throw new HttpError(400, 'Choose who sees your repost.');
  const post = await visiblePost(id, me);
  const { rows } = await query('SELECT allow_repost FROM posts WHERE id = $1', [id]);
  if (post.scope !== 'global') throw new HttpError(400, 'Only Global posts can be reposted.');
  if (!rows[0].allow_repost && String(post.author_id) !== String(me)) throw new HttpError(403, 'The author turned off reposts for this post.');
  const previous = await query('SELECT visibility FROM reposts WHERE post_id = $1 AND user_id = $2', [id, me]);
  await query(
    `INSERT INTO reposts (post_id, user_id, visibility) VALUES ($1, $2, $3)
     ON CONFLICT (post_id, user_id) DO UPDATE SET visibility = EXCLUDED.visibility, created_at = now()`,
    [id, me, visibility],
  );
  if (!previous.rowCount) await notify({ userId: post.author_id, type: 'repost', actorId: me, postId: id });
  const audience = await repostAudience(me, visibility);
  if (audience) toUsers(audience, 'post:created', { id });
  await emitPost('post:changed', id, 'global');
  res.json({ post: await getPost(id, me) });
});

router.delete('/:id/repost', async (req, res) => {
  const { id } = req.params;
  const me = req.user.id;
  await visiblePost(id, me);
  await query('DELETE FROM reposts WHERE post_id = $1 AND user_id = $2', [id, me]);
  await emitPost('post:changed', id, 'global');
  res.json({ post: await getPost(id, me) });
});

router.post('/:id/replies', async (req, res) => {
  const { id } = req.params;
  const me = req.user.id;
  const body = String(req.body.body || '').trim();
  if (!body) throw new HttpError(400, 'Please write a reply first.');
  if (body.length > 5000) throw new HttpError(400, 'Reply is too long (max 5000 characters).');
  const post = await visiblePost(id, me);
  const scope = postScope({ scope: post.scope, authorId: post.author_id, lobbyId: post.lobby_id });
  await query('INSERT INTO replies (post_id, author_id, body) VALUES ($1, $2, $3)', [id, me, await encrypt(scope, body)]);
  await emitPost('post:changed', id, post.scope);
  await notify({ userId: post.author_id, type: 'reply', actorId: me, postId: id });
  await notifyMentions(body, {
    actorId: me,
    postId: id,
    canSee: async (u) => (await query('SELECT can_view_post($1, $2) AS yes', [id, u])).rows[0].yes,
  });
  res.status(201).json({ post: await getPost(id, me) });
});

router.post('/:id/save', async (req, res) => {
  const { id } = req.params;
  const me = req.user.id;
  await visiblePost(id, me);
  const removed = await query('DELETE FROM saved_posts WHERE user_id = $1 AND post_id = $2', [me, id]);
  if (!removed.rowCount) {
    await query('INSERT INTO saved_posts (user_id, post_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [me, id]);
  }
  res.json({ saved: !removed.rowCount });
});

router.post('/:id/poll', async (req, res) => {
  const { id } = req.params;
  const me = req.user.id;
  const post = await visiblePost(id, me);
  const { optionId } = req.body;
  if (!validId(optionId)) throw new HttpError(400, 'Invalid option.');
  const option = await query('SELECT 1 FROM poll_options WHERE id = $1 AND post_id = $2', [optionId, id]);
  if (!option.rowCount) throw new HttpError(400, 'Invalid option.');
  const removed = await query('DELETE FROM poll_votes WHERE post_id = $1 AND user_id = $2 AND option_id = $3', [id, me, optionId]);
  if (!removed.rowCount) {
    await query(
      `INSERT INTO poll_votes (post_id, user_id, option_id) VALUES ($1, $2, $3)
       ON CONFLICT (post_id, user_id) DO UPDATE SET option_id = EXCLUDED.option_id`,
      [id, me, optionId],
    );
  }
  await emitPost('post:changed', id, post.scope);
  res.json({ post: await getPost(id, me) });
});

export default router;
