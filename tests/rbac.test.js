import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, as } from './helpers.js';

let app, admin, manager, sara, omar, hina, ali, zain;
before(async () => {
  app = await startApp();
  [admin, manager, sara, omar, hina, ali, zain] = await Promise.all(['admin', 'manager', 'sara', 'omar', 'hina', 'ali', 'zain'].map(n => as(app.base, `${n}@northwind.test`)));
});
after(async () => { await app.stop(); });

test('employees cannot reach management endpoints', async () => {
  for (const p of ['/dashboard', '/users', '/settings', '/audit', '/analytics/departments', '/work-reports/overview', '/analytics/reports/employee_performance']) {
    assert.equal((await omar.get(p)).status, 403, p);
  }
});

test('managers cannot reach super-admin endpoints', async () => {
  for (const p of ['/users', '/settings', '/audit']) assert.equal((await manager.get(p)).status, 403, p);
  assert.equal((await manager.patch('/settings', { company_name: 'Hacked' })).status, 403);
});

test('salary is visible only to the super admin by default', async () => {
  const id = omar.me.employee.id;
  assert.ok('salary' in (await admin.get(`/employees/${id}`)).data.employee);
  assert.ok(!('salary' in (await manager.get(`/employees/${id}`)).data.employee));
  assert.ok(!('salary' in (await omar.get(`/employees/${id}`)).data.employee), 'not even their own via this endpoint');
  const list = await sara.get('/employees?pageSize=100');
  assert.ok(list.data.rows.every(e => !('salary' in e)));
});

