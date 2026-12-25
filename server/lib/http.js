// Minimal HTTP toolkit: router, body parsing, cookies, errors, static files, security headers.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, isProd } from '../config.js';
import { log } from './log.js';

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
export const bad = (msg, details) => new HttpError(400, msg, details);
export const forbidden = (msg = 'You do not have permission to do that.') => new HttpError(403, msg);
export const notFound = (msg = 'Not found.') => new HttpError(404, msg);

/** decodeURIComponent that never throws (malformed %-sequences are left as-is). */
export function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

export class Router {
  constructor() { this.routes = []; }
  add(method, pattern, ...handlers) {
    const keys = [];
    const rx = new RegExp('^' + pattern.replace(/\/:(\w+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
    this.routes.push({ method, rx, keys, handlers });
  }
  get(p, ...h) { this.add('GET', p, ...h); }
  post(p, ...h) { this.add('POST', p, ...h); }
  put(p, ...h) { this.add('PUT', p, ...h); }
  patch(p, ...h) { this.add('PATCH', p, ...h); }
  delete(p, ...h) { this.add('DELETE', p, ...h); }
  match(method, pathname) {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.rx.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = safeDecode(m[i + 1]); });
      return { handlers: r.handlers, params };
    }
    return pathMatched ? { methodNotAllowed: true } : null;
  }
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = safeDecode(part.slice(i + 1).trim());
  }
  return out;
}

export function setCookie(res, name, value, { maxAge, httpOnly = true } = {}) {
  const bits = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Lax'];
  if (httpOnly) bits.push('HttpOnly');
  if (config.secureCookies) bits.push('Secure');
  if (maxAge !== undefined) bits.push(`Max-Age=${maxAge}`);
  const prev = res.getHeader('Set-Cookie') || [];
  res.setHeader('Set-Cookie', [...(Array.isArray(prev) ? prev : [prev]), bits.join('; ')]);
}

export function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new HttpError(413, `Request body too large (limit ${Math.round(limitBytes / 1048576)} MB).`));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function readJson(req) {
  const buf = await readBody(req, 1024 * 1024);
  if (!buf.length) return {};
  try {
    const v = JSON.parse(buf.toString('utf8'));
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('not object');
    return v;
  } catch {
    throw bad('Request body must be a JSON object.');
  }
}

export function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "img-src 'self' data: https:",
    "media-src 'self' https:",
    "frame-src https://drive.google.com https://www.youtube.com https://player.vimeo.com",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; '));
  if (config.secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
}

export function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

export function sendError(res, err, req) {
  if (err instanceof HttpError) {
    return sendJson(res, err.status, { error: err.message, details: err.details });
  }
  // Database constraint violations are bad input (a duplicate, a missing required value), not server faults.
  const msg = String(err?.message || '');
  if (err?.code === 'ERR_SQLITE_ERROR' || /constraint failed/i.test(msg)) {
    if (/UNIQUE constraint failed/i.test(msg)) {
      const field = (/UNIQUE constraint failed: \w+\.(\w+)/i.exec(msg) || [])[1];
      return sendJson(res, 409, { error: `That ${field ? field.replace(/_/g, ' ') : 'value'} is already in use. Please choose another.` });
    }
    if (/NOT NULL constraint failed/i.test(msg)) {
      const field = (/NOT NULL constraint failed: \w+\.(\w+)/i.exec(msg) || [])[1];
      return sendJson(res, 400, { error: `${field ? field.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase()) : 'A required value'} can’t be empty.` });
    }
    if (/(CHECK|FOREIGN KEY) constraint failed/i.test(msg)) {
      return sendJson(res, 400, { error: 'That value isn’t allowed, or it refers to a record that no longer exists.' });
    }
  }
  log.error('Unhandled error', { path: req?.url, err: err?.stack || String(err) });
  return sendJson(res, 500, { error: isProd ? 'Something went wrong. Please try again.' : String(err?.message || err) });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'
};

/** Short hash of every script and stylesheet: changes whenever a release changes one of them. */
function assetVersion(root) {
  const hash = crypto.createHash('sha256');
  for (const dir of ['css', 'js']) {
    for (const f of fs.readdirSync(path.join(root, dir), { recursive: true }).map(String).sort()) {
      const file = path.join(root, dir, f);
      if (fs.statSync(file).isFile()) hash.update(f).update(fs.readFileSync(file));
    }
  }
  return hash.digest('hex').slice(0, 10);
}

export function serveStatic(root) {
  const rootResolved = path.resolve(root);
  // Some hosts (Hostinger) tell browsers to keep .js/.css for days, whatever we send, so people kept
  // running an old release. The page therefore loads them from /v-<hash>/…, a new address per release;
  // the scripts' relative imports stay under the same prefix.
  const prefix = `/v-${assetVersion(rootResolved)}`;
  const page = fs.readFileSync(path.join(rootResolved, 'index.html'), 'utf8').replace(/(href|src)="(\/(?:css|js)\/)/g, `$1="${prefix}$2`);
  return (req, res, pathname) => {
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('Bad request'); }
    if (rel.includes('\0')) { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('Bad request'); }
    rel = rel.replace(/^\/v-[0-9a-f]{10}(?=\/(?:css|js)\/)/, '');
    if (rel === '/' || rel === '/index.html' || !path.extname(rel)) { // SPA fallback
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Content-Length': Buffer.byteLength(page), 'Cache-Control': 'no-cache' });
      return res.end(page);
    }
    const file = path.resolve(rootResolved, '.' + rel);
    if (!file.startsWith(rootResolved + path.sep)) { res.writeHead(403); return res.end(); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      const ext = path.extname(file);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': 'public, max-age=300'
      });
      fs.createReadStream(file).pipe(res);
    });
  };
}

export function clientIp(req) {
  if (config.trustProxy) {
    const f = req.headers['x-forwarded-for'];
    if (f) return String(f).split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}
