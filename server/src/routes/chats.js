import { Router } from 'express';
import { chatScope, dmKey, loadConversation } from '../chatAccess.js';
import { decrypt, encrypt, postScope } from '../crypto.js';
import { query, transaction } from '../db.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../auth.js';
import { notify } from '../notify.js';
import { memberIds, toUsers } from '../realtime.js';
import { copyEncrypted, mediaType, mediaUpload, removeUpload, storeEncrypted } from '../uploads.js';
import { isMinor, validId } from '../validate.js';

const router = Router();
router.use(requireAuth);

const PAGE_SIZE = 40;

router.param('id', (req, res, next, id) => {
  if (!validId(id)) throw new HttpError(404, 'Chat not found.');
  next();
});

function preview(row, body) {
  if (row.last_kind === 'story') return row.last_reaction ? `Reacted ${row.last_reaction} to a story` : `Replied to a story: ${body}`;
  if (row.last_kind === 'post') return `Shared a post: ${body}`;
  return body || (row.last_id ? 'Sent a file' : '');
}

async function summary(row, me) {
  const conv = await loadConversation(row.id, me);
  const scope = chatScope(conv);
  return {
    id: String(row.id),
    kind: row.kind,
    lobbyId: row.lobby_id ? String(row.lobby_id) : null,
    title: row.lobby_name || row.other_name || 'Deleted user',
    avatar: row.other_avatar || '',
    otherId: row.other_id ? String(row.other_id) : null,
    otherUsername: row.other_username || null,
    status: row.status,
    locked: conv.locked,
    isRequest: row.status === 'pending' && String(row.requested_by) !== String(me),
    unread: row.unread,
    lastAt: row.last_at || row.created_at,
    lastMessage: preview(row, row.last_body ? await decrypt(scope, row.last_body) : ''),
    allowForward: row.allow_forward,
    allowDownload: row.allow_download,
  };
}

// A DM someone deleted stays hidden from them until a new message arrives.
router.get('/', async (req, res) => {
  const me = req.user.id;
  const { rows } = await query(
    `SELECT c.*, l.name AS lobby_name, ou.id AS other_id, ou.full_name AS other_name,
       ou.username AS other_username, ou.avatar_url AS other_avatar,
       last.id AS last_id, last.body AS last_body, last.created_at AS last_at, last.kind AS last_kind, last.reaction AS last_reaction,
       (SELECT count(*)::int FROM messages x
         WHERE x.conversation_id = c.id AND x.id > GREATEST(m.last_read_id, m.cleared_id) AND x.sender_id IS DISTINCT FROM $1) AS unread
     FROM conversations c
     JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = $1
     LEFT JOIN lobbies l ON l.id = c.lobby_id
     LEFT JOIN LATERAL (
       SELECT o.user_id FROM conversation_members o
       WHERE o.conversation_id = c.id AND o.user_id <> $1 AND c.kind = 'dm' LIMIT 1
     ) other ON TRUE
     LEFT JOIN users ou ON ou.id = other.user_id
     LEFT JOIN LATERAL (
       SELECT * FROM messages x WHERE x.conversation_id = c.id AND x.id > m.cleared_id ORDER BY x.id DESC LIMIT 1
     ) last ON TRUE
     WHERE NOT (c.status = 'declined' AND c.requested_by IS DISTINCT FROM $1)
       AND NOT (c.status = 'pending' AND c.requested_by IS DISTINCT FROM $1 AND last.id IS NULL)
       AND (c.kind = 'lobby' OR m.cleared_id = 0 OR last.id IS NOT NULL)
     ORDER BY COALESCE(last.created_at, c.created_at) DESC`,
    [me],
  );
  res.json({ conversations: await Promise.all(rows.map((r) => summary(r, me))) });
});

/**
 * Finds or starts the DM between two people. Friends chat straight away; anyone else
 * needs a message request. `viaStory` lets a story viewer reply even if the author
 * only takes messages from friends, because they chose to share the story with them.
 */
