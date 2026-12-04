import { Router } from 'express';
import { query, transaction } from '../db.js';
import { HttpError } from '../errors.js';
import { requireAuth } from '../auth.js';
import { notify } from '../notify.js';
import { toUsers } from '../realtime.js';
import { removeUpload } from '../uploads.js';
import { validId } from '../validate.js';
import { cardSql } from './users.js';

const router = Router();
router.use(requireAuth);

router.param('id', (req, res, next, id) => {
  if (!validId(id)) throw new HttpError(404, 'Lobby not found.');
  next();
});

async function loadLobby(id, userId) {
  const { rows } = await query(
    `SELECT l.id::text AS id, l.name, l.description, l.owner_id::text AS "ownerId", c.id::text AS "conversationId"
     FROM lobbies l
     JOIN lobby_members m ON m.lobby_id = l.id AND m.user_id = $2
     JOIN conversations c ON c.lobby_id = l.id
     WHERE l.id = $1`,
    [id, userId],
  );
  if (!rows[0]) throw new HttpError(404, 'Lobby not found.');
  return rows[0];
}

const ownerOnly = (lobby, req) => {
  if (lobby.ownerId !== String(req.user.id)) throw new HttpError(403, 'Only the lobby owner can do that.');
};

async function addMembers(db, lobbyId, conversationId, adderId, userIds) {
  for (const userId of userIds) {
    if (!validId(userId)) throw new HttpError(400, 'Invalid member.');
    const friend = await db.query('SELECT are_friends($1, $2) AS yes', [adderId, userId]);
    if (!friend.rows[0].yes) throw new HttpError(403, 'You can only add your friends to a lobby.');
    await db.query('INSERT INTO lobby_members VALUES ($1, $2) ON CONFLICT DO NOTHING', [lobbyId, userId]);
    await db.query('INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [conversationId, userId]);
  }
}

router.get('/', async (req, res) => {
  const { rows } = await query(
    `SELECT l.id::text AS id, l.name, l.description, c.id::text AS "conversationId",
       (SELECT count(*)::int FROM lobby_members x WHERE x.lobby_id = l.id) AS members
     FROM lobbies l
     JOIN lobby_members m ON m.lobby_id = l.id AND m.user_id = $1
     JOIN conversations c ON c.lobby_id = l.id
     ORDER BY lower(l.name)`,
    [req.user.id],
  );
  res.json({ lobbies: rows });
});

router.post('/', async (req, res) => {
  const me = req.user.id;
  const name = String(req.body.name || '').trim();
  const description = String(req.body.description || '').trim();
  const memberIds = Array.isArray(req.body.memberIds) ? req.body.memberIds : [];
  if (!name) throw new HttpError(400, 'Please name your lobby.');
  if (name.length > 40) throw new HttpError(400, 'Lobby name can be up to 40 characters.');
  if (description.length > 200) throw new HttpError(400, 'Description can be up to 200 characters.');

  const lobby = await transaction(async (db) => {
    const { rows } = await db.query(
      'INSERT INTO lobbies (name, description, owner_id) VALUES ($1, $2, $3) RETURNING id::text',
      [name, description, me],
    );
    const { id } = rows[0];
    const conv = await db.query(`INSERT INTO conversations (kind, lobby_id) VALUES ('lobby', $1) RETURNING id`, [id]);
    await db.query('INSERT INTO lobby_members VALUES ($1, $2)', [id, me]);
    await db.query('INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2)', [conv.rows[0].id, me]);
    await addMembers(db, id, conv.rows[0].id, me, memberIds);
    return { id };
  });
  for (const userId of memberIds) await notify({ userId, type: 'lobby_invite', actorId: me, lobbyId: lobby.id });
  toUsers(memberIds, 'lobbies:changed', {});
  res.status(201).json({ lobby });
});

router.get('/:id', async (req, res) => {
  const lobby = await loadLobby(req.params.id, req.user.id);
  const members = await query(
    `SELECT ${cardSql}, are_friends(u.id, $2) AS friend
     FROM lobby_members m JOIN users u ON u.id = m.user_id
     WHERE m.lobby_id = $1 ORDER BY u.full_name`,
    [req.params.id, req.user.id],
  );
  res.json({ lobby: { ...lobby, members: members.rows } });
});

router.patch('/:id', async (req, res) => {
  const lobby = await loadLobby(req.params.id, req.user.id);
  ownerOnly(lobby, req);
  const name = String(req.body.name ?? lobby.name).trim();
  const description = String(req.body.description ?? lobby.description).trim();
  if (!name || name.length > 40) throw new HttpError(400, 'Lobby name can be up to 40 characters.');
  if (description.length > 200) throw new HttpError(400, 'Description can be up to 200 characters.');
  await query('UPDATE lobbies SET name = $1, description = $2 WHERE id = $3', [name, description, req.params.id]);
  const members = await query('SELECT user_id FROM lobby_members WHERE lobby_id = $1', [req.params.id]);
  toUsers(members.rows.map((m) => m.user_id), 'lobbies:changed', {});
  res.json({ ok: true });
});

router.delete('/:id', async (req, res) => {
  const lobby = await loadLobby(req.params.id, req.user.id);
  ownerOnly(lobby, req);
  const members = await query('SELECT user_id FROM lobby_members WHERE lobby_id = $1', [req.params.id]);
  const files = await query(
    `SELECT url FROM post_media m JOIN posts p ON p.id = m.post_id WHERE p.lobby_id = $1
     UNION ALL
     SELECT mm.url FROM message_media mm JOIN messages x ON x.id = mm.message_id WHERE x.conversation_id = $2`,
    [req.params.id, lobby.conversationId],
  );
  await query('DELETE FROM lobbies WHERE id = $1', [req.params.id]);
  await Promise.all(files.rows.map((f) => removeUpload(f.url)));
  toUsers(members.rows.map((m) => m.user_id), 'lobbies:changed', {});
  res.json({ ok: true });
});

router.post('/:id/members', async (req, res) => {
  const lobby = await loadLobby(req.params.id, req.user.id);
  ownerOnly(lobby, req);
  const memberIds = Array.isArray(req.body.memberIds) ? req.body.memberIds : [];
  await transaction((db) => addMembers(db, req.params.id, lobby.conversationId, req.user.id, memberIds));
  for (const userId of memberIds) await notify({ userId, type: 'lobby_invite', actorId: req.user.id, lobbyId: req.params.id });
  toUsers(memberIds, 'lobbies:changed', {});
  res.json({ ok: true });
});

// Remove a member, or leave yourself.
router.delete('/:id/members/:userId', async (req, res) => {
  const lobby = await loadLobby(req.params.id, req.user.id);
  const { userId } = req.params;
  if (!validId(userId)) throw new HttpError(404, 'Member not found.');
  const isSelf = userId === String(req.user.id);
  if (!isSelf) ownerOnly(lobby, req);
  if (userId === lobby.ownerId) throw new HttpError(400, 'The owner can delete the lobby instead of leaving it.');
  await transaction(async (db) => {
    await db.query('DELETE FROM lobby_members WHERE lobby_id = $1 AND user_id = $2', [req.params.id, userId]);
    await db.query('DELETE FROM conversation_members WHERE conversation_id = $1 AND user_id = $2', [lobby.conversationId, userId]);
  });
  toUsers([userId], 'lobbies:changed', {});
  res.json({ ok: true });
});

export default router;
