import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { query, transaction } from '../db.js';
import { HttpError } from '../errors.js';
import { publicUser, requireAuth, setSession } from '../auth.js';
import { notify } from '../notify.js';
import { avatarUpload, avatarUrl, removeUpload } from '../uploads.js';
import { isMinor, validEmail, validUsername, validId, validPassword } from '../validate.js';

const router = Router();
router.use(requireAuth);

export const cardSql = `u.id::text AS id, u.username, u.full_name AS "fullName", u.avatar_url AS avatar`;

router.param('id', (req, res, next, id) => {
  if (!validId(id)) throw new HttpError(404, 'User not found.');
  next();
});

router.patch('/me', avatarUpload.single('avatar'), async (req, res) => {
  const me = req.user;
  const fullName = String(req.body.fullName ?? '').trim();
  const email = String(req.body.email ?? '').trim().toLowerCase();
  const bio = String(req.body.bio ?? '').trim();
  const username = validUsername(req.body.username);
  const newPassword = String(req.body.newPassword ?? '');
  const currentPassword = String(req.body.currentPassword ?? '');

  if (!fullName) throw new HttpError(400, 'Full name cannot be empty');
  if (fullName.length > 100) throw new HttpError(400, 'Full name is too long.');
  if (bio.length > 1000) throw new HttpError(400, 'Bio is too long (max 1000 characters).');
  validEmail(email);

  let passwordHash = me.password_hash;
  let tokenVersion = me.token_version;
  if (newPassword) {
    validPassword(newPassword);
    if (!(await bcrypt.compare(currentPassword, me.password_hash))) {
      throw new HttpError(403, 'Current password is incorrect.');
    }
    passwordHash = await bcrypt.hash(newPassword, 10);
    tokenVersion += 1;
  }

  const avatar = req.file ? avatarUrl(req.file) : me.avatar_url;
  try {
    const { rows } = await query(
      `UPDATE users SET username = $1, full_name = $2, email = $3, bio = $4, avatar_url = $5,
         password_hash = $6, token_version = $7
       WHERE id = $8 RETURNING *`,
      [username, fullName, email, bio, avatar, passwordHash, tokenVersion, me.id],
    );
    if (req.file) await removeUpload(me.avatar_url);
    if (newPassword) setSession(res, rows[0]);
    res.json({ user: publicUser(rows[0]) });
  } catch (err) {
    if (err.code === '23505') {
      throw new HttpError(409, err.constraint === 'users_username_key' ? 'That username is taken.' : 'Email already registered.');
    }
    throw err;
  }
});

router.patch('/me/settings', async (req, res) => {
  const s = req.body;
  const me = req.user;
  const pick = (value, current) => (value === undefined ? current : value);
  const friendsAudience = pick(s.friendsAudience, me.friends_audience);
  let dmPrivacy = pick(s.dmPrivacy, me.dm_privacy);
  if (!['friends', 'fof'].includes(friendsAudience)) throw new HttpError(400, 'Invalid setting.');
  if (!['friends', 'requests'].includes(dmPrivacy)) throw new HttpError(400, 'Invalid setting.');
  if (isMinor(me.dob)) dmPrivacy = 'friends'; // accounts under 18 can't open up to strangers

  const { rows } = await query(
    `UPDATE users SET friends_audience = $1, dm_privacy = $2, show_online = $3,
       show_read_receipts = $4, show_typing = $5, share_activity = $6
     WHERE id = $7 RETURNING *`,
    [friendsAudience, dmPrivacy, Boolean(pick(s.showOnline, me.show_online)),
      Boolean(pick(s.showReadReceipts, me.show_read_receipts)), Boolean(pick(s.showTyping, me.show_typing)),
      Boolean(pick(s.shareActivity, me.share_activity)), me.id],
  );
  res.json({ user: publicUser(rows[0]) });
});

// Genres the person picked. They shape the "For you" tab on Global.
router.put('/me/genres', async (req, res) => {
  const names = Array.isArray(req.body.genres) ? [...new Set(req.body.genres.map((g) => String(g)))] : [];
  if (!names.length) throw new HttpError(400, 'Pick at least one genre.');
  if (names.length > 20) throw new HttpError(400, 'Pick up to 20 genres.');
  const user = await transaction(async (db) => {
    const { rows: topics } = await db.query('SELECT id FROM topics WHERE lower(name) = ANY($1)', [names.map((n) => n.toLowerCase())]);
    if (!topics.length) throw new HttpError(400, 'Pick at least one genre.');
    await db.query('DELETE FROM topic_members WHERE user_id = $1', [req.user.id]);
    for (const t of topics) await db.query('INSERT INTO topic_members VALUES ($1, $2) ON CONFLICT DO NOTHING', [t.id, req.user.id]);
    const { rows } = await db.query('UPDATE users SET genres_chosen = TRUE WHERE id = $1 RETURNING *', [req.user.id]);
    return rows[0];
  });
  res.json({ user: publicUser(user) });
});

router.get('/me/blocks', async (req, res) => {
  const blocked = await query(
    `SELECT ${cardSql} FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = $1 ORDER BY u.full_name`,
    [req.user.id],
  );
  const muted = await query(
    `SELECT ${cardSql} FROM mutes m JOIN users u ON u.id = m.muted_id WHERE m.muter_id = $1 ORDER BY u.full_name`,
    [req.user.id],
  );
  res.json({ blocked: blocked.rows, muted: muted.rows });
});