export async function openDm(me, userId, { viaStory = false } = {}) {
  if (!validId(userId) || String(userId) === String(me.id)) throw new HttpError(404, 'User not found.');
  const { rows } = await query(
    `SELECT u.dm_privacy, u.dob, are_friends($1, u.id) AS friends, is_blocked($1, u.id) AS blocked
     FROM users u WHERE u.id = $2`,
    [me.id, userId],
  );
  const target = rows[0];
  if (!target || target.blocked) throw new HttpError(404, 'User not found.');

  const key = dmKey(me.id, userId);
  const existing = await query('SELECT id FROM conversations WHERE dm_key = $1', [key]);
  if (existing.rows[0]) {
    if (target.friends) {
      await query(`UPDATE conversations SET status = 'active' WHERE id = $1 AND status IN ('pending', 'declined')`, [existing.rows[0].id]);
    }
    return String(existing.rows[0].id);
  }
  const minorInvolved = isMinor(target.dob) || isMinor(me.dob);
  const allowed = target.friends || (!minorInvolved && (target.dm_privacy === 'requests' || viaStory));
  if (!allowed) {
    throw new HttpError(403, viaStory
      ? 'You can reply to this story once you are friends.'
      : 'This person only takes messages from friends. Send a friend request first.');
  }

  const id = await transaction(async (db) => {
    const conv = await db.query(
      `INSERT INTO conversations (kind, dm_key, status, requested_by) VALUES ('dm', $1, $2, $3) RETURNING id`,
      [key, target.friends ? 'active' : 'pending', target.friends ? null : me.id],
    );
    await db.query('INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)', [conv.rows[0].id, me.id, userId]);
    return conv.rows[0].id;
  });
  return String(id);
}

router.post('/dm/:userId', async (req, res) => {
  const conversationId = await openDm(req.user, req.params.userId);
  res.status(201).json({ conversationId });
});

// $1 is the viewer. Story thumbnails are only offered while the story can still be seen.
const MESSAGE_SELECT = `
  SELECT m.id::text AS id, m.conversation_id::text AS "conversationId", m.kind, m.body, m.created_at AS "createdAt",
    m.shared_post_id::text AS "sharedPostId", m.forwarded, m.reaction, m.story_preview AS "storyPreview",
    m.story_id::text AS "storyId",
    CASE WHEN m.story_id IS NOT NULL AND can_view_story(m.story_id, $1) THEN
      (SELECT json_build_object('mediaType', s.media_type, 'mediaUrl', s.media_url, 'background', s.background)
       FROM stories s WHERE s.id = m.story_id) END AS story,
    sp.lobby_id::text AS "sharedPostLobbyId",
    u.id::text AS "senderId", u.full_name AS "senderName", u.avatar_url AS "senderAvatar",
    COALESCE((SELECT json_agg(json_build_object('type', x.type, 'url', x.url) ORDER BY x.id)
      FROM message_media x WHERE x.message_id = m.id), '[]') AS media
  FROM messages m LEFT JOIN users u ON u.id = m.sender_id LEFT JOIN posts sp ON sp.id = m.shared_post_id`;

async function shapeMessages(rows, conv) {
  const scope = chatScope(conv);
  return Promise.all(rows.map(async (m) => ({
    ...m,
    body: await decrypt(scope, m.body),
    storyPreview: await decrypt(scope, m.storyPreview),
  })));
}

async function oneMessage(id, conv, viewerId) {
  const { rows } = await query(`${MESSAGE_SELECT} WHERE m.id = $2 AND m.conversation_id = $3`, [viewerId, id, conv.id]);
  if (!rows[0]) throw new HttpError(404, 'Message not found.');
  return (await shapeMessages(rows, conv))[0];
}

router.get('/:id', async (req, res) => {
  const me = req.user.id;
  const conv = await loadConversation(req.params.id, me);
  const before = validId(req.query.before) ? req.query.before : '999999999999999999';
  const { rows } = await query(
    `${MESSAGE_SELECT} WHERE m.conversation_id = $2 AND m.id < $3 AND m.id > $4 ORDER BY m.id DESC LIMIT ${PAGE_SIZE + 1}`,
    [me, conv.id, before, conv.cleared_id],
  );
  // Read receipts: only from people who share theirs, and only if you share yours.
  const reads = await query(
    `SELECT cm.user_id::text AS "userId", cm.last_read_id::text AS "lastReadId"
     FROM conversation_members cm JOIN users u ON u.id = cm.user_id
     WHERE cm.conversation_id = $1 AND cm.user_id <> $2 AND u.show_read_receipts AND $3::boolean`,
    [conv.id, me, req.user.show_read_receipts],
  );
  const owner = conv.kind === 'lobby'
    ? (await query('SELECT owner_id::text AS id FROM lobbies WHERE id = $1', [conv.lobby_id])).rows[0]?.id
    : null;
  const messages = await shapeMessages(rows.slice(0, PAGE_SIZE).reverse(), conv);
  res.json({
    messages,
    hasMore: rows.length > PAGE_SIZE,
    reads: reads.rows,
    locked: conv.locked,
    status: conv.status,
    requestedBy: conv.requested_by ? String(conv.requested_by) : null,
    kind: conv.kind,
    otherId: conv.other_id ? String(conv.other_id) : null,
    allowForward: conv.allow_forward,
    allowDownload: conv.allow_download,
    canChangeSettings: conv.kind === 'dm' || owner === String(me),
  });
});

