// Regression tests for input the UI really sends (blank form fields) and for malformed requests.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, as } from './helpers.js';
import { RateLimiter } from '../server/lib/auth.js';

let app, admin;
before(async () => {
  app = await startApp();
  admin = await as(app.base, 'admin@northwind.test');
});
after(async () => { await app.stop(); });

test('scripts and styles load from an address that changes with each release', async () => {
  const res = await fetch(app.base + '/profile');
  const html = await res.text();
  assert.equal(res.headers.get('cache-control'), 'no-cache');
  const links = [...html.matchAll(/(?:href|src)="([^"]+\.(?:js|css))"/g)].map(m => m[1]);
  assert.equal(links.length, 3);
  for (const link of links) {
    assert.match(link, /^\/v-[0-9a-f]{10}\/(js|css)\//);
    const file = await fetch(app.base + link);
    assert.equal(file.status, 200);
    assert.equal(await file.text(), await (await fetch(app.base + link.replace(/^\/v-[0-9a-f]{10}/, ''))).text());
  }
  assert.equal((await fetch(app.base + '/v-0123456789/js/main.js')).status, 200, 'a page opened before a release keeps working');
  assert.notEqual((await fetch(app.base + '/v-0123456789/js/%2e%2e/%2e%2e/package.json')).status, 200);
});

test('malformed URLs and cookies are rejected without taking the server down', async () => {
  const bad = await fetch(app.base + '/%E0%A4%A');
  assert.equal(bad.status, 400);
  const badApi = await fetch(app.base + '/api/tasks/%E0', { headers: { Cookie: 'x=%E0' } });
  assert.equal(badApi.status, 401);
  const ok = await fetch(app.base + '/api/health');
  assert.equal(ok.status, 200, 'server still answers afterwards');
});

test('saving an edit form with a blank status, priority or progress keeps the old value', async () => {
  const t = await admin.post('/tasks', { title: 'Blank fields', priority: 'high', status: 'in_progress', assignee_ids: [] });
  assert.equal(t.status, 200);
  const r = await admin.patch(`/tasks/${t.data.id}`, { title: 'Blank fields', status: null, priority: '', progress: null, deadline: null });
  assert.equal(r.status, 200);
  const after = await admin.get(`/tasks/${t.data.id}`);
  assert.equal(after.data.task.status, 'in_progress');
  assert.equal(after.data.task.priority, 'high');
  assert.equal(after.data.task.progress, 0);

  const p = await admin.post('/projects', { name: 'Blank project fields', department_id: 1 });
  const pr = await admin.patch(`/projects/${p.data.id}`, { name: 'Blank project fields', progress: null, progress_mode: null, status: '' });
  assert.equal(pr.status, 200);
});

test('duplicate department names and vehicle plates get a clear 400, not a server error', async () => {
  const ds = (await admin.get('/departments')).data;
  const rename = await admin.patch(`/departments/${ds[1].id}`, { name: ds[0].name.toUpperCase() });
  assert.equal(rename.status, 400);
  assert.match(rename.data.error, /exists/);
  const dup = await admin.post('/departments', { name: ds[0].name.toLowerCase() });
  assert.equal(dup.status, 400);

  const keepSlug = await admin.patch(`/departments/${ds[2].id}`, { name: 'Renamed Team' });
  assert.equal(keepSlug.status, 200);
  assert.equal(keepSlug.data.slug, ds[2].slug, 'renaming keeps the internal slug');

  const a = await admin.post('/vehicles', { name: 'Van A', plate: 'TEST-111' });
  const b = await admin.post('/vehicles', { name: 'Van B', plate: 'TEST-222' });
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  const clash = await admin.patch(`/vehicles/${b.data.id}`, { plate: 'TEST-111' });
  assert.equal(clash.status, 400);
});

test('rate limiter lets a client back in once the window moves on, even if it kept retrying', () => {
  const rl = new RateLimiter(3, 1000);
  const t0 = Date.now();
  const realNow = Date.now;
  try {
    Date.now = () => t0;
    assert.equal(rl.hit('ip'), true); assert.equal(rl.hit('ip'), true); assert.equal(rl.hit('ip'), true);
    for (let i = 0; i < 50; i++) assert.equal(rl.hit('ip'), false);
    Date.now = () => t0 + 1001;
    assert.equal(rl.hit('ip'), true, 'refused retries must not extend the block');
  } finally { Date.now = realNow; }
});
