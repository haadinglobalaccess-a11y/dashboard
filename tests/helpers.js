// Test harness: boots the real server on a random port with a throwaway database.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export async function startApp({ seedData = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opsdesk-test-'));
  process.env.DATABASE_FILE = path.join(dir, 'test.db');
  process.env.UPLOAD_DIR = path.join(dir, 'uploads');
  process.env.BACKUP_DIR = path.join(dir, 'backups');
  process.env.LOG_LEVEL = 'silent';
  process.env.LOGIN_RATE_LIMIT = '1000';
  process.env.API_RATE_LIMIT = '100000';
  const db = await import('../server/db.js');
  db.openDb(process.env.DATABASE_FILE);
  if (seedData) (await import('../server/seed.js')).seed({ quiet: true });
  const { createServer } = await import('../server/app.js');
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base, db, dir,
    async stop() { await new Promise(r => server.close(r)); db.closeDb(); fs.rmSync(dir, { recursive: true, force: true }); }
  };
}

/** Minimal browser-like client: cookie jar + CSRF header. */
export class Client {
  constructor(base) { this.base = base; this.cookie = ''; this.csrf = null; }
  async req(method, p, body, { raw = false, headers = {} } = {}) {
    const h = { ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    if (method !== 'GET' && this.csrf) h['X-CSRF-Token'] = this.csrf;
    let payload;
    if (body instanceof Buffer) payload = body;
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(this.base + '/api' + p, { method, headers: h, body: payload });
    const sc = res.headers.getSetCookie?.() || [];
    for (const c of sc) {
      const [pair] = c.split(';');
      if (pair.startsWith('opsdesk_sid=')) this.cookie = pair.endsWith('=') ? '' : pair;
    }
    if (raw) return res;
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b = {}) { return this.req('POST', p, b); }
  patch(p, b) { return this.req('PATCH', p, b); }
  put(p, b) { return this.req('PUT', p, b); }
  del(p) { return this.req('DELETE', p); }
  async login(email, password = 'Demo@12345') {
    const r = await this.post('/auth/login', { email, password });
    if (r.status === 200) { const me = await this.get('/auth/me'); this.csrf = me.data?.csrf; this.me = me.data; }
    return r;
  }
}

export async function as(base, email) { const c = new Client(base); const r = await c.login(email); if (r.status !== 200) throw new Error(`login failed for ${email}: ${JSON.stringify(r.data)}`); return c; }