export async function assertCanSend(conv, me) {
  if (conv.locked === 'pending') {
    if (String(conv.requested_by) !== String(me)) throw new HttpError(403, 'Accept this message request to reply.');
    const sent = await query('SELECT 1 FROM messages WHERE conversation_id = $1 LIMIT 1', [conv.id]);
    if (sent.rowCount) throw new HttpError(403, 'Your message request is waiting for an answer.');
    return;
  }
  if (conv.locked) throw new HttpError(403, 'This chat is locked.');
}

export async function deliver(conv, messageId, me) {
  const members = await memberIds(conv.id);
  toUsers(members, 'chat:message', { conversationId: String(conv.id), messageId: String(messageId) });
  if (conv.status === 'pending') {
    const other = members.find((m) => m !== String(me));
    await notify({ userId: other, type: 'message_request', actorId: me, conversationId: conv.id });
  }
}

const markOwnRead = (db, conv, messageId, me) => db.query(
  'UPDATE conversation_members SET last_read_id = $1 WHERE conversation_id = $2 AND user_id = $3',
  [messageId, conv.id, me],
);

router.post('/:id/messages', mediaUpload.array('media', 10), async (req, res) => {
  const me = req.user.id;
  const conv = await loadConversation(req.params.id, me);
  await assertCanSend(conv, me);
  const body = String(req.body.body || '').trim();
  const files = req.files || [];
  if (!body && !files.length) throw new HttpError(400, 'Please write a message first.');
  if (body.length > 5000) throw new HttpError(400, 'Message is too long (max 5000 characters).');

  const scope = chatScope(conv);
  const messageId = await transaction(async (db) => {
    const { rows } = await db.query(
      'INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, $3) RETURNING id',
      [conv.id, me, await encrypt(scope, body)],
    );
    for (const file of files) {
      const url = await storeEncrypted(db, file, scope, { message_id: rows[0].id });
      await db.query('INSERT INTO message_media (message_id, type, url) VALUES ($1, $2, $3)', [rows[0].id, mediaType(file), url]);
    }
    await markOwnRead(db, conv, rows[0].id, me);
    return rows[0].id;
  });
  await deliver(conv, messageId, me);
  res.status(201).json({ message: await oneMessage(messageId, conv, me) });
});

/**
 * Shares a post into a chat. Global posts can go to any chat. A custom lobby's posts
 * can be tagged in that lobby's own chat, so nothing leaks out of a private lobby.
 */
async function sharePost(conv, postId, me, { forwarded = false } = {}) {
  if (!validId(postId)) throw new HttpError(404, 'Post not found.');
  const { rows } = await query(
    'SELECT id, title, scope, author_id, lobby_id FROM posts WHERE id = $1 AND can_view_post(id, $2)',
    [postId, me],
  );
  const post = rows[0];
  if (!post) throw new HttpError(404, 'Post not found.');
  const sameLobby = post.scope === 'lobby' && conv.kind === 'lobby' && String(conv.lobby_id) === String(post.lobby_id);
  if (post.scope !== 'global' && !sameLobby) {
    throw new HttpError(403, post.scope === 'lobby'
      ? "A lobby's posts can only be tagged in that lobby's chat."
      : 'Friends posts stay with your friends and cannot be sent to chats.');
  }
  const title = (await decrypt(postScope(post), post.title)) || 'Untitled post';
  const { rows: created } = await query(
    `INSERT INTO messages (conversation_id, sender_id, kind, body, shared_post_id, forwarded) VALUES ($1, $2, 'post', $3, $4, $5) RETURNING id`,
    [conv.id, me, await encrypt(chatScope(conv), title), postId, forwarded],
  );
  await query('UPDATE conversation_members SET last_read_id = $1 WHERE conversation_id = $2 AND user_id = $3', [created[0].id, conv.id, me]);
  await deliver(conv, created[0].id, me);
  return created[0].id;
}

