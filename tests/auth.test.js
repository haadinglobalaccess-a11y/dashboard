import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startApp, Client, as } from './helpers.js';

let app;
before(async () => { app = await startApp(); });
after(async () => { await app.stop(); });

test('rejects wrong password and unknown email with the same message', async () => {
  const c = new Client(app.base);
  const a = await c.post('/auth/login', { email: 'admin@northwind.test', password: 'wrong-password-1' });
  const b = await c.post('/auth/login', { email: 'nobody@northwind.test', password: 'wrong-password-1' });
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.equal(a.data.error, b.data.error);
});

test('login sets an HttpOnly session cookie; /me works; logout ends the session', async () => {
  const c = new Client(app.base);
  const res = await c.req('POST', '/auth/login', { email: 'admin@northwind.test', password: 'Demo@12345' }, { raw: true });
  assert.equal(res.status, 200);
  const cookie = res.headers.getSetCookie().find(x => x.startsWith('opsdesk_sid='));
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  c.cookie = cookie.split(';')[0];
  const me = await c.get('/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.role, 'super_admin');
  assert.ok(me.data.csrf);
  c.csrf = me.data.csrf;
  assert.equal((await c.post('/auth/logout')).status, 200);
  assert.equal((await c.get('/auth/me')).status, 401);
});

test('unauthenticated API access is refused', async () => {
  const c = new Client(app.base);
  for (const p of ['/dashboard', '/employees', '/tasks', '/users', '/settings']) assert.equal((await c.get(p)).status, 401, p);
});

test('state-changing requests require the CSRF token', async () => {
  const c = await as(app.base, 'admin@northwind.test');
  const token = c.csrf;
  c.csrf = null;
  const r = await c.post('/tasks', { title: 'x' });
  assert.equal(r.status, 403);
  c.csrf = 'nope'.padEnd(token.length, 'x');
  assert.equal((await c.post('/tasks', { title: 'x' })).status, 403);
});

test('passwords are stored hashed (scrypt), never in plain text', async () => {
  const row = app.db.get('SELECT password_hash FROM users WHERE email = ?', 'admin@northwind.test');
  assert.match(row.password_hash, /^scrypt\$/);
  assert.ok(!row.password_hash.includes('Demo@12345'));
});

test('account locks after repeated failures', async () => {
  const c = new Client(app.base);
  for (let i = 0; i < 8; i++) await c.post('/auth/login', { email: 'usman@northwind.test', password: 'bad-password-9' });
  const r = await c.post('/auth/login', { email: 'usman@northwind.test', password: 'Demo@12345' });
  assert.equal(r.status, 423);
  app.db.run('UPDATE users SET locked_until = NULL, failed_attempts = 0 WHERE email = ?', 'usman@northwind.test');
});

test('forgot-password answers the same for known and unknown emails', async () => {
  const c = new Client(app.base);
  const a = await c.post('/auth/forgot', { email: 'omar@northwind.test' });
  const b = await c.post('/auth/forgot', { email: 'ghost@northwind.test' });
  assert.equal(a.status, 200);
  assert.deepEqual(a.data, b.data);
});

test('reset token sets a new password once and revokes sessions', async () => {
  const { createResetToken } = await import('../server/lib/auth.js');
  const user = app.db.get('SELECT id FROM users WHERE email = ?', 'hina@northwind.test');
  const old = await as(app.base, 'hina@northwind.test');
  const token = createResetToken(user.id);
  const c = new Client(app.base);
  assert.equal((await c.post('/auth/reset', { token, password: 'short' })).status, 400);
  const ok = await c.post('/auth/reset', { token, password: 'NewPassw0rd123' });
  assert.equal(ok.status, 200);
  assert.equal((await c.post('/auth/reset', { token, password: 'Another123456' })).status, 400, 'token is single-use');
  assert.equal((await old.get('/auth/me')).status, 401, 'old session revoked');
  assert.equal((await new Client(app.base).login('hina@northwind.test', 'NewPassw0rd123')).status, 200);
});

test('admin-created users must change their temporary password before using the app', async () => {
  const admin = await as(app.base, 'admin@northwind.test');
  const emp = await admin.post('/employees', { full_name: 'Test Person', department_id: 5, email: 'test.person@northwind.test' });
  assert.equal(emp.status, 200);
  const u = await admin.post('/users', { email: 'test.person@northwind.test', role: 'employee', employee_id: emp.data.id });
  assert.equal(u.status, 200);
  assert.ok(u.data.temporaryPassword);
  const c = new Client(app.base);
  const login = await c.login('test.person@northwind.test', u.data.temporaryPassword);
  assert.equal(login.data.mustChangePassword, true);
  assert.equal((await c.get('/tasks')).status, 428);
  assert.equal((await c.post('/auth/change-password', { current: u.data.temporaryPassword, password: 'MyOwnPassw0rd' })).status, 200);
  assert.equal((await c.get('/tasks')).status, 200);
});

test('cannot remove the last active super admin', async () => {
  const admin = await as(app.base, 'admin@northwind.test');
  const r = await admin.patch(`/users/${admin.me.user.id}`, { role: 'employee' });
  assert.equal(r.status, 400);
});

test('security headers are present', async () => {
  const res = await fetch(app.base + '/');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('a user can change their own sign-in email with their current password', async () => {
  const c = await as(app.base, 'usman@northwind.test');
  assert.equal((await c.post('/auth/change-email', { email: 'usman.new@northwind.test', current: 'wrong-password-1' })).status, 400);
  assert.equal((await c.post('/auth/change-email', { email: 'zain@northwind.test', current: 'Demo@12345' })).status, 400);
  const ok = await c.post('/auth/change-email', { email: 'usman.new@northwind.test', current: 'Demo@12345' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.email, 'usman.new@northwind.test');
  assert.equal(ok.data.employee.email, 'usman.new@northwind.test');
  assert.equal((await new Client(app.base).login('usman@northwind.test')).status, 401);
  assert.equal((await new Client(app.base).login('usman.new@northwind.test')).status, 200);
});

test('admin can create logins for several employees with one starting password', async () => {
  const admin = await as(app.base, 'admin@northwind.test');
  const dept = (await admin.get('/departments')).data;
  const deptId = (dept.rows || dept)[0].id;
  const a = await admin.post('/employees', { full_name: 'Bulk One', email: 'bulk1@northwind.test', department_id: deptId });
  const b = await admin.post('/employees', { full_name: 'Bulk Two', email: 'bulk2@northwind.test', department_id: deptId });
  assert.equal((await admin.post('/users/bulk', { password: 'short', items: [{ employee_id: a.data.id, role: 'employee' }] })).status, 400);
  const r = await admin.post('/users/bulk', { password: 'Starter2026x', items: [
    { employee_id: a.data.id, role: 'employee' }, { employee_id: b.data.id, role: 'manager' },
    { employee_id: a.data.id, role: 'employee' }, { employee_id: b.data.id, role: 'super_admin' }] });
  assert.equal(r.status, 200);
  assert.equal(r.data.created.length, 2);
  assert.equal(r.data.skipped.length, 2);
  const c = new Client(app.base);
  assert.equal((await c.login('bulk2@northwind.test', 'Starter2026x')).status, 200);
  assert.equal(c.me.user.mustChangePassword, true);
  assert.equal(c.me.user.role, 'manager');
  const emp = await as(app.base, 'omar@northwind.test');
  assert.equal((await emp.post('/users/bulk', { password: 'Starter2026x', items: [] })).status, 403);
});

test('a user can set their own display name, and an admin can set anyone\'s', async () => {
  const emp = await as(app.base, 'mehwish@northwind.test');
  assert.equal((await emp.patch('/auth/profile', { full_name: '   ' })).status, 400);
  const r = await emp.patch('/auth/profile', { full_name: 'Mehwish I.' });
  assert.equal(r.status, 200);
  assert.equal(r.data.employee.full_name, 'Mehwish I.');
  const admin = await as(app.base, 'admin@northwind.test');
  const u = (await admin.get('/users?q=mehwish')).data.rows[0];
  const p = await admin.patch(`/users/${u.id}`, { full_name: 'Mehwish Iqbal' });
  assert.equal(p.status, 200);
  assert.equal(p.data.full_name, 'Mehwish Iqbal');
  assert.equal((await emp.get('/auth/me')).data.employee.full_name, 'Mehwish Iqbal');
});

test('moving a login to another employee does not rename that employee', async () => {
  const admin = await as(app.base, 'admin@northwind.test');
  const a = (await admin.post('/employees', { full_name: 'Link One', email: 'link1@northwind.test', department_id: 5 })).data;
  const b = (await admin.post('/employees', { full_name: 'Link Two', email: 'link2@northwind.test', department_id: 5 })).data;
  const u = (await admin.post('/users', { email: 'link1@northwind.test', role: 'employee', employee_id: a.id })).data.user;
  const moved = await admin.patch(`/users/${u.id}`, { employee_id: b.id, full_name: 'Link One' });
  assert.equal(moved.status, 200);
  assert.equal(moved.data.employee_id, b.id);
  assert.equal(moved.data.full_name, 'Link Two');
  // A name typed on purpose while moving the login is still saved.
  const back = await admin.patch(`/users/${u.id}`, { employee_id: a.id, full_name: 'Link Uno' });
  assert.equal(back.data.full_name, 'Link Uno');
});

test('profile photos: upload from device, others can see it, only self or manager can change it', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082', 'hex');
  const ali = await as(app.base, 'ali@northwind.test');
  const myId = ali.me.employee.id;
  const up = await ali.req('POST', `/employees/${myId}/photo`, png, { headers: { 'Content-Type': 'image/png' } });
  assert.equal(up.status, 200);
  assert.match(up.data.photo_url, /^\/api\/photos\/[a-f0-9]{32}\.png$/);
  assert.equal((await ali.get('/auth/me')).data.employee.photo_url, up.data.photo_url);

  const other = await as(app.base, 'zain@northwind.test'); // a colleague, not Ali's manager
  const img = await other.req('GET', up.data.photo_url.replace('/api', ''), undefined, { raw: true });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), png);
  assert.equal(fs.existsSync(path.join(app.dir, 'uploads', 'photos')), false); // kept in the database, not on disk
  assert.equal((await new Client(app.base).req('GET', up.data.photo_url.replace('/api', ''), undefined, { raw: true })).status, 401);

  assert.equal((await other.req('POST', `/employees/${myId}/photo`, png, { headers: { 'Content-Type': 'image/png' } })).status, 403);
  assert.equal((await ali.req('POST', `/employees/${myId}/photo`, Buffer.from('not an image'), { headers: { 'Content-Type': 'image/png' } })).status, 400);
  assert.equal((await ali.req('POST', `/employees/${myId}/photo`, png, { headers: { 'Content-Type': 'application/pdf' } })).status, 400);

  // The uploaded path is accepted when the profile form is saved again; a plain link still works too.
  assert.equal((await ali.patch('/auth/profile', { photo_url: up.data.photo_url })).status, 200);
  assert.equal((await ali.patch('/auth/profile', { photo_url: 'https://example.com/me.jpg' })).status, 200);
  assert.equal((await ali.req('GET', up.data.photo_url.replace('/api', ''), undefined, { raw: true })).status, 404); // replaced upload is deleted
  assert.equal((await ali.patch('/auth/profile', { photo_url: null })).data.employee.photo_url, null);
  assert.equal((await ali.patch('/auth/profile', { photo_url: '/api/photos/../../etc/passwd' })).status, 400);
});
