import crypto from 'node:crypto';
import { all, get, run, insert, update, tx } from '../db.js';
import { bad, notFound } from '../lib/http.js';
import { validate, pageParams } from '../lib/validate.js';
import { hashPassword, passwordProblem, revokeUserSessions } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { ROLES, ROLE_LABEL } from '../lib/rbac.js';

export const tempPassword = () => crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x') + '7a';

const schema = {
  email: { type: 'email', required: true },
  role: { type: 'enum', values: ROLES, required: true },
  employee_id: { type: 'id', label: 'Employee' },
  status: { type: 'enum', values: ['active', 'disabled'] },
  department_ids: { type: 'ids', label: 'Managed departments' },
  password: { type: 'string', max: 200 },
  full_name: { type: 'string', max: 120, label: 'Name' }
};

function loadUser(id) {
  const u = get(`SELECT u.id, u.email, u.role, u.status, u.employee_id, u.must_change_password, u.last_login_at, u.created_at, u.locked_until,
                 e.full_name, e.code AS employee_code, e.photo_url, d.name AS department_name
                 FROM users u LEFT JOIN employees e ON e.id = u.employee_id LEFT JOIN departments d ON d.id = e.department_id WHERE u.id = ?`, id);
  if (!u) throw notFound('User not found.');
  u.role_label = ROLE_LABEL[u.role];
  u.department_ids = all('SELECT department_id FROM user_departments WHERE user_id = ?', id).map(r => r.department_id);
  u.active_sessions = get("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND expires_at > datetime('now')", id).n;
  return u;
}

function setDepartments(userId, ids) {
  run('DELETE FROM user_departments WHERE user_id = ?', userId);
  for (const d of ids || []) {
    if (!get('SELECT id FROM departments WHERE id = ?', d)) throw bad('Unknown department.');
    run('INSERT INTO user_departments (user_id, department_id) VALUES (?, ?)', userId, d);
  }
}