// Find people by name or username. Under-18 accounts can only be found by their exact username.
router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ users: [] });
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const { rows } = await query(
    `SELECT ${cardSql},
       are_friends(u.id, $1) AS friend,
       EXISTS (SELECT 1 FROM friend_requests r WHERE r.from_id = $1 AND r.to_id = u.id) AS "requestSent",
       EXISTS (SELECT 1 FROM friend_requests r WHERE r.from_id = u.id AND r.to_id = $1) AS "requestReceived"
     FROM users u
     WHERE u.id <> $1 AND u.suspended_at IS NULL AND NOT is_blocked(u.id, $1)
       AND (
         lower(u.username) = lower(ltrim($2, '@'))
         OR (
           (u.full_name ILIKE $3 OR u.username ILIKE $3)
           AND (u.dob <= (now() - interval '18 years')::date OR are_friends(u.id, $1))
         )
       )
     ORDER BY (lower(u.username) = lower(ltrim($2, '@'))) DESC, u.full_name
     LIMIT 20`,
    [req.user.id, q, like],
  );
  res.json({ users: rows });
});

router.get('/:id', async (req, res) => {
  const { id } = req.params;
  const me = req.user.id;
  const { rows } = await query(
    `SELECT ${cardSql}, u.bio, u.created_at AS "createdAt",
       are_friends(u.id, $2) AS friend,
       EXISTS (SELECT 1 FROM friend_requests r WHERE r.from_id = $2 AND r.to_id = u.id) AS "requestSent",
       EXISTS (SELECT 1 FROM friend_requests r WHERE r.from_id = u.id AND r.to_id = $2) AS "requestReceived",
       EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $2 AND f.followee_id = u.id) AS following,
       EXISTS (SELECT 1 FROM mutes m WHERE m.muter_id = $2 AND m.muted_id = u.id) AS muted,
       EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = $2 AND b.blocked_id = u.id) AS blocked,
       EXISTS (SELECT 1 FROM close_friends c WHERE c.owner_id = $2 AND c.friend_id = u.id) AS "closeFriend",
       (u.dm_privacy = 'requests') AS "acceptsRequests",
       (SELECT count(*)::int FROM follows f WHERE f.followee_id = u.id) AS followers,
       (SELECT count(*)::int FROM friend_edges e WHERE e.user_id = u.id) AS "friendCount"
     FROM users u
     WHERE u.id = $1 AND (u.id = $2 OR NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = u.id AND b.blocked_id = $2))`,
    [id, me],
  );
  if (!rows[0]) throw new HttpError(404, 'User not found.');
  res.json({ user: rows[0] });
});

router.post('/:id/follow', async (req, res) => {
  const { id } = req.params;
  if (String(id) === String(req.user.id)) throw new HttpError(400, 'You cannot follow yourself.');
  const target = await query('SELECT is_blocked($1, $2) AS blocked, EXISTS (SELECT 1 FROM users WHERE id = $2) AS found', [req.user.id, id]);
  if (!target.rows[0].found || target.rows[0].blocked) throw new HttpError(404, 'User not found.');
  const removed = await query('DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2', [req.user.id, id]);
  if (!removed.rowCount) {
    await query('INSERT INTO follows VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, id]);
    await notify({ userId: id, type: 'follow', actorId: req.user.id });
  }
  res.json({ following: !removed.rowCount });
});

router.post('/:id/mute', async (req, res) => {
  const { id } = req.params;
  if (String(id) === String(req.user.id)) throw new HttpError(400, 'You cannot mute yourself.');
  const removed = await query('DELETE FROM mutes WHERE muter_id = $1 AND muted_id = $2', [req.user.id, id]);
  if (!removed.rowCount) await query('INSERT INTO mutes VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.id, id]);
  res.json({ muted: !removed.rowCount });
});

router.post('/:id/block', async (req, res) => {
  const { id } = req.params;
  const me = req.user.id;
  if (String(id) === String(me)) throw new HttpError(400, 'You cannot block yourself.');
  const blocked = await transaction(async (db) => {
    const removed = await db.query('DELETE FROM blocks WHERE blocker_id = $1 AND blocked_id = $2', [me, id]);
    if (removed.rowCount) return false;
    await db.query('INSERT INTO blocks VALUES ($1, $2) ON CONFLICT DO NOTHING', [me, id]);
    await db.query('DELETE FROM friendships WHERE user_a = LEAST($1::bigint, $2::bigint) AND user_b = GREATEST($1::bigint, $2::bigint)', [me, id]);
    await db.query('DELETE FROM friend_requests WHERE (from_id = $1 AND to_id = $2) OR (from_id = $2 AND to_id = $1)', [me, id]);
    await db.query('DELETE FROM follows WHERE (follower_id = $1 AND followee_id = $2) OR (follower_id = $2 AND followee_id = $1)', [me, id]);
    await db.query('DELETE FROM close_friends WHERE (owner_id = $1 AND friend_id = $2) OR (owner_id = $2 AND friend_id = $1)', [me, id]);
    return true;
  });
  res.json({ blocked });
});

export default router;
