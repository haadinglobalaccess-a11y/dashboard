// Loads configuration from environment variables, with an optional .env file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = val;
  }
}
loadDotEnv();

const env = process.env;
const int = (v, d) => (v === undefined || v === '' ? d : parseInt(v, 10));

export const config = {
  env: env.NODE_ENV || 'development',
  port: int(env.PORT, 3000),
  host: env.HOST || '0.0.0.0',
  appUrl: env.APP_URL || `http://localhost:${int(env.PORT, 3000)}`,
  dbFile: path.resolve(ROOT, env.DATABASE_FILE || 'data/opsdesk.db'),
  uploadDir: path.resolve(ROOT, env.UPLOAD_DIR || 'data/uploads'),
  backupDir: path.resolve(ROOT, env.BACKUP_DIR || 'data/backups'),
  maxUploadMb: int(env.MAX_UPLOAD_MB, 15),
  sessionDays: int(env.SESSION_DAYS, 7),
  // Cookies get the Secure flag automatically when APP_URL is https.
  secureCookies: (env.APP_URL || '').startsWith('https://') || env.SECURE_COOKIES === 'true',
  trustProxy: env.TRUST_PROXY === 'true',
  loginRateLimit: int(env.LOGIN_RATE_LIMIT, 10), // attempts per 15 min per IP
  apiRateLimit: int(env.API_RATE_LIMIT, 600), // requests per minute per IP
  email: {
    provider: env.EMAIL_PROVIDER || 'none', // none | console | webhook
    webhookUrl: env.EMAIL_WEBHOOK_URL || '',
    from: env.EMAIL_FROM || 'HaadinGlobal <no-reply@example.com>'
  },
  google: {
    clientId: env.GOOGLE_CLIENT_ID || '',
    clientSecret: env.GOOGLE_CLIENT_SECRET || ''
  },
  logLevel: env.LOG_LEVEL || 'info'
};

export const isProd = config.env === 'production';
