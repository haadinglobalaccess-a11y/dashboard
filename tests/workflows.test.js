import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, as } from './helpers.js';

let app, admin, manager, sara, omar, hina, ali, zain;
before(async () => {
  app = await startApp();
  [admin, manager, sara, omar, hina, ali, zain] = await Promise.all(['admin', 'manager', 'sara', 'omar', 'hina', 'ali', 'zain'].map(n => as(app.base, `${n}@northwind.test`)));
});
after(async () => { await app.stop(); });

const unread = async (c) => (await c.get('/notifications?unread=1&pageSize=200')).data.rows;

test('employee creation, update, deactivation (disables login)', async () => {
  const e = await admin.post('/employees', { full_name: 'New Hire', department_id: 6, designation: 'Intern', email: 'new.hire@northwind.test', salary: 50000 });
  assert.equal(e.status, 200);
  assert.match(e.data.code, /^EMP-\d{4}$/);
  const u = await admin.post('/users', { email: 'new.hire@northwind.test', role: 'employee', employee_id: e.data.id, password: 'StrongPass123' });
  assert.equal(u.status, 200);
  const upd = await manager.patch(`/employees/${e.data.id}`, { designation: 'Marketing Assistant' });
  assert.equal(upd.data.designation, 'Marketing Assistant');
  await admin.patch(`/employees/${e.data.id}`, { status: 'inactive' });
  const login = await (await import('./helpers.js')).Client.prototype.login.call(new (await import('./helpers.js')).Client(app.base), 'new.hire@northwind.test', 'StrongPass123');
  assert.equal(login.status, 403);
  const hist = await admin.get(`/employees/${e.data.id}`);
  assert.ok(hist.data.history.some(h => h.action === 'employee.deactivated'));
});

test('task assignment → review → completion, with notifications and project progress', async () => {
  const proj = await manager.post('/projects', { name: 'Workflow project', department_id: 2, member_ids: [omar.me.employee.id] });
  assert.equal(proj.status, 200);
  assert.equal(proj.data.progress, 0);
  const t = await sara.post('/tasks', { title: 'Edit promo', assignee_ids: [omar.me.employee.id, hina.me.employee.id], project_id: proj.data.id, priority: 'high', deadline: '2030-01-01' });
  assert.equal(t.status, 200);
  assert.equal(t.data.department_id, 2, 'inherits department from project');
  assert.ok((await unread(omar)).some(n => n.type === 'task.assigned' && n.link === `/tasks/${t.data.id}`));
  assert.ok((await unread(hina)).some(n => n.type === 'task.assigned' && n.link === `/tasks/${t.data.id}`));

  await omar.patch(`/tasks/${t.data.id}`, { status: 'in_progress', progress: 50 });
  await omar.post(`/tasks/${t.data.id}/comments`, { body: 'First cut is in Drive.' });
  assert.ok((await unread(sara)).some(n => n.type === 'task.comment'));
  await omar.patch(`/tasks/${t.data.id}`, { status: 'under_review' });
  assert.ok((await unread(sara)).some(n => n.type === 'approval.requested' && n.link === `/tasks/${t.data.id}`));

  const done = await sara.patch(`/tasks/${t.data.id}`, { status: 'completed' });
  assert.equal(done.data.status, 'completed');
  assert.equal(done.data.progress, 100);
  assert.ok(done.data.completed_at);
  const p = await manager.get(`/projects/${proj.data.id}`);
  assert.equal(p.data.project.progress, 100);
  const detail = await omar.get(`/tasks/${t.data.id}`);
  assert.ok(detail.data.history.length >= 4);
  assert.equal(detail.data.comments.length, 1);
});

test('overdue tasks are identified automatically', async () => {
  const t = await manager.post('/tasks', { title: 'Late thing', assignee_ids: [zain.me.employee.id], deadline: '2020-01-01' });
  const r = await manager.get('/tasks?status=overdue&pageSize=200');
  assert.ok(r.data.rows.some(x => x.id === t.data.id && x.is_overdue));
  const { runDeadlineChecks } = await import('../server/jobs.js');
  const first = runDeadlineChecks();
  const second = runDeadlineChecks();
  assert.ok(first > 0);
  assert.equal(second, 0, 'notifications are not duplicated');
  assert.ok((await unread(zain)).some(n => n.type === 'task.overdue' && n.link === `/tasks/${t.data.id}`));
});

