import { all, get, run, insert, update, nextCode, tx, today, addDays } from '../db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { validate, pageParams, sortClause } from '../lib/validate.js';
import { audit, diff, history } from '../lib/audit.js';
import { managesEmployee, managesDepartment, employeeDeptIds } from '../lib/rbac.js';
import { revokeUserSessions } from '../lib/auth.js';
import { removeOwnPhoto } from '../lib/photos.js';
import { employeeMetrics, METRIC_DEFINITIONS, defaultRange } from '../lib/metrics.js';

export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'intern', 'freelance'];

const schema = {
  full_name: { type: 'string', required: true, max: 120, label: 'Full name' },
  photo_url: { type: 'photo', label: 'Photo URL' },
  email: { type: 'email' },
  phone: { type: 'string', max: 40 },
  department_id: { type: 'id', required: true, label: 'Department' },
  extra_department_ids: { type: 'ids', label: 'Additional departments' },
  designation: { type: 'string', max: 100 },
  joining_date: { type: 'date', label: 'Joining date' },
  employment_type: { type: 'enum', values: EMPLOYMENT_TYPES, label: 'Employment type' },
  manager_id: { type: 'id', label: 'Reporting manager' },
  salary: { type: 'number', min: 0, max: 1e10 },
  status: { type: 'enum', values: ['active', 'inactive', 'on_leave'] },
  drive_url: { type: 'url', label: 'Drive folder link' },
  notes: { type: 'text', max: 3000 }
};

const PUBLIC_FIELDS = ['id', 'code', 'full_name', 'photo_url', 'email', 'phone', 'department_id', 'department_name', 'extra_department_ids', 'extra_department_names', 'designation', 'status'];

/** Shape an employee row for a viewer — confidential fields only for managers/self/admin. */
export function shapeEmployee(actor, e) {
  if (!e) return e;
  e = withExtraDepartments(e);
  const isSelf = actor.employeeId === e.id;
  const manages = managesEmployee(actor, e.id);
  if (!isSelf && !manages) {
    const out = {};
    for (const k of PUBLIC_FIELDS) out[k] = e[k];
    out._limited = true;
    return out;
  }
  const out = { ...e };
  if (!actor.canSeeSalary()) delete out.salary;
  if (!manages) delete out.notes; // manager notes are not shown to the employee themself
  out._canEdit = manages && actor.can('employees.manage');
  return out;
}

const BASE = `SELECT e.*, d.name AS department_name, m.full_name AS manager_name,
  (SELECT u.id FROM users u WHERE u.employee_id = e.id) AS user_id,
  (SELECT u.role FROM users u WHERE u.employee_id = e.id) AS user_role
  FROM employees e LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN employees m ON m.id = e.manager_id`;

/** Adds the employee's additional departments (ids + names) to a row. */
function withExtraDepartments(e) {
  const extra = all(`SELECT d.id, d.name FROM employee_departments ed JOIN departments d ON d.id = ed.department_id
                     WHERE ed.employee_id = ? AND d.id IS NOT ? ORDER BY d.name`, e.id, e.department_id ?? null);
  return { ...e, extra_department_ids: extra.map(d => d.id), extra_department_names: extra.map(d => d.name) };
}

/** Replace an employee's additional departments. The main department is never stored twice. */
function setExtraDepartments(actor, employeeId, mainDeptId, ids, previous = []) {
  const want = [...new Set((ids || []).map(Number))].filter(d => d !== mainDeptId);
  for (const d of want) {
    if (!get('SELECT id FROM departments WHERE id = ?', d)) throw bad('Unknown department.');
    if (!previous.includes(d) && !managesDepartment(actor, d)) throw forbidden('You can only add employees to departments you manage.');
  }
  for (const d of previous) if (!want.includes(d) && !managesDepartment(actor, d)) throw forbidden('You can only remove departments you manage.');
  run('DELETE FROM employee_departments WHERE employee_id = ?', employeeId);
  for (const d of want) run('INSERT INTO employee_departments (employee_id, department_id) VALUES (?, ?)', employeeId, d);
}

