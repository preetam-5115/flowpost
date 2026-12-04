import { Router } from 'express';
import { query, transaction } from '../db.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../auth.js';
import { notify } from '../notify.js';
import { isOnline, toUser } from '../realtime.js';
import { validId } from '../validate.js';
import { cardSql } from './users.js';

const router = Router();
router.use(requireAuth);

router.param('userId', (req, res, next, id) => {
  if (!validId(id)) throw new HttpError(404, 'User not found.');
  next();
});

router.get('/', async (req, res) => {
  const me = req.user.id;
  const friends = await query(
    `SELECT ${cardSql}, u.show_online,
       EXISTS (SELECT 1 FROM close_friends c WHERE c.owner_id = $1 AND c.friend_id = u.id) AS "closeFriend"
     FROM friend_edges e JOIN users u ON u.id = e.friend_id
     WHERE e.user_id = $1 ORDER BY u.full_name`,
    [me],
  );
  const incoming = await query(
    `SELECT ${cardSql} FROM friend_requests r JOIN users u ON u.id = r.from_id WHERE r.to_id = $1 ORDER BY r.created_at DESC`,
    [me],
  );
  const outgoing = await query(
    `SELECT ${cardSql} FROM friend_requests r JOIN users u ON u.id = r.to_id WHERE r.from_id = $1 ORDER BY r.created_at DESC`,
    [me],
  );
  res.json({
    friends: friends.rows.map(({ show_online: visible, ...f }) => ({ ...f, online: visible && isOnline(f.id) })),
    incoming: incoming.rows,
    outgoing: outgoing.rows,
  });
});

// Who a shared friend link belongs to
router.get('/invite/:code', async (req, res) => {
  const { rows } = await query(
    `SELECT ${cardSql}, are_friends(u.id, $2) AS friend,
       EXISTS (SELECT 1 FROM friend_requests r WHERE r.from_id = $2 AND r.to_id = u.id) AS "requestSent",
       EXISTS (SELECT 1 FROM friend_requests r WHERE r.from_id = u.id AND r.to_id = $2) AS "requestReceived"
     FROM users u WHERE u.invite_code = $1 AND NOT is_blocked(u.id, $2)`,
    [req.params.code, req.user.id],
  );
  if (!rows[0]) throw new HttpError(404, 'This friend link is not valid.');
  res.json({ user: rows[0] });
});

async function makeFriends(db, a, b) {
  await db.query('DELETE FROM friend_requests WHERE (from_id = $1 AND to_id = $2) OR (from_id = $2 AND to_id = $1)', [a, b]);
  await db.query(
    'INSERT INTO friendships (user_a, user_b) VALUES (LEAST($1::bigint, $2::bigint), GREATEST($1::bigint, $2::bigint)) ON CONFLICT DO NOTHING',
    [a, b],
  );
}

router.post('/requests/:userId', async (req, res) => {
  const me = req.user.id;
  const { userId } = req.params;
  if (String(userId) === String(me)) throw new HttpError(400, 'You cannot add yourself.');
  const { rows } = await query(
    `SELECT EXISTS (SELECT 1 FROM users WHERE id = $2) AS found, is_blocked($1, $2) AS blocked, are_friends($1, $2) AS friends,
       EXISTS (SELECT 1 FROM friend_requests WHERE from_id = $2 AND to_id = $1) AS waiting`,
    [me, userId],
  );
  const state = rows[0];
  if (!state.found || state.blocked) throw new HttpError(404, 'User not found.');
  if (state.friends) return res.json({ status: 'friends' });
  if (state.waiting) { // they already asked, so this completes it
    await transaction((db) => makeFriends(db, me, userId));
    await notify({ userId, type: 'friend_accept', actorId: me });
    toUser(userId, 'friends:changed', {});
    return res.json({ status: 'friends' });
  }
  await query('INSERT INTO friend_requests (from_id, to_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [me, userId]);
  await notify({ userId, type: 'friend_request', actorId: me });
  toUser(userId, 'friends:changed', {});
  return res.status(201).json({ status: 'sent' });
});

router.post('/requests/:userId/accept', async (req, res) => {
  const me = req.user.id;
  const { userId } = req.params;
  const { rowCount } = await query('SELECT 1 FROM friend_requests WHERE from_id = $1 AND to_id = $2', [userId, me]);
  if (!rowCount) throw new HttpError(404, 'That request is no longer waiting.');
  await transaction((db) => makeFriends(db, me, userId));
  await notify({ userId, type: 'friend_accept', actorId: me });
  toUser(userId, 'friends:changed', {});
  res.json({ status: 'friends' });
});

router.post('/requests/:userId/decline', async (req, res) => {
  await query('DELETE FROM friend_requests WHERE from_id = $1 AND to_id = $2', [req.params.userId, req.user.id]);
  toUser(req.params.userId, 'friends:changed', {});
  res.json({ ok: true });
});

router.delete('/requests/:userId', async (req, res) => {
  await query('DELETE FROM friend_requests WHERE from_id = $1 AND to_id = $2', [req.user.id, req.params.userId]);
  toUser(req.params.userId, 'friends:changed', {});
  res.json({ ok: true });
});

router.post('/close/:userId', async (req, res) => {
  const me = req.user.id;
  const { userId } = req.params;
  const friends = await query('SELECT are_friends($1, $2) AS yes', [me, userId]);
  if (!friends.rows[0].yes) throw new HttpError(400, 'Only friends can be close friends.');
  const removed = await query('DELETE FROM close_friends WHERE owner_id = $1 AND friend_id = $2', [me, userId]);
  if (!removed.rowCount) await query('INSERT INTO close_friends VALUES ($1, $2)', [me, userId]);
  res.json({ closeFriend: !removed.rowCount });
});

router.delete('/:userId', async (req, res) => {
  const me = req.user.id;
  const { userId } = req.params;
  await transaction(async (db) => {
    await db.query('DELETE FROM friendships WHERE user_a = LEAST($1::bigint, $2::bigint) AND user_b = GREATEST($1::bigint, $2::bigint)', [me, userId]);
    await db.query('DELETE FROM close_friends WHERE (owner_id = $1 AND friend_id = $2) OR (owner_id = $2 AND friend_id = $1)', [me, userId]);
  });
  toUser(userId, 'friends:changed', {});
  res.json({ ok: true });
});

export default router;
