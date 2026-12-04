import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { query, transaction } from '../db.js';
import { HttpError } from '../errors.js';
import { clearSession, publicUser, setSession, userFromToken, tokenFromCookies } from '../auth.js';
import { sendPasswordReset } from '../mailer.js';
import { isMinor, validEmail, validUsername, validPassword } from '../validate.js';

const router = Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.AUTH_RATE_LIMIT || 60),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
});

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

function ageOn(dob, today = new Date()) {
  let age = today.getFullYear() - dob.getFullYear();
  const beforeBirthday =
    today.getMonth() < dob.getMonth() ||
    (today.getMonth() === dob.getMonth() && today.getDate() < dob.getDate());
  if (beforeBirthday) age -= 1;
  return age;
}

router.get('/me', async (req, res) => {
  const user = await userFromToken(tokenFromCookies(req.cookies));
  res.json({ user: user ? publicUser(user) : null });
});

router.post('/signup', limiter, async (req, res) => {
  const fullName = String(req.body.fullName || '').trim();
  const username = validUsername(req.body.username);
  const email = String(req.body.email || '').trim().toLowerCase();
  const dob = String(req.body.dob || '');
  const password = String(req.body.password || '');

  if (!fullName || fullName.length > 100) throw new HttpError(400, 'Please enter your full name.');
  validEmail(email);
  validPassword(password);

  const birth = new Date(dob);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(birth.getTime()) || birth > new Date()) {
    throw new HttpError(400, 'Please enter a valid date of birth.');
  }
  if (ageOn(birth) < 13) throw new HttpError(400, 'You must be at least 13 to sign up.');

  const hash = await bcrypt.hash(password, 10);
  const inviteCode = crypto.randomBytes(12).toString('hex');
  try {
    const { rows } = await query(
      `INSERT INTO users (username, full_name, email, dob, password_hash, invite_code, show_online)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [username, fullName, email, dob, hash, inviteCode, !isMinor(dob)],
    );
    setSession(res, rows[0]);
    res.status(201).json({ user: publicUser(rows[0]) });
  } catch (err) {
    if (err.code === '23505') {
      throw new HttpError(409, err.constraint === 'users_email_key' ? 'Email already registered.' : 'That username is taken.');
    }
    throw err;
  }
});

router.post('/login', limiter, async (req, res) => {
  const identifier = String(req.body.identifier || '').trim().normalize('NFC').toLowerCase();
  const password = String(req.body.password || '');
  const { rows } = await query('SELECT * FROM users WHERE lower(username) = $2 OR lower(email) = $1', [identifier, identifier.replace(/^@/, '')]);
  let user = null;
  for (const candidate of rows) {
    if (await bcrypt.compare(password, candidate.password_hash)) user = candidate;
  }
  if (!user) throw new HttpError(401, 'Invalid credentials. Try again or sign up.');
  if (user.suspended_at) throw new HttpError(403, 'This account has been suspended.');
  setSession(res, user);
  res.json({ user: publicUser(user) });
});

router.post('/logout', (req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

router.post('/forgot-password', limiter, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const { rows } = await query('SELECT * FROM users WHERE lower(email) = $1', [email]);
  const user = rows[0];
  if (user) {
    const token = crypto.randomBytes(32).toString('hex');
    await query('DELETE FROM password_resets WHERE user_id = $1', [user.id]);
    await query(
      `INSERT INTO password_resets (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + interval '1 hour')`,
      [hashToken(token), user.id],
    );
    await sendPasswordReset(user, `${config.appUrl}/reset-password/${token}`);
  }
  // The same answer either way, so this page can't be used to find out who has an account.
  res.json({ ok: true });
});

router.post('/reset-password', limiter, async (req, res) => {
  const token = String(req.body.token || '');
  const password = String(req.body.password || '');
  validPassword(password);
  const hash = await bcrypt.hash(password, 10);

  await transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE password_resets SET used_at = now()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
       RETURNING user_id`,
      [hashToken(token)],
    );
    if (!rows[0]) throw new HttpError(400, 'This reset link is invalid or has expired.');
    await db.query(
      'UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2',
      [hash, rows[0].user_id],
    );
  });
  clearSession(res);
  res.json({ ok: true });
});

export default router;