export default function (r) {
  r.get('/api/users', (ctx) => {
    ctx.actor.require('users.manage');
    const q = ctx.query;
    const where = ['1=1'], params = [];
    if (q.get('q')) { where.push('(u.email LIKE ? OR e.full_name LIKE ?)'); params.push(`%${q.get('q')}%`, `%${q.get('q')}%`); }
    if (q.get('role')) { where.push('u.role = ?'); params.push(q.get('role')); }
    if (q.get('status')) { where.push('u.status = ?'); params.push(q.get('status')); }
    const rows = all(`SELECT u.id FROM users u LEFT JOIN employees e ON e.id = u.employee_id WHERE ${where.join(' AND ')} ORDER BY u.role, e.full_name`, ...params);
    return { rows: rows.map(x => loadUser(x.id)), total: rows.length };
  });

  r.get('/api/users/:id', (ctx) => { ctx.actor.require('users.manage'); return loadUser(+ctx.params.id); });

  r.post('/api/users', async (ctx) => {
    ctx.actor.require('users.manage');
    const data = validate(schema, await ctx.body());
    if (get('SELECT id FROM users WHERE email = ?', data.email)) throw bad('A user with this email already exists.');
    if (data.employee_id) {
      if (!get('SELECT id FROM employees WHERE id = ?', data.employee_id)) throw bad('Employee not found.');
      if (get('SELECT id FROM users WHERE employee_id = ?', data.employee_id)) throw bad('That employee already has a login.');
    } else if (data.role !== 'super_admin') {
      throw bad('Link this login to an employee record (only Super Admins may exist without one).');
    }
    let password = data.password, generated = false;
    if (!password) { password = tempPassword(); generated = true; }
    const problem = passwordProblem(password);
    if (problem) throw bad(problem);
    const id = tx(() => {
      const uid = insert('users', { email: data.email, role: data.role, employee_id: data.employee_id, status: data.status || 'active', password_hash: hashPassword(password), must_change_password: 1 });
      if (['manager', 'dept_manager'].includes(data.role)) setDepartments(uid, data.department_ids);
      return uid;
    });
    audit(ctx, 'user.created', 'user', id, `Created ${ROLE_LABEL[data.role]} login for ${data.email}`);
    return { user: loadUser(id), temporaryPassword: password, generated };
  });

  // Create logins for several employees at once, all with the same starting password
  // (each person must choose their own at first sign-in). Sign-in email = the employee's email.
  r.post('/api/users/bulk', async (ctx) => {
    ctx.actor.require('users.manage');
    const body = await ctx.body();
    const { password } = validate({ password: { type: 'string', required: true, max: 200 } }, body);
    const problem = passwordProblem(password);
    if (problem) throw bad(problem);
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length || items.length > 200) throw bad('Choose at least one employee.');
    const hash = hashPassword(password);
    const created = [], skipped = [];
    tx(() => {
      for (const it of items) {
        const empId = Number(it?.employee_id), role = it?.role;
        const emp = Number.isInteger(empId) ? get('SELECT id, full_name, email, department_id FROM employees WHERE id = ?', empId) : null;
        if (!emp) { skipped.push({ employee_id: it?.employee_id, reason: 'Employee not found.' }); continue; }
        if (!['manager', 'dept_manager', 'employee'].includes(role)) { skipped.push({ name: emp.full_name, reason: 'Role must be Manager, Department Manager or Employee.' }); continue; }
        if (!emp.email) { skipped.push({ name: emp.full_name, reason: 'No email on the employee record.' }); continue; }
        if (get('SELECT id FROM users WHERE employee_id = ?', emp.id)) { skipped.push({ name: emp.full_name, reason: 'Already has a login.' }); continue; }
        if (get('SELECT id FROM users WHERE email = ?', emp.email)) { skipped.push({ name: emp.full_name, reason: 'Email already used by another login.' }); continue; }
        const uid = insert('users', { email: emp.email.toLowerCase(), role, employee_id: emp.id, status: 'active', password_hash: hash, must_change_password: 1 });
        if (role === 'manager') setDepartments(uid, all('SELECT id FROM departments').map(d => d.id));
        if (role === 'dept_manager' && emp.department_id) setDepartments(uid, [emp.department_id]);
        created.push({ id: uid, name: emp.full_name, email: emp.email, role });
      }
    });
    for (const c of created) audit(ctx, 'user.created', 'user', c.id, `Created ${ROLE_LABEL[c.role]} login for ${c.email} (bulk)`);
    return { created, skipped };
  });

  r.patch('/api/users/:id', async (ctx) => {
    ctx.actor.require('users.manage');
    const id = +ctx.params.id;
    const before = loadUser(id);
    const data = validate(schema, await ctx.body(), { partial: true });
    if (id === ctx.actor.id && ((data.role && data.role !== 'super_admin') || data.status === 'disabled')) {
      throw bad('You cannot remove your own Super Admin access or disable your own account.');
    }
    if (before.role === 'super_admin' && ((data.role && data.role !== 'super_admin') || data.status === 'disabled')) {
      const admins = get("SELECT COUNT(*) AS n FROM users WHERE role = 'super_admin' AND status = 'active'").n;
      if (admins <= 1) throw bad('At least one active Super Admin is required.');
    }
    if (data.email && data.email !== before.email && get('SELECT id FROM users WHERE email = ? AND id != ?', data.email, id)) throw bad('Email already in use.');
    if ('employee_id' in data && data.employee_id && get('SELECT id FROM users WHERE employee_id = ? AND id != ?', data.employee_id, id)) throw bad('That employee already has a login.');
    const newName = 'full_name' in data ? String(data.full_name || '').trim() : null;
    if ('full_name' in data && !newName) throw bad('Name cannot be empty.');
    tx(() => {
      const empId = 'employee_id' in data ? data.employee_id : before.employee_id;
      // When the login moves to another employee, a name left over from the old one must not rename the new one.
      const staleName = empId !== before.employee_id && newName === before.full_name;
      if (newName && empId && !staleName) update('employees', empId, { full_name: newName });
      const f = {};
      for (const k of ['email', 'role', 'status', 'employee_id']) if (k in data) f[k] = data[k];
      update('users', id, f);
      const role = data.role || before.role;
      if ('department_ids' in data || data.role) setDepartments(id, ['manager', 'dept_manager'].includes(role) ? (data.department_ids ?? before.department_ids) : []);
      if (data.status === 'disabled' || (data.role && data.role !== before.role)) revokeUserSessions(id);
    });
    const after = loadUser(id);
    audit(ctx, 'user.updated', 'user', id, `Updated login ${after.email}`, {
      name: before.full_name !== after.full_name ? { from: before.full_name, to: after.full_name } : undefined,
      role: before.role !== after.role ? { from: before.role, to: after.role } : undefined,
      status: before.status !== after.status ? { from: before.status, to: after.status } : undefined,
      departments: JSON.stringify(before.department_ids) !== JSON.stringify(after.department_ids) ? { from: before.department_ids, to: after.department_ids } : undefined
    });
    return after;
  });

  r.post('/api/users/:id/reset-password', (ctx) => {
    ctx.actor.require('users.manage');
    const id = +ctx.params.id;
    const u = loadUser(id);
    const password = tempPassword();
    update('users', id, { password_hash: hashPassword(password), must_change_password: 1, failed_attempts: 0, locked_until: null });
    revokeUserSessions(id);
    audit(ctx, 'user.password_reset', 'user', id, `Reset password for ${u.email}`);
    return { temporaryPassword: password };
  });

  r.post('/api/users/:id/revoke-sessions', (ctx) => {
    ctx.actor.require('users.manage');
    const id = +ctx.params.id;
    loadUser(id);
    revokeUserSessions(id);
    audit(ctx, 'user.sessions_revoked', 'user', id, 'Signed user out of all devices');
    return { ok: true };
  });

  r.get('/api/audit', (ctx) => {
    ctx.actor.require('audit.view');
    const q = ctx.query;
    const { size, offset, page } = pageParams(q);
    const where = ['1=1'], params = [];
    if (q.get('entity')) { where.push('a.entity = ?'); params.push(q.get('entity')); }
    if (q.get('action')) { where.push('a.action LIKE ?'); params.push(q.get('action') + '%'); }
    if (q.get('q')) { where.push('(a.summary LIKE ? OR u.email LIKE ?)'); params.push(`%${q.get('q')}%`, `%${q.get('q')}%`); }
    const w = where.join(' AND ');
    const total = get(`SELECT COUNT(*) AS n FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id WHERE ${w}`, ...params).n;
    const rows = all(`SELECT a.*, u.email AS user_email, e.full_name AS user_name FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
                      LEFT JOIN employees e ON e.id = u.employee_id WHERE ${w} ORDER BY a.id DESC LIMIT ? OFFSET ?`, ...params, size, offset);
    return { rows, total, page, pageSize: size };
  });
}
