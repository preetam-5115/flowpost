import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import multer from 'multer';
import { config } from './config.js';
import { pool } from './db.js';
import { HttpError } from './errors.js';
import { attachRealtime } from './realtime.js';
import { removeRequestFiles } from './uploads.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import postRoutes from './routes/posts.js';
import metaRoutes from './routes/meta.js';
import friendRoutes from './routes/friends.js';
import lobbyRoutes from './routes/lobbies.js';
import chatRoutes from './routes/chats.js';
import storyRoutes from './routes/stories.js';
import notificationRoutes from './routes/notifications.js';
import reportRoutes from './routes/reports.js';
import mediaRoutes from './routes/media.js';
import { purgeExpired } from './housekeeping.js';

fs.mkdirSync(path.join(config.uploadsDir, 'tmp'), { recursive: true });

const app = express();
app.disable('x-powered-by');
app.use(
  helmet({
    strictTransportSecurity: config.cookieSecure,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        workerSrc: ["'self'", 'blob:'],
        upgradeInsecureRequests: null,
      },
    },
  }),
);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
// Only avatars and first-version uploads live here. Encrypted files are never served from this folder.
app.use('/uploads', (req, res, next) => {
  if (req.path.endsWith('.enc') || req.path.startsWith('/tmp')) return res.status(404).end();
  return next();
}, express.static(config.uploadsDir, { maxAge: '30d', index: false }));

app.get('/api/health', async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
});
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/meta', metaRoutes);
app.use('/api/friends', friendRoutes);
app.use('/api/lobbies', lobbyRoutes);
app.use('/api/chats', chatRoutes);
app.use('/api/stories', storyRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// After "npm run build" the API server also serves the React site.
if (fs.existsSync(path.join(config.clientDist, 'index.html'))) {
  app.use(express.static(config.clientDist));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/uploads/')) return next();
    res.sendFile(path.join(config.clientDist, 'index.html'));
  });
}

app.use(async (err, req, res, next) => {
  await removeRequestFiles(req);
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err instanceof multer.MulterError) {
    const message = {
      LIMIT_FILE_SIZE: req.path.startsWith('/users') || req.originalUrl.includes('/users')
        ? 'Image too large (max 5MB)'
        : 'File too large (max 50MB)',
      LIMIT_UNEXPECTED_FILE: 'Too many files.',
    }[err.code] || 'Upload failed.';
    return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: message });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

const server = http.createServer(app);
attachRealtime(server);

try {
  await pool.query('SELECT 1 FROM media_files LIMIT 1');
} catch (err) {
  console.error(`\nCould not use the database "${config.db.database}": ${err.message}`);
  console.error('Check that PostgreSQL is running and DB_PASSWORD in server/.env is right, then run "npm run setup".\n');
  process.exit(1);
}

await purgeExpired();
setInterval(() => purgeExpired().catch(console.error), 5 * 60 * 1000);

server.listen(config.port, () => {
  console.log(`FlowPost API running on http://localhost:${config.port}`);
});
