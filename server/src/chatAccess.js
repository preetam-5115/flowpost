import { query } from './db.js';
import { HttpError } from './errors.js';

export const dmKey = (a, b) => [String(a), String(b)].sort((x, y) => Number(x) - Number(y)).join(':');
export const chatScope = (conv) => (conv.kind === 'lobby' ? `lobby:${conv.lobby_id}` : `dm:${conv.id}`);

/** Loads a conversation the user belongs to, with why it may be locked. */
export async function loadConversation(id, userId) {
  const { rows } = await query(
    `SELECT c.*, m.last_read_id, m.cleared_id,
       (SELECT o.user_id FROM conversation_members o WHERE o.conversation_id = c.id AND o.user_id <> $2 LIMIT 1) AS other_id
     FROM conversations c
     JOIN conversation_members m ON m.conversation_id = c.id AND m.user_id = $2
     WHERE c.id = $1`,
    [id, userId],
  );
  const conv = rows[0];
  if (!conv) throw new HttpError(404, 'Chat not found.');

  conv.locked = null;
  if (conv.kind === 'dm' && conv.other_id) {
    const state = await query(
      'SELECT are_friends($1, $2) AS friends, is_blocked($1, $2) AS blocked',
      [userId, conv.other_id],
    );
    const { friends, blocked } = state.rows[0];
    if (blocked) conv.locked = 'blocked';
    else if (conv.status === 'pending' || conv.status === 'declined') conv.locked = conv.status;
    else if (!friends && conv.status !== 'accepted') conv.locked = 'unfriended';
  }
  return conv;
}
