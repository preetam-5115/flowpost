import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth } from '../auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT n.id::text AS id, n.type, n.created_at AS "createdAt", (n.read_at IS NOT NULL) AS read,
       n.post_id::text AS "postId", n.lobby_id::text AS "lobbyId", n.conversation_id::text AS "conversationId",
       u.id::text AS "actorId", u.full_name AS "actorName", u.avatar_url AS "actorAvatar", l.name AS "lobbyName"
     FROM notifications n
     LEFT JOIN users u ON u.id = n.actor_id
     LEFT JOIN lobbies l ON l.id = n.lobby_id
     WHERE n.user_id = $1
       AND (n.post_id IS NULL OR can_view_post(n.post_id, $1))
     ORDER BY n.id DESC LIMIT 60`,
    [req.user.id],
  );
  res.json({ notifications: rows });
});

router.get('/unread', async (req, res) => {
  const notifications = await query(
    `SELECT count(*)::int AS n FROM notifications
     WHERE user_id = $1 AND read_at IS NULL AND (post_id IS NULL OR can_view_post(post_id, $1))`,
    [req.user.id],
  );
  const chats = await query(
    `SELECT count(*)::int AS n FROM conversation_members m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE m.user_id = $1 AND c.status <> 'declined' AND EXISTS (
       SELECT 1 FROM messages x WHERE x.conversation_id = m.conversation_id
         AND x.id > m.last_read_id AND x.sender_id IS DISTINCT FROM $1)`,
    [req.user.id],
  );
  res.json({ notifications: notifications.rows[0].n, chats: chats.rows[0].n });
});

router.post('/read', async (req, res) => {
  await query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  res.json({ ok: true });
});

export default router;
