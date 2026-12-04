// Usage: npm run make-admin -- <username or email>
import { pool, query } from '../src/db.js';

const who = String(process.argv[2] || '').toLowerCase();
const { rowCount } = await query('UPDATE users SET is_admin = TRUE WHERE lower(username) = $1 OR lower(email) = $1', [who]);
console.log(rowCount ? `${who} is now an admin.` : `No account found for "${who}".`);
await pool.end();
