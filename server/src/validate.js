import { HttpError } from './errors.js';

export function validEmail(email) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new HttpError(400, 'Please enter a valid email address.');
  }
}

export function validPassword(password) {
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');
  // bcrypt only reads the first 72 bytes.
  if (Buffer.byteLength(password) > 72) throw new HttpError(400, 'Password is too long.');
}

/** 3-50 letters, numbers, dots or underscores, so @mentions always work. */
export function validUsername(raw) {
  const username = String(raw ?? '').trim().replace(/^@/, '');
  if (!username) throw new HttpError(400, 'Please choose a username.');
  if (username.length < 3) throw new HttpError(400, 'Usernames need at least 3 characters.');
  if (username.length > 50) throw new HttpError(400, 'Usernames can be up to 50 characters.');
  if (!/^[A-Za-z0-9_.]+$/.test(username)) {
    throw new HttpError(400, 'Usernames can only use letters, numbers, dots (.) and underscores (_).');
  }
  return username;
}

export function isMinor(dob) {
  const birth = new Date(dob);
  const adult = new Date(birth.getFullYear() + 18, birth.getMonth(), birth.getDate());
  return adult > new Date();
}

export const validId = (id) => /^\d{1,18}$/.test(String(id));
