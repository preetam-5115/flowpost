// Encrypts anything written by the first version of FlowPost. Safe to run again.
import { encrypt, postScope } from './crypto.js';
import { query } from './db.js';

const plain = (column) => `${column} <> '' AND ${column} NOT LIKE 'v1.%'`;

export async function encryptExisting() {
  const posts = await query(`SELECT id, title, body, scope, author_id, lobby_id FROM posts WHERE (${plain('title')}) OR (${plain('body')})`);
  for (const post of posts.rows) {
    const scope = postScope(post);
    const title = post.title.startsWith('v1.') ? post.title : await encrypt(scope, post.title);
    const body = post.body.startsWith('v1.') ? post.body : await encrypt(scope, post.body);
    await query('UPDATE posts SET title = $1, body = $2 WHERE id = $3', [title, body, post.id]);
  }
  const replies = await query(
    `SELECT r.id, r.body, p.scope, p.author_id, p.lobby_id FROM replies r JOIN posts p ON p.id = r.post_id
     WHERE r.thread_id IS NULL AND r.body NOT LIKE 'v1.%'`,
  );
  for (const reply of replies.rows) {
    await query('UPDATE replies SET body = $1 WHERE id = $2', [await encrypt(postScope(reply), reply.body), reply.id]);
  }
  return posts.rowCount + replies.rowCount;
}
