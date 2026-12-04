import { query } from './db.js';
import { toUser } from './realtime.js';

/** Stores a notification and pushes it live. Nothing private goes in it: only who, what and a link. */
export async function notify({ userId, type, actorId, postId = null, lobbyId = null, conversationId = null }) {
  if (String(userId) === String(actorId)) return;
  const { rows } = await query(
    `SELECT 1 WHERE NOT is_blocked($1, $2)
       AND NOT EXISTS (SELECT 1 FROM mutes WHERE muter_id = $1 AND muted_id = $2)`,
    [userId, actorId],
  );
  if (!rows[0]) return;
  await query(
    'DELETE FROM notifications WHERE user_id = $1 AND type = $2 AND actor_id = $3 AND post_id IS NOT DISTINCT FROM $4::bigint AND read_at IS NULL',
    [userId, type, actorId, postId],
  );
  await query(
    `INSERT INTO notifications (user_id, type, actor_id, post_id, lobby_id, conversation_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, type, actorId, postId, lobbyId, conversationId],
  );
  toUser(userId, 'notification', { type });
}

/** Notifies anyone @mentioned who is allowed to see the text. */
export async function notifyMentions(text, { actorId, postId, canSee }) {
  const tokens = new Set();
  for (const [, tag] of String(text).matchAll(/(?:^|\s)@(\S+)/g)) {
    tokens.add(tag.toLowerCase());
    tokens.add(tag.replace(/[.,!?;:)]+$/, '').toLowerCase());
  }
  if (!tokens.size) return;
  const { rows } = await query('SELECT id FROM users WHERE lower(username) = ANY($1)', [[...tokens]]);
  for (const { id } of rows) {
    if (await canSee(id)) await notify({ userId: id, type: 'mention', actorId, postId });
  }
}
