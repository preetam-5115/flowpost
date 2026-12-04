import { Router } from 'express';
import { config } from '../config.js';
import { decrypt, postScope } from '../crypto.js';
import { query } from '../db.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../auth.js';
import { MAX_PARTICIPANTS } from '../calls.js';

const router = Router();
router.use(requireAuth);

// Global sidebars: communities (topics), trending topics and popular posts.
router.get('/', async (req, res) => {
  const me = req.user.id;
  const topics = await query(
    `SELECT t.name, t.is_builtin AS builtin, count(p.id)::int AS count,
       (SELECT count(*)::int FROM topic_members m WHERE m.topic_id = t.id) AS members,
       EXISTS (SELECT 1 FROM topic_members m WHERE m.topic_id = t.id AND m.user_id = $1) AS joined
     FROM topics t LEFT JOIN posts p ON p.topic_id = t.id AND p.scope = 'global'
     GROUP BY t.id
     HAVING t.is_builtin OR count(p.id) > 0
     ORDER BY t.position, lower(t.name)`,
    [me],
  );
  // Ranked by engagement in the last week, with newer activity counting for more.
  const popular = await query(
    `SELECT * FROM (
       SELECT p.id::text AS id, p.title, p.scope, t.name AS topic,
         (SELECT count(*)::int FROM post_votes v WHERE v.post_id = p.id AND v.value = 1) AS likes,
         (SELECT count(*)::int FROM replies r WHERE r.post_id = p.id AND r.thread_id IS NULL) AS replies,
         (SELECT count(*)::int FROM reposts r WHERE r.post_id = p.id) AS reposts,
         (SELECT count(*)::int FROM post_votes v WHERE v.post_id = p.id AND v.value = -1) AS dislikes,
         p.created_at
       FROM posts p LEFT JOIN topics t ON t.id = p.topic_id
       WHERE p.scope = 'global' AND p.created_at > now() - interval '7 days' AND can_view_post(p.id, $1)
     ) x
     WHERE likes + replies + reposts > 0
     ORDER BY (likes * 2 + replies * 3 + reposts * 4 - dislikes)
       / power(extract(epoch FROM now() - created_at) / 3600 + 2, 1.2) DESC, id DESC
     LIMIT 5`,
    [me],
  );
  const trending = topics.rows
    .filter((t) => t.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)
    .map(({ name, count }) => ({ name, count }));
  res.json({
    topics: topics.rows,
    trending,
    popular: await Promise.all(popular.rows.map(async ({ created_at: createdAt, ...p }) => ({ ...p, createdAt, title: await decrypt(postScope(p), p.title) }))),
  });
});

router.post('/topics/join', async (req, res) => {
  const { rows } = await query('SELECT id FROM topics WHERE lower(name) = lower($1)', [String(req.body.name || '')]);
  if (!rows[0]) throw new HttpError(404, 'Community not found.');
  const removed = await query('DELETE FROM topic_members WHERE topic_id = $1 AND user_id = $2', [rows[0].id, req.user.id]);
  if (!removed.rowCount) await query('INSERT INTO topic_members VALUES ($1, $2)', [rows[0].id, req.user.id]);
  res.json({ joined: !removed.rowCount });
});

router.get('/calls', (req, res) => {
  const iceServers = [{ urls: config.ice.stun }];
  if (config.ice.turn) {
    iceServers.push({ urls: config.ice.turn, username: config.ice.turnUser, credential: config.ice.turnPassword });
  }
  res.json({ iceServers, maxParticipants: MAX_PARTICIPANTS });
});

export default router;
