// Every lobby and DM has its own AES-256 key. Those keys are stored wrapped by ENCRYPTION_KEY.
// Scopes: 'global', 'friends:<userId>', 'lobby:<id>', 'dm:<conversationId>'.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from './config.js';
import { query } from './db.js';

const master = Buffer.from(config.encryptionKey, 'hex');
const cache = new Map();
const b64 = (buf) => buf.toString('base64');

function gcmEncrypt(key, plain, aad) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return `v1.${b64(iv)}.${b64(cipher.getAuthTag())}.${b64(data)}`;
}

function gcmDecrypt(key, value, aad) {
  const [, iv, tag, data] = value.split('.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]);
}

async function keyFor(scope) {
  if (cache.has(scope)) return cache.get(scope);
  const wrapped = gcmEncrypt(master, crypto.randomBytes(32), `key:${scope}`);
  await query('INSERT INTO encryption_keys (scope, wrapped_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [scope, wrapped]);
  const { rows } = await query('SELECT wrapped_key FROM encryption_keys WHERE scope = $1', [scope]);
  const key = gcmDecrypt(master, rows[0].wrapped_key, `key:${scope}`);
  cache.set(scope, key);
  return key;
}

export async function encrypt(scope, text) {
  if (!text) return '';
  return gcmEncrypt(await keyFor(scope), Buffer.from(text, 'utf8'), scope);
}

export async function decrypt(scope, value) {
  if (!value || !value.startsWith('v1.')) return value || ''; // nothing stored, or first-version text
  try {
    return gcmDecrypt(await keyFor(scope), value, scope).toString('utf8');
  } catch {
    return '[This content could not be decrypted]';
  }
}

export const postScope = (post) => {
  const scope = post.scope;
  if (scope === 'friends') return `friends:${post.authorId ?? post.author_id}`;
  if (scope === 'lobby') return `lobby:${post.lobbyId ?? post.lobby_id}`;
  return 'global';
};

// Files use AES-CTR so a video can be decrypted from any point when someone seeks.
export const encryptedPath = (id) => path.join(config.uploadsDir, `${id}.enc`);

export async function encryptFile(scope, sourcePath, id) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-ctr', await keyFor(scope), iv);
  await pipeline(fs.createReadStream(sourcePath), cipher, fs.createWriteStream(encryptedPath(id)));
  await fsp.rm(sourcePath, { force: true });
  return b64(iv);
}

function ivAt(iv, block) {
  const out = Buffer.from(iv);
  let carry = BigInt(block);
  for (let i = 15; i >= 0 && carry > 0n; i -= 1) {
    const sum = BigInt(out[i]) + (carry & 0xffn);
    out[i] = Number(sum & 0xffn);
    carry = (carry >> 8n) + (sum >> 8n);
  }
  return out;
}

export async function decryptRange({ scope, id, iv, start, end, destination }) {
  const block = Math.floor(start / 16);
  let skip = start - block * 16;
  const decipher = crypto.createDecipheriv('aes-256-ctr', await keyFor(scope), ivAt(Buffer.from(iv, 'base64'), block));
  const trim = new Transform({
    transform(chunk, enc, done) {
      const drop = Math.min(skip, chunk.length);
      skip -= drop;
      done(null, chunk.subarray(drop));
    },
  });
  await pipeline(fs.createReadStream(encryptedPath(id), { start: block * 16, end }), decipher, trim, destination);
}