test('daily report: submit → corrections requested → resubmit → approved', async () => {
  const today = (await omar.get('/attendance/me')).data.date;
  const r = await omar.post('/work-reports', { date: today, description: 'Edited teaser', start_time: '10:00', end_time: '13:30', proof_url: 'https://drive.google.com/x' });
  assert.equal(r.status, 200);
  assert.equal(r.data.hours, 3.5);
  assert.equal(r.data.status, 'pending');
  assert.ok((await unread(sara)).some(n => n.type === 'work.submitted'));
  assert.equal((await omar.post('/work-reports', { date: '2099-01-01', description: 'future' })).status, 400);
  assert.equal((await sara.post(`/work-reports/${r.data.id}/review`, { decision: 'revision_required' })).status, 400, 'feedback required');
  const rev = await sara.post(`/work-reports/${r.data.id}/review`, { decision: 'revision_required', feedback: 'Add the export link' });
  assert.equal(rev.data.status, 'revision_required');
  assert.ok((await unread(omar)).some(n => n.type === 'revision.requested'));
  const re = await omar.patch(`/work-reports/${r.data.id}`, { proof_url: 'https://drive.google.com/export' });
  assert.equal(re.data.status, 'pending');
  const ok = await sara.post(`/work-reports/${r.data.id}/review`, { decision: 'approved' });
  assert.equal(ok.data.status, 'approved');
  assert.equal((await omar.patch(`/work-reports/${r.data.id}`, { description: 'edit after approval' })).status, 400, 'approved reports are locked');
  const ov = await sara.get(`/work-reports/overview?date=${today}`);
  assert.ok(ov.data.people.find(p => p.id === omar.me.employee.id).reports >= 1);
});

test('video workflow: production and approval tracked separately through to delivery', async () => {
  const v = await sara.post('/creatives', { kind: 'video', title: 'Workflow film', assignee_id: omar.me.employee.id, deadline: '2030-02-01', raw_url: 'https://drive.google.com/raw' });
  assert.equal(v.status, 200);
  assert.match(v.data.code, /^VID-/);
  assert.equal(v.data.production_status, 'not_started');
  assert.equal(v.data.approval_status, 'not_submitted');
  assert.ok((await unread(omar)).some(n => n.link === `/videos/${v.data.id}`));

  assert.equal((await omar.patch(`/creatives/${v.data.id}`, { production_status: 'editing' })).data.production_status, 'editing');
  assert.equal((await omar.patch(`/creatives/${v.data.id}`, { production_status: 'approved' })).status, 403, 'editor cannot self-approve via status');
  const s1 = await omar.post(`/creatives/${v.data.id}/submit`, { preview_url: 'https://drive.google.com/file/d/v1/view', note: 'first cut' });
  assert.equal(s1.data.production_status, 'submitted_for_approval');
  assert.equal(s1.data.approval_status, 'pending');
  assert.equal(s1.data.revision, 1);
  assert.equal((await omar.post(`/creatives/${v.data.id}/submit`, { preview_url: 'https://drive.google.com/file/d/again/view' })).status, 400, 'cannot double-submit');
  assert.ok((await unread(sara)).some(n => n.type === 'approval.requested' && n.link === `/videos/${v.data.id}`));

  const ch = await sara.post(`/creatives/${v.data.id}/review`, { decision: 'changes_requested', feedback: 'Shorter intro' });
  assert.equal(ch.data.production_status, 'revision_required');
  assert.equal(ch.data.approval_status, 'changes_requested');
  assert.equal((await manager.post(`/creatives/${v.data.id}/deliver`, {})).status, 400, 'cannot deliver unapproved work');

  const s2 = await omar.post(`/creatives/${v.data.id}/submit`, { preview_url: 'https://drive.google.com/file/d/v2/view' });
  assert.equal(s2.data.revision, 2);
  const ap = await sara.post(`/creatives/${v.data.id}/review`, { decision: 'approved', feedback: 'Great' });
  assert.equal(ap.data.approval_status, 'approved');
  assert.equal(ap.data.production_status, 'approved');
  assert.equal(ap.data.final_url, 'https://drive.google.com/file/d/v2/view');
  const del = await sara.post(`/creatives/${v.data.id}/deliver`, { final_url: 'https://drive.google.com/final' });
  assert.equal(del.data.production_status, 'delivered');
  assert.equal(del.data.approval_status, 'approved', 'approval status unchanged by delivery');
  const d = await sara.get(`/creatives/${v.data.id}`);
  assert.equal(d.data.submissions.length, 2);
  assert.deepEqual(d.data.submissions.map(s => s.decision), ['approved', 'changes_requested']);
});