test('employees see only a public card for colleagues', async () => {
  const r = await omar.get(`/employees/${zain.me.employee.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.employee._limited, true);
  assert.equal(r.data.tasks, undefined);
  assert.equal(r.data.employee.notes, undefined);
});

test('employees cannot see other people’s reports, tasks, attendance or creatives', async () => {
  const hinaReport = app.db.get('SELECT id FROM work_reports WHERE employee_id = ? LIMIT 1', hina.me.employee.id);
  assert.equal((await omar.get(`/work-reports/${hinaReport.id}`)).status, 404);
  const reports = await omar.get('/work-reports?pageSize=200');
  assert.ok(reports.data.rows.every(r => r.employee_id === omar.me.employee.id));
  const tasks = await omar.get('/tasks?pageSize=200');
  assert.ok(tasks.data.rows.every(t => t.assignees.some(a => a.id === omar.me.employee.id)));
  const hinaVideo = app.db.get("SELECT id FROM creatives WHERE assignee_id = ? AND kind = 'video' LIMIT 1", hina.me.employee.id);
  assert.equal((await omar.get(`/creatives/${hinaVideo.id}`)).status, 404);
  const att = await omar.get('/attendance/daily');
  assert.deepEqual(att.data.rows.map(r => r.employee_id), [omar.me.employee.id]);
  const notifs = await omar.get('/notifications');
  assert.ok(notifs.data.rows.length >= 0);
  const leave = await omar.get('/leave');
  assert.ok(leave.data.rows.every(l => l.employee_id === omar.me.employee.id));
});

test('employees cannot create or assign tasks', async () => {
  assert.equal((await omar.post('/tasks', { title: 'Sneaky', assignee_ids: [hina.me.employee.id] })).status, 403);
});

test('department managers can only assign within their department', async () => {
  const ok = await sara.post('/tasks', { title: 'Cut-down', assignee_ids: [omar.me.employee.id], department_id: omar.me.employee.department_id });
  assert.equal(ok.status, 200);
  const bad = await sara.post('/tasks', { title: 'Design ask', assignee_ids: [zain.me.employee.id] });
  assert.equal(bad.status, 403);
});

test('department manager sees only their department in the dashboard', async () => {
  const d = await sara.get('/dashboard');
  assert.equal(d.status, 200);
  assert.equal(d.data.departments.length, 1);
  assert.equal(d.data.kpis.totalEmployees, 3);
});

test('assignees cannot mark their own task completed; managers can', async () => {
  const t = await sara.post('/tasks', { title: 'Review flow', assignee_ids: [omar.me.employee.id] });
  assert.equal((await omar.patch(`/tasks/${t.data.id}`, { status: 'completed' })).status, 403);
  assert.equal((await omar.patch(`/tasks/${t.data.id}`, { title: 'renamed' })).status, 403);
  assert.equal((await omar.patch(`/tasks/${t.data.id}`, { status: 'under_review' })).status, 200);
  assert.equal((await sara.patch(`/tasks/${t.data.id}`, { status: 'completed' })).status, 200);
});

test('nobody can approve their own submission', async () => {
  const v = await admin.post('/creatives', { kind: 'video', title: 'Self approval test', assignee_id: sara.me.employee.id });
  await sara.post(`/creatives/${v.data.id}/submit`, { preview_url: 'https://drive.google.com/file/d/abc/view' });
  const r = await sara.post(`/creatives/${v.data.id}/review`, { decision: 'approved' });
  assert.equal(r.status, 403);
});

test('drivers record trips only for themselves', async () => {
  const r = await ali.post('/trips', { date: '2026-01-05', pickup: 'A', destination: 'B', driver_id: omar.me.employee.id });
  assert.equal(r.status, 200);
  assert.equal(r.data.driver_id, ali.me.employee.id, 'driver_id forced to self');
  const others = await omar.get(`/trips/${r.data.id}`);
  assert.equal(others.status, 404);
});

test('file downloads check access to the parent record', async () => {
  const task = app.db.get('SELECT t.id FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = ? LIMIT 1', zain.me.employee.id);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001', 'hex');
  const up = await zain.req('POST', `/files?entity=task&entity_id=${task.id}&name=proof.png`, png, { headers: { 'Content-Type': 'image/png' } });
  assert.equal(up.status, 200);
  assert.equal((await zain.req('GET', `/files/${up.data.id}`, undefined, { raw: true })).status, 200);
  assert.equal((await omar.get(`/files/${up.data.id}`)).status, 404);
  const fake = await zain.req('POST', `/files?entity=task&entity_id=${task.id}&name=evil.png`, Buffer.from('MZ not a png'), { headers: { 'Content-Type': 'image/png' } });
  assert.equal(fake.status, 400, 'content sniffing rejects mismatched files');
  const exe = await zain.req('POST', `/files?entity=task&entity_id=${task.id}&name=a.exe`, Buffer.from('MZ'), { headers: { 'Content-Type': 'application/x-msdownload' } });
  assert.equal(exe.status, 400);
});

test('global search only returns records the user may see', async () => {
  const r = await omar.get('/search?q=Lumen');
  const tasks = r.data.results.filter(x => x.type === 'task');
  for (const t of tasks) assert.equal((await omar.get(`/tasks/${t.id}`)).status, 200);
  const clients = r.data.results.filter(x => x.type === 'client');
  const visible = (await omar.get('/clients')).data.rows.map(c => c.id);
  assert.ok(clients.every(c => visible.includes(c.id)));
});

test('input validation rejects bad data with field errors', async () => {
  const r = await admin.post('/tasks', { title: '', deadline: 'tomorrow', priority: 'extreme' });
  assert.equal(r.status, 400);
  assert.ok(r.data.details.title);
  const s = await admin.post('/projects', { name: 'x', department_id: 1, drive_url: 'javascript:alert(1)' });
  assert.equal(s.status, 400);
});

test('an employee can belong to more than one department; managers of each see them', async () => {
  const admin = await as(app.base, 'admin@northwind.test');
  const sara = await as(app.base, 'sara@northwind.test'); // Department Manager, Video Editors
  const deps = (await admin.get('/departments')).data;
  const D = Object.fromEntries((deps.rows || deps).map(d => [d.slug, d.id]));
  const zain = (await admin.get('/employees?q=zain')).data.rows[0]; // Graphic Designers
  assert.equal((await sara.get(`/employees/${zain.id}`)).data.employee._limited, true);

  const r = await admin.patch(`/employees/${zain.id}`, { extra_department_ids: [D['video-editors'], D['graphic-designers']] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.extra_department_ids, [D['video-editors']]); // main department is not stored twice
  assert.deepEqual(r.data.extra_department_names, ['Video Editors']);
  assert.ok(!(await sara.get(`/employees/${zain.id}`)).data.employee._limited);
  assert.ok((await admin.get(`/employees?department_id=${D['video-editors']}`)).data.rows.some(e => e.id === zain.id));

  const omar = await as(app.base, 'omar@northwind.test');
  assert.equal((await omar.patch(`/employees/${zain.id}`, { extra_department_ids: [] })).status, 403);

  assert.equal((await admin.patch(`/employees/${zain.id}`, { extra_department_ids: [] })).status, 200);
  assert.equal((await sara.get(`/employees/${zain.id}`)).data.employee._limited, true);
});
