import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { isMinor } from './validate.js';

const COOKIE = 'fp_session';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: config.cookieSecure,
  path: '/',
});

export function setSession(res, user) {
  const token = jwt.sign({ sub: String(user.id), tv: user.token_version }, config.jwtSecret, { expiresIn: '7d' });
  res.cookie(COOKIE, token, { ...cookieOptions(), maxAge: MAX_AGE_MS });
}

export function clearSession(res) {
  res.clearCookie(COOKIE, cookieOptions());
}

/** Returns the user for a session token, or null. token_version lets a password change end old sessions. */
export async function userFromToken(token) {
  if (!token) return null;
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    return null;
  }
  const { rows } = await query('SELECT * FROM users WHERE id = $1', [payload.sub]);
  const user = rows[0];
  return user && user.token_version === payload.tv && !user.suspended_at ? user : null;
}

export const tokenFromCookies = (cookies) => cookies?.[COOKIE];

export async function requireAuth(req, res, next) {
  const user = await userFromToken(tokenFromCookies(req.cookies));
  if (!user) throw new HttpError(401, 'Please log in.');
  req.user = user;
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user.is_admin) throw new HttpError(403, 'Admins only.');
  next();
}

export const publicUser = (u) => ({
  id: String(u.id),
  username: u.username,
  fullName: u.full_name,
  email: u.email,
  bio: u.bio,
  avatar: u.avatar_url,
  createdAt: u.created_at,
  inviteCode: u.invite_code,
  isAdmin: u.is_admin,
  isMinor: isMinor(u.dob),
  genresChosen: u.genres_chosen,
  settings: {
    friendsAudience: u.friends_audience,
    dmPrivacy: u.dm_privacy,
    showOnline: u.show_online,
    showReadReceipts: u.show_read_receipts,
    showTyping: u.show_typing,
    shareActivity: u.share_activity,
  },
});