test('graphic design workflow', async () => {
  const d = await manager.post('/creatives', { kind: 'design', title: 'Poster', category: 'Poster / print', assignee_id: zain.me.employee.id });
  assert.match(d.data.code, /^DSG-/);
  await zain.post(`/creatives/${d.data.id}/submit`, { preview_url: 'https://example.com/poster.png' });
  const ap = await manager.post(`/creatives/${d.data.id}/review`, { decision: 'approved' });
  assert.equal(ap.data.production_status, 'approved');
  const list = await manager.get('/creatives?kind=design&approval_status=approved&pageSize=100');
  assert.ok(list.data.rows.some(x => x.id === d.data.id));
  assert.ok(!(await manager.get('/creatives?kind=video&pageSize=200')).data.rows.some(x => x.id === d.data.id));
});

test('driver trips: assign, start, complete, monthly summary', async () => {
  const v = (await manager.get('/vehicles')).data[0];
  const t = await manager.post('/trips', { date: (await ali.get('/attendance/me')).data.date, driver_id: ali.me.employee.id, vehicle_id: v.id, pickup: 'Office', destination: 'Studio', purpose: 'Crew' });
  assert.equal(t.data.status, 'scheduled');
  assert.ok((await unread(ali)).some(n => n.link === `/transport/trips/${t.data.id}`));
  const st = await ali.post(`/trips/${t.data.id}/start`);
  assert.equal(st.data.status, 'in_progress');
  const done = await ali.post(`/trips/${t.data.id}/complete`, { distance_km: 12.5, fuel_expense: 900 });
  assert.equal(done.data.status, 'completed');
  assert.equal(done.data.distance_km, 12.5);
  assert.ok(done.data.arrival_time);
  assert.equal((await ali.post(`/trips/${t.data.id}/complete`, {})).status, 400);
  const sum = await manager.get(`/trips/summary?month=${t.data.date.slice(0, 7)}`);
  assert.ok(sum.data.drivers.find(d => d.id === ali.me.employee.id).km >= 12.5);
});

test('attendance: check-in once, check-out once, audited manual correction', async () => {
  const today = (await hina.get('/attendance/me')).data.date;
  app.db.run('DELETE FROM attendance WHERE employee_id = ? AND date = ?', hina.me.employee.id, today);
  const ci = await hina.post('/attendance/check-in', {});
  assert.equal(ci.status, 200);
  assert.ok(['present', 'late'].includes(ci.data.status));
  assert.equal((await hina.post('/attendance/check-in', {})).status, 400, 'duplicate check-in prevented');
  const co = await hina.post('/attendance/check-out', {});
  assert.equal(co.status, 200);
  assert.equal((await hina.post('/attendance/check-out', {})).status, 400);
  assert.equal((await sara.put('/attendance/manual', { employee_id: hina.me.employee.id, date: today, status: 'present' })).status, 400, 'reason required');
  const fix = await sara.put('/attendance/manual', { employee_id: hina.me.employee.id, date: today, status: 'present', check_in: '09:25', check_out: '18:00', note: 'Badge issue' });
  assert.equal(fix.data.source, 'manual');
  assert.equal(fix.data.minutes, 515);
  const hist = await sara.get(`/attendance/${fix.data.id}/history`);
  assert.ok(hist.data.some(h => h.action === 'attendance.corrected'));
  assert.equal((await hina.put('/attendance/manual', { employee_id: hina.me.employee.id, date: today, status: 'present', note: 'x' })).status, 403);
  assert.equal((await sara.put('/attendance/manual', { employee_id: zain.me.employee.id, date: today, status: 'present', note: 'x' })).status, 403, 'outside department');
  const monthly = await sara.get(`/attendance/monthly?month=${today.slice(0, 7)}`);
  assert.equal(monthly.status, 200);
  assert.ok(monthly.data.employees.length >= 1);
});

test('leave: request, overlap blocked, approve, reflected in attendance', async () => {
  const r = await zain.post('/leave', { type: 'annual', start_date: '2031-03-03', end_date: '2031-03-04', reason: 'Trip' });
  assert.equal(r.status, 200);
  assert.equal(r.data.days, 2);
  assert.equal((await zain.post('/leave', { type: 'sick', start_date: '2031-03-04', end_date: '2031-03-04' })).status, 400);
  assert.equal((await zain.post(`/leave/${r.data.id}/review`, { decision: 'approved' })).status, 403);
  const ap = await manager.post(`/leave/${r.data.id}/review`, { decision: 'approved', note: 'Enjoy' });
  assert.equal(ap.data.status, 'approved');
  const { effectiveStatus } = await import('../server/modules/attendance.js');
  assert.equal(effectiveStatus(zain.me.employee.id, '2031-03-03', null), 'on_leave');
});

