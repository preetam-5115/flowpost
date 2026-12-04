import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
export const serverRoot = path.resolve(here, '..');
dotenv.config({ path: path.join(serverRoot, '.env'), quiet: true });

const env = process.env;

export const config = {
  port: Number(env.PORT || 4000),
  appUrl: (env.APP_URL || 'http://localhost:5173').replace(/\/$/, ''),
  jwtSecret: env.JWT_SECRET || '',
  encryptionKey: env.ENCRYPTION_KEY || '',
  ice: {
    stun: env.STUN_URL || 'stun:stun.l.google.com:19302',
    turn: env.TURN_URL || '',
    turnUser: env.TURN_USERNAME || '',
    turnPassword: env.TURN_PASSWORD || '',
  },
  cookieSecure: env.COOKIE_SECURE === 'true',
  uploadsDir: path.join(serverRoot, 'uploads'),
  clientDist: path.resolve(serverRoot, '..', 'client', 'dist'),
  db: {
    host: env.DB_HOST || 'localhost',
    port: Number(env.DB_PORT || 5432),
    user: env.DB_USER || 'postgres',
    password: env.DB_PASSWORD || '',
    database: env.DB_NAME || 'flowpost',
  },
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT || 587),
    user: env.SMTP_USER || '',
    password: env.SMTP_PASSWORD || '',
    from: env.SMTP_FROM || 'FlowPost <no-reply@flowpost.local>',
  },
};

if (!config.jwtSecret || config.jwtSecret === 'change-me') {
  console.error('JWT_SECRET is not set. Run "npm run setup" from the project folder first.');
  process.exit(1);
}
if (!/^[0-9a-f]{64}$/i.test(config.encryptionKey)) {
  console.error('ENCRYPTION_KEY is not set. Run "npm run setup" from the project folder first.');
  process.exit(1);
}