router.post('/:id/share', async (req, res) => {
  const me = req.user.id;
  const conv = await loadConversation(req.params.id, me);
  await assertCanSend(conv, me);
  const messageId = await sharePost(conv, req.body.postId, me);
  res.status(201).json({ message: await oneMessage(messageId, conv, me) });
});

// Forward (repost) a message into another chat, if the chat it came from allows that.
router.post('/:id/messages/:messageId/forward', async (req, res) => {
  const me = req.user.id;
  const source = await loadConversation(req.params.id, me);
  if (!source.allow_forward) throw new HttpError(403, 'Reposting messages from this chat is turned off.');
  if (!validId(req.params.messageId) || !validId(req.body.toConversationId)) throw new HttpError(404, 'Message not found.');
  const { rows } = await query(
    'SELECT * FROM messages WHERE id = $1 AND conversation_id = $2 AND id > $3',
    [req.params.messageId, source.id, source.cleared_id],
  );
  const original = rows[0];
  if (!original || !['text', 'post'].includes(original.kind)) throw new HttpError(404, 'This message cannot be reposted.');
  const target = await loadConversation(req.body.toConversationId, me);
  if (String(target.id) === String(source.id)) throw new HttpError(400, 'Pick a different chat.');
  await assertCanSend(target, me);

  if (original.kind === 'post') {
    await sharePost(target, original.shared_post_id, me, { forwarded: true });
    return res.status(201).json({ ok: true });
  }
  const body = await decrypt(chatScope(source), original.body);
  const media = await query('SELECT type, url FROM message_media WHERE message_id = $1 ORDER BY id', [original.id]);
  const scope = chatScope(target);
  const messageId = await transaction(async (db) => {
    const created = await db.query(
      'INSERT INTO messages (conversation_id, sender_id, body, forwarded) VALUES ($1, $2, $3, TRUE) RETURNING id',
      [target.id, me, await encrypt(scope, body)],
    );
    for (const item of media.rows) {
      const url = await copyEncrypted(db, item.url, scope, { message_id: created.rows[0].id });
      if (url) await db.query('INSERT INTO message_media (message_id, type, url) VALUES ($1, $2, $3)', [created.rows[0].id, item.type, url]);
    }
    await markOwnRead(db, target, created.rows[0].id, me);
    return created.rows[0].id;
  });
  await deliver(target, messageId, me);
  return res.status(201).json({ ok: true });
});

// Chat settings: may messages be reposted elsewhere, may media be downloaded.
router.patch('/:id/settings', async (req, res) => {
  const me = req.user.id;
  const conv = await loadConversation(req.params.id, me);
  if (conv.kind === 'lobby') {
    const owner = await query('SELECT 1 FROM lobbies WHERE id = $1 AND owner_id = $2', [conv.lobby_id, me]);
    if (!owner.rowCount) throw new HttpError(403, 'Only the lobby owner can change this.');
  }
  const allowForward = req.body.allowForward === undefined ? conv.allow_forward : Boolean(req.body.allowForward);
  const allowDownload = req.body.allowDownload === undefined ? conv.allow_download : Boolean(req.body.allowDownload);
  await query('UPDATE conversations SET allow_forward = $1, allow_download = $2 WHERE id = $3', [allowForward, allowDownload, conv.id]);

  const changes = [];
  if (allowForward !== conv.allow_forward) changes.push(`${allowForward ? 'allowed' : 'turned off'} reposting messages from this chat`);
  if (allowDownload !== conv.allow_download) changes.push(`${allowDownload ? 'allowed' : 'turned off'} downloading photos and videos`);
  if (changes.length) {
    const text = `${req.user.full_name} ${changes.join(' and ')}.`;
    const { rows } = await query(
      `INSERT INTO messages (conversation_id, sender_id, kind, body) VALUES ($1, $2, 'event', $3) RETURNING id`,
      [conv.id, me, await encrypt(chatScope(conv), text)],
    );
    await deliver(conv, rows[0].id, me);
  }
  toUsers(await memberIds(conv.id), 'chat:changed', { conversationId: String(conv.id) });
  res.json({ allowForward, allowDownload });
});