export default function (r) {
  r.get('/api/employees', (ctx) => {
    const q = ctx.query;
    const { size, offset, page } = pageParams(q);
    const where = ['1=1'], params = [];
    if (q.get('q')) { where.push('(e.full_name LIKE ? OR e.email LIKE ? OR e.code LIKE ? OR e.designation LIKE ?)'); const s = `%${q.get('q')}%`; params.push(s, s, s, s); }
    if (q.get('department_id')) { where.push('(e.department_id = ? OR e.id IN (SELECT employee_id FROM employee_departments WHERE department_id = ?))'); params.push(+q.get('department_id'), +q.get('department_id')); }
    if (q.get('status')) { where.push('e.status = ?'); params.push(q.get('status')); } else if (q.get('include_inactive') !== '1') { where.push("e.status != 'inactive'"); }
    if (q.get('employment_type')) { where.push('e.employment_type = ?'); params.push(q.get('employment_type')); }
    const w = where.join(' AND ');
    const total = get(`SELECT COUNT(*) AS n FROM employees e WHERE ${w}`, ...params).n;
    const order = sortClause(q, { name: 'e.full_name', code: 'e.code', department: 'd.name', joining_date: 'e.joining_date', status: 'e.status' }, 'e.full_name');
    const rows = all(`${BASE} WHERE ${w} ${order} LIMIT ? OFFSET ?`, ...params, size, offset);
    return { rows: rows.map(e => shapeEmployee(ctx.actor, e)), total, page, pageSize: size };
  });

  r.get('/api/employees/:id', (ctx) => {
    const id = +ctx.params.id;
    const e = get(`${BASE} WHERE e.id = ?`, id);
    if (!e) throw notFound('Employee not found.');
    const shaped = shapeEmployee(ctx.actor, e);
    if (shaped._limited) return { employee: shaped };
    const { from, to } = defaultRange(ctx.query);
    return {
      employee: shaped,
      metrics: employeeMetrics(id, from, to),
      metricDefinitions: METRIC_DEFINITIONS,
      range: { from, to },
      tasks: all(`SELECT t.id, t.code, t.title, t.status, t.priority, t.deadline, p.name AS project_name FROM tasks t
                  JOIN task_assignees ta ON ta.task_id = t.id LEFT JOIN projects p ON p.id = t.project_id
                  WHERE ta.employee_id = ? ORDER BY (t.status = 'completed'), t.deadline NULLS LAST LIMIT 50`, id),
      projects: all(`SELECT p.id, p.code, p.name, p.status, p.progress, p.deadline, c.company_name AS client_name FROM projects p
                     LEFT JOIN clients c ON c.id = p.client_id WHERE p.id IN (SELECT project_id FROM project_members WHERE employee_id = ?) OR p.manager_id = ?
                     ORDER BY p.deadline NULLS LAST`, id, id),
      reports: all(`SELECT w.id, w.date, w.description, w.hours, w.status, p.name AS project_name FROM work_reports w
                    LEFT JOIN projects p ON p.id = w.project_id WHERE w.employee_id = ? ORDER BY w.date DESC, w.id DESC LIMIT 30`, id),
      attendance: all(`SELECT date, status, check_in, check_out, minutes FROM attendance WHERE employee_id = ? AND date >= ? ORDER BY date DESC`, id, addDays(today(), -60)),
      creatives: all(`SELECT id, kind, code, title, production_status, approval_status, deadline, revision FROM creatives WHERE assignee_id = ? ORDER BY updated_at DESC LIMIT 30`, id),
      trips: all(`SELECT id, code, date, pickup, destination, status FROM trips WHERE driver_id = ? ORDER BY date DESC LIMIT 20`, id),
      history: managesEmployee(ctx.actor, id) ? history('employee', id) : []
    };
  });

  r.post('/api/employees', async (ctx) => {
    ctx.actor.require('employees.manage');
    const data = validate(schema, await ctx.body());
    if (!managesDepartment(ctx.actor, data.department_id)) throw forbidden('You can only add employees to departments you manage.');
    if (!ctx.actor.canSeeSalary()) delete data.salary;
    if (data.email && get('SELECT id FROM employees WHERE email = ?', data.email)) throw bad('An employee with this email already exists.');
    const { extra_department_ids: extra, ...fields } = data;
    const id = tx(() => {
      const eid = insert('employees', { ...fields, code: nextCode('EMP'), employment_type: fields.employment_type || 'full_time', status: fields.status || 'active' });
      if (extra?.length) setExtraDepartments(ctx.actor, eid, fields.department_id, extra);
      return eid;
    });
    audit(ctx, 'employee.created', 'employee', id, `Added employee ${data.full_name}`, extra?.length ? { extra_departments: extra } : undefined);
    return shapeEmployee(ctx.actor, get(`${BASE} WHERE e.id = ?`, id));
  });

  r.patch('/api/employees/:id', async (ctx) => {
    ctx.actor.require('employees.manage');
    const id = +ctx.params.id;
    const before = get('SELECT * FROM employees WHERE id = ?', id);
    if (!before) throw notFound('Employee not found.');
    if (!managesEmployee(ctx.actor, id)) throw forbidden('This employee is outside the departments you manage.');
    const data = validate(schema, await ctx.body(), { partial: true });
    if (data.department_id && !managesDepartment(ctx.actor, data.department_id)) throw forbidden('You can only move employees into departments you manage.');
    if (!ctx.actor.canSeeSalary()) delete data.salary;
    if (data.manager_id === id) throw bad('An employee cannot report to themself.');
    if (data.email && get('SELECT id FROM employees WHERE email = ? AND id != ?', data.email, id)) throw bad('Another employee uses this email.');
    const { extra_department_ids: extra, ...fields } = data;
    const prevExtra = employeeDeptIds(id).filter(d => d !== before.department_id);
    tx(() => {
      if (Object.keys(fields).length) update('employees', id, fields);
      const mainDept = fields.department_id ?? before.department_id;
      if (extra !== undefined) setExtraDepartments(ctx.actor, id, mainDept, extra, prevExtra);
      else if (fields.department_id) run('DELETE FROM employee_departments WHERE employee_id = ? AND department_id = ?', id, mainDept);
      if (data.status === 'inactive') {
        const u = get('SELECT id FROM users WHERE employee_id = ?', id);
        if (u) { run("UPDATE users SET status = 'disabled' WHERE id = ?", u.id); revokeUserSessions(u.id); }
      }
    });
    if ('photo_url' in fields && fields.photo_url !== before.photo_url) removeOwnPhoto(before.photo_url);
    const nowExtra = employeeDeptIds(id).filter(d => d !== (fields.department_id ?? before.department_id));
    const changes = diff(before, fields);
    if (JSON.stringify([...prevExtra].sort()) !== JSON.stringify([...nowExtra].sort())) changes.extra_departments = { from: prevExtra, to: nowExtra };
    audit(ctx, data.status === 'inactive' && before.status !== 'inactive' ? 'employee.deactivated' : 'employee.updated', 'employee', id,
      data.status === 'inactive' && before.status !== 'inactive' ? `Deactivated ${before.full_name}` : `Updated ${before.full_name}`, changes);
    return shapeEmployee(ctx.actor, get(`${BASE} WHERE e.id = ?`, id));
  });
}
