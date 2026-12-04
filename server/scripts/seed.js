// Adds demo accounts, friendships, a lobby and posts. Safe to run again.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { encrypt } from '../src/crypto.js';
import { pool, query } from '../src/db.js';

const PASSWORD = 'demo1234';
const hash = await bcrypt.hash(PASSWORD, 10);

async function addUser(username, fullName, isAdmin = false) {
  const created = await query(
    `INSERT INTO users (username, full_name, email, dob, password_hash, bio, invite_code, is_admin)
     VALUES ($1, $2, $3, '1998-05-14', $4, 'Demo account', $5, $6)
     ON CONFLICT DO NOTHING RETURNING id`,
    [username, fullName, `${username}@example.com`, hash, crypto.randomBytes(12).toString('hex'), isAdmin],
  );
  if (created.rows[0]) return { id: created.rows[0].id, isNew: true };
  const { rows } = await query('SELECT id FROM users WHERE lower(username) = $1', [username]);
  if (isAdmin) await query('UPDATE users SET is_admin = TRUE WHERE id = $1', [rows[0].id]);
  return { id: rows[0].id, isNew: false };
}

const befriend = (a, b) => query(
  `INSERT INTO friendships (user_a, user_b) VALUES (LEAST($1::bigint, $2::bigint), GREATEST($1::bigint, $2::bigint)) ON CONFLICT DO NOTHING`,
  [a, b],
);

const asha = await addUser('asha', 'Asha Demo', true);
const ravi = await addUser('ravi', 'Ravi Demo');
const meera = await addUser('meera', 'Meera Demo');

await befriend(asha.id, ravi.id);
await befriend(ravi.id, meera.id);

const topicId = async (name) => (await query('SELECT id FROM topics WHERE name = $1', [name])).rows[0].id;
const addPost = async (authorId, scope, title, body, topic) => {
  const keyScope = scope === 'friends' ? `friends:${authorId}` : 'global';
  const { rows } = await query(
    'INSERT INTO posts (author_id, topic_id, title, body, scope) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [authorId, topic ? await topicId(topic) : null, await encrypt(keyScope, title), await encrypt(keyScope, body), scope],
  );
  return rows[0].id;
};

if (asha.isNew && ravi.isNew) {
  const first = await addPost(asha.id, 'global', 'What should we build next on FlowPost?', '<div>Share your <b>ideas</b> here. Everyone can read this one.</div>', 'Tech');
  const second = await addPost(ravi.id, 'global', 'A question about concrete curing', '<div>Why does concrete keep gaining strength for weeks after it is poured?</div>', 'Science');
  await query('INSERT INTO post_votes VALUES ($1, $2, 1), ($3, $4, 1)', [first, ravi.id, second, asha.id]);
  await query('INSERT INTO replies (post_id, author_id, body) VALUES ($1, $2, $3)', [first, ravi.id, await encrypt('global', 'A way to follow topics would be useful.')]);
}

if (meera.isNew) {
  await addPost(ravi.id, 'friends', 'Friends only', '<div>Only my friends can see this post.</div>');
  const lobby = await query(`INSERT INTO lobbies (name, description, owner_id) VALUES ('Gaming', 'Friday night games', $1) RETURNING id`, [ravi.id]);
  const conv = await query(`INSERT INTO conversations (kind, lobby_id) VALUES ('lobby', $1) RETURNING id`, [lobby.rows[0].id]);
  for (const person of [ravi, asha, meera]) {
    await query('INSERT INTO lobby_members VALUES ($1, $2)', [lobby.rows[0].id, person.id]);
    await query('INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2)', [conv.rows[0].id, person.id]);
  }
  await query('INSERT INTO messages (conversation_id, sender_id, body) VALUES ($1, $2, $3)', [conv.rows[0].id, ravi.id, await encrypt(`lobby:${lobby.rows[0].id}`, 'Who is in for tonight?')]);
}
console.log(`Demo accounts ready: asha (admin), ravi, meera. Password: ${PASSWORD}`);
console.log('asha and ravi are friends, ravi and meera are friends. asha and meera are not.');
await pool.end();