// Delete a DM for yourself. The other person keeps their copy.
router.delete('/:id', async (req, res) => {
  const me = req.user.id;
  const conv = await loadConversation(req.params.id, me);
  if (conv.kind !== 'dm') throw new HttpError(400, 'Lobby chats are removed by leaving the lobby.');
  await query(
    `UPDATE conversation_members SET cleared_id = COALESCE((SELECT max(id) FROM messages WHERE conversation_id = $1), 0),
       last_read_id = GREATEST(last_read_id, COALESCE((SELECT max(id) FROM messages WHERE conversation_id = $1), 0))
     WHERE conversation_id = $1 AND user_id = $2`,
    [conv.id, me],
  );
  toUsers([me], 'chat:unread', {});
  res.json({ ok: true });
});

// Unsend one of your own messages, for everyone in the chat.
router.delete('/:id/messages/:messageId', async (req, res) => {
  const me = req.user.id;
  const conv = await loadConversation(req.params.id, me);
  if (!validId(req.params.messageId)) throw new HttpError(404, 'Message not found.');
  const { rows } = await query(
    'SELECT id FROM messages WHERE id = $1 AND conversation_id = $2 AND sender_id = $3 AND kind <> $4',
    [req.params.messageId, conv.id, me, 'event'],
  );
  if (!rows[0]) throw new HttpError(404, 'You can only delete your own messages.');
  const media = await query('SELECT url FROM message_media WHERE message_id = $1', [rows[0].id]);
  await query('DELETE FROM messages WHERE id = $1', [rows[0].id]);
  await Promise.all(media.rows.map((m) => removeUpload(m.url)));
  toUsers(await memberIds(conv.id), 'chat:deleted', { conversationId: String(conv.id), messageId: String(rows[0].id) });
  res.json({ ok: true });
});

router.get('/:id/messages/:messageId', async (req, res) => {
  const conv = await loadConversation(req.params.id, req.user.id);
  if (!validId(req.params.messageId)) throw new HttpError(404, 'Message not found.');
  const message = await oneMessage(req.params.messageId, conv, req.user.id);
  if (Number(message.id) <= Number(conv.cleared_id)) throw new HttpError(404, 'Message not found.');
  res.json({ message });
});

router.post('/:id/read', async (req, res) => {
  const me = req.user.id;
  const conv = await loadConversation(req.params.id, me);
  const { rows } = await query(
    `UPDATE conversation_members m
     SET last_read_id = GREATEST(m.last_read_id, COALESCE((SELECT max(id) FROM messages WHERE conversation_id = $1), 0))
     WHERE m.conversation_id = $1 AND m.user_id = $2 RETURNING last_read_id::text`,
    [conv.id, me],
  );
  if (req.user.show_read_receipts) {
    const others = (await memberIds(conv.id)).filter((m) => m !== String(me));
    toUsers(others, 'chat:read', { conversationId: String(conv.id), userId: String(me), lastReadId: rows[0].last_read_id });
  }
  toUsers([me], 'chat:unread', {});
  res.json({ ok: true });
});

router.post('/:id/accept', async (req, res) => {
  const me = req.user.id;
  const conv = await loadConversation(req.params.id, me);
  if (conv.status !== 'pending' || String(conv.requested_by) === String(me)) throw new HttpError(400, 'Nothing to accept.');
  await query(`UPDATE conversations SET status = 'accepted' WHERE id = $1`, [conv.id]);
  toUsers(await memberIds(conv.id), 'chat:changed', { conversationId: String(conv.id) });
  res.json({ ok: true });
});

router.post('/:id/decline', async (req, res) => {
  const me = req.user.id;
  const conv = await loadConversation(req.params.id, me);
  if (conv.status !== 'pending' || String(conv.requested_by) === String(me)) throw new HttpError(400, 'Nothing to decline.');
  await query(`UPDATE conversations SET status = 'declined' WHERE id = $1`, [conv.id]);
  toUsers(await memberIds(conv.id), 'chat:changed', { conversationId: String(conv.id) });
  res.json({ ok: true });
});

export default router;