test('client & project management', async () => {
  const c = await manager.post('/clients', { company_name: 'Test Client Co', contact_person: 'Zara', email: 'zara@test.example', status: 'active' });
  assert.equal(c.status, 200);
  assert.equal((await sara.post('/clients', { company_name: 'Nope' })).status, 403);
  const p = await manager.post('/projects', { name: 'Launch', client_id: c.data.id, department_id: 3, start_date: '2030-01-01', deadline: '2030-02-01' });
  assert.equal(p.data.client_name, 'Test Client Co');
  assert.equal((await manager.post('/projects', { name: 'Bad dates', department_id: 3, start_date: '2030-02-01', deadline: '2030-01-01' })).status, 400);
  const cd = await manager.get(`/clients/${c.data.id}`);
  assert.equal(cd.data.projects.length, 1);
  const upd = await manager.patch(`/projects/${p.data.id}`, { status: 'on_hold', member_ids: [zain.me.employee.id] });
  assert.equal(upd.data.status, 'on_hold');
  assert.ok((await unread(zain)).some(n => n.link === `/projects/${p.data.id}`));
});

test('dashboard numbers match the database', async () => {
  const d = (await admin.get('/dashboard')).data;
  const t = app.db.get(`SELECT COUNT(*) AS total, SUM(status = 'completed') AS completed, SUM(status = 'in_progress') AS ip FROM tasks`);
  assert.equal(d.kpis.totalTasks, t.total);
  assert.equal(d.kpis.completedTasks, t.completed);
  assert.equal(d.kpis.inProgressTasks, t.ip);
  const today = (await admin.get('/attendance/me')).data.date;
  assert.equal(d.kpis.overdueTasks, app.db.get("SELECT COUNT(*) AS n FROM tasks WHERE status != 'completed' AND deadline < ?", today).n);
  assert.equal(d.kpis.totalClients, app.db.get('SELECT COUNT(*) AS n FROM clients').n);
  assert.equal(d.kpis.activeProjects, app.db.get("SELECT COUNT(*) AS n FROM projects WHERE status IN ('planning','active','on_hold')").n);
  assert.equal(d.kpis.totalEmployees, app.db.get("SELECT COUNT(*) AS n FROM employees WHERE status != 'inactive'").n);
  assert.equal(d.pending.creatives, app.db.get("SELECT COUNT(*) AS n FROM creatives WHERE approval_status = 'pending'").n);
  const statusTotal = d.statusDist.reduce((a, b) => a + b.n, 0);
  assert.equal(statusTotal, t.total);
});

test('every report runs and exports to CSV and a valid XLSX', async () => {
  const list = (await admin.get('/analytics/reports')).data;
  assert.equal(list.length, 13);
  for (const r of list) {
    const j = await admin.get(`/analytics/reports/${r.key}?from=2020-01-01&to=2031-12-31`);
    assert.equal(j.status, 200, r.key);
    assert.ok(Array.isArray(j.data.rows) && j.data.columns.length, r.key);
    const csv = await admin.req('GET', `/analytics/reports/${r.key}?format=csv&from=2020-01-01&to=2031-12-31`, undefined, { raw: true });
    assert.equal(csv.status, 200);
    const text = await csv.text();
    assert.ok(text.includes(j.data.columns[0].label), r.key);
    const x = await admin.req('GET', `/analytics/reports/${r.key}?format=xlsx`, undefined, { raw: true });
    const buf = Buffer.from(await x.arrayBuffer());
    assert.equal(buf.subarray(0, 4).toString('hex'), '504b0304', 'xlsx is a zip');
    assert.ok(buf.includes(Buffer.from('xl/worksheets/sheet1.xml')));
  }
  const emp = (await omar.get('/analytics/reports')).data.map(r => r.key);
  assert.ok(!emp.includes('employee_performance'));
  const mine = await omar.get('/analytics/reports/daily_work?from=2020-01-01&to=2031-12-31');
  assert.ok(mine.data.rows.every(r => r.employee === 'Omar Farooq'));
});

test('settings changes are applied and audited; backups work', async () => {
  const s = await admin.patch('/settings', { company_name: 'Northwind Studio Ltd', work_start: '10:00', weekend_days: '0,6' });
  assert.equal(s.data.company_name, 'Northwind Studio Ltd');
  assert.equal((await admin.patch('/settings', { weekend_days: 'sat' })).status, 400);
  assert.equal((await admin.patch('/settings', { timezone: 'Mars/Base' })).status, 400);
  const audit = await admin.get('/audit?entity=settings');
  assert.ok(audit.data.rows.some(r => r.action === 'settings.updated'));
  const b = await admin.post('/settings/backup');
  assert.ok(b.data.size > 0);
  const dl = await admin.req('GET', `/settings/backup/${b.data.name}`, undefined, { raw: true });
  assert.equal(dl.status, 200);
  assert.equal((await admin.get('/settings/backup/..%2F..%2Fetc%2Fpasswd')).status, 404);
});
