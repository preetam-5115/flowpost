import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { config } from './config.js';
import { createWriteStream } from 'node:fs';
import { decryptRange, encryptFile, encryptedPath } from './crypto.js';
import { HttpError } from './errors.js';

// SVG is left out on purpose: it can carry scripts.
const IMAGE_TYPES = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif',
  'image/webp': '.webp', 'image/avif': '.avif',
};
const VIDEO_TYPES = {
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/ogg': '.ogv', 'video/quicktime': '.mov',
};

const MB = 1024 * 1024;
const tempDir = path.join(config.uploadsDir, 'tmp');

function makeUpload({ allowed, maxSize, rejectMessage, destination = tempDir }) {
  return multer({
    storage: multer.diskStorage({
      destination,
      filename: (req, file, cb) => cb(null, crypto.randomUUID() + allowed[file.mimetype]),
    }),
    limits: { fileSize: maxSize, fieldSize: 2 * MB },
    fileFilter: (req, file, cb) => {
      if (allowed[file.mimetype]) cb(null, true);
      else cb(new HttpError(415, rejectMessage));
    },
  });
}

export const mediaUpload = makeUpload({
  allowed: { ...IMAGE_TYPES, ...VIDEO_TYPES },
  maxSize: 50 * MB,
  rejectMessage: 'Only JPG, PNG, GIF, WEBP, AVIF, MP4, WEBM, OGG and MOV files are allowed.',
});

// Avatars show next to Global posts, so they are public and not encrypted.
export const avatarUpload = makeUpload({
  allowed: IMAGE_TYPES,
  maxSize: 5 * MB,
  rejectMessage: 'Avatar must be a JPG, PNG, GIF, WEBP or AVIF image.',
  destination: config.uploadsDir,
});

export const avatarUrl = (file) => `/uploads/${file.filename}`;
export const mediaType = (file) => (file.mimetype.startsWith('video/') ? 'video' : 'image');

/** Encrypts an uploaded file. `owner` is { post_id } | { story_id } | { message_id }. */
export async function storeEncrypted(db, file, scope, owner) {
  const id = crypto.randomUUID();
  const iv = await encryptFile(scope, file.path, id);
  const [column, value] = Object.entries(owner)[0];
  await db.query(
    `INSERT INTO media_files (id, scope, mime, size, iv, ${column}) VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, scope, file.mimetype, file.size, iv, value],
  );
  return `/api/media/${id}`;
}

/** Re-encrypts a stored file under another scope, for example when a message is forwarded to another chat. */
export async function copyEncrypted(db, url, scope, owner) {
  const sourceId = path.basename(url);
  const { rows } = await db.query('SELECT * FROM media_files WHERE id = $1', [sourceId]);
  const file = rows[0];
  if (!file) return null;
  const temp = path.join(tempDir, `${crypto.randomUUID()}.copy`);
  await decryptRange({ scope: file.scope, id: file.id, iv: file.iv, start: 0, end: Number(file.size) - 1, destination: createWriteStream(temp) });
  return storeEncrypted(db, { path: temp, mimetype: file.mime, size: Number(file.size) }, scope, owner);
}

export async function removeUpload(url) {
  if (url?.startsWith('/uploads/')) {
    await fs.rm(path.join(config.uploadsDir, path.basename(url)), { force: true }).catch(() => {});
  } else if (url?.startsWith('/api/media/')) {
    await fs.rm(encryptedPath(path.basename(url)), { force: true }).catch(() => {});
  }
}

export async function removeRequestFiles(req) {
  const files = [...(req.files || []), ...(req.file ? [req.file] : [])];
  await Promise.all(files.map((f) => fs.rm(f.path, { force: true }).catch(() => {})));
}
