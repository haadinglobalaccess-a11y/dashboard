// Password hashing (scrypt), server-side sessions, CSRF tokens, rate limiting.
import crypto from 'node:crypto';
import { all, get, run, insert } from '../db.js';
import { config } from '../config.js';
import { HttpError, parseCookies, setCookie } from './http.js';

const N = 16384, R = 8, P = 1, KEYLEN = 64;
export const SESSION_COOKIE = 'opsdesk_sid';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  try {
    const [algo, n, r, p, saltB64, hashB64] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, { N: +n, r: +r, p: +p });
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

// A dummy hash so that unknown emails take the same time as wrong passwords.
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));
export const burnTime = (pw) => verifyPassword(pw, DUMMY_HASH);

export function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 10) return 'Password must be at least 10 characters.';
  if (pw.length > 200) return 'Password is too long.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must include letters and numbers.';
  return null;
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function createSession(res, user, req, ip) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(24).toString('base64url');
  const expires = new Date(Date.now() + config.sessionDays * 864e5).toISOString().replace('T', ' ').slice(0, 19);
  insert('sessions', { id: sha256(token), user_id: user.id, csrf, ip, user_agent: String(req.headers['user-agent'] || '').slice(0, 300), expires_at: expires });
  setCookie(res, SESSION_COOKIE, token, { maxAge: config.sessionDays * 86400 });
  return { csrf };
}

export function loadSession(req) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  const id = sha256(token);
  const s = get(`SELECT s.id AS sid, s.csrf, s.expires_at, s.last_seen_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.id = ? AND s.expires_at > datetime('now')`, id);
  if (!s) return null;
  if (s.status !== 'active') { run('DELETE FROM sessions WHERE id = ?', id); return null; }
  // Touch at most once a minute to keep writes low.
  if (Date.now() - Date.parse(s.last_seen_at + 'Z') > 60000) run("UPDATE sessions SET last_seen_at = datetime('now') WHERE id = ?", id);
  return s;
}

export function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (token) run('DELETE FROM sessions WHERE id = ?', sha256(token));
  setCookie(res, SESSION_COOKIE, '', { maxAge: 0 });
}

export const revokeUserSessions = (userId, exceptSid) =>
  run('DELETE FROM sessions WHERE user_id = ? AND id IS NOT ?', userId, exceptSid ?? null);

export const listSessions = (userId) =>
  all('SELECT id, ip, user_agent, created_at, last_seen_at, expires_at FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC', userId);

export function createResetToken(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  insert('password_resets', { token_hash: sha256(token), user_id: userId, expires_at: expires });
  return token;
}

export function consumeResetToken(token) {
  const row = get("SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')", sha256(String(token || '')));
  if (!row) return null;
  run("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?", row.id);
  return row.user_id;
}

export function purgeExpired() {
  run("DELETE FROM sessions WHERE expires_at <= datetime('now')");
  run("DELETE FROM password_resets WHERE expires_at <= datetime('now', '-1 day')");
}

// ---------- Rate limiting (in-memory sliding window) ----------
export class RateLimiter {
  constructor(limit, windowMs) { this.limit = limit; this.windowMs = windowMs; this.hits = new Map(); }
  hit(key) {
    const now = Date.now();
    const arr = (this.hits.get(key) || []).filter(t => now - t < this.windowMs);
    // Requests that are refused do not count, so a client that keeps retrying is let back in once the window moves on.
    const allowed = arr.length < this.limit;
    if (allowed) arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > 10000) this.sweep(now);
    return allowed;
  }
  reset(key) { this.hits.delete(key); }
  sweep(now = Date.now()) {
    for (const [k, arr] of this.hits) if (!arr.some(t => now - t < this.windowMs)) this.hits.delete(k);
  }
}

export const loginLimiter = new RateLimiter(config.loginRateLimit, 15 * 60 * 1000);
export const resetLimiter = new RateLimiter(5, 60 * 60 * 1000);
export const apiLimiter = new RateLimiter(config.apiRateLimit, 60 * 1000);

export function assertCsrf(req, session) {
  const header = req.headers['x-csrf-token'];
  if (!header || typeof header !== 'string' || header.length !== session.csrf.length ||
      !crypto.timingSafeEqual(Buffer.from(header), Buffer.from(session.csrf))) {
    throw new HttpError(403, 'Security token missing or expired. Refresh the page and try again.');
  }
}
