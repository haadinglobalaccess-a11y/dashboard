import { all, get, insert, update, today, isoNow } from '../db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { validate, pageParams, sortClause } from '../lib/validate.js';
import { audit, diff, history } from '../lib/audit.js';
import { empScope, managesEmployee, managersOfEmployee, userIdForEmployee } from '../lib/rbac.js';
import { notify } from '../lib/notify.js';
import { projectScope } from './projects.js';
import { taskScope } from './tasks.js';

const schema = {
  date: { type: 'date', required: true },
  project_id: { type: 'id', label: 'Project' },
  task_id: { type: 'id', label: 'Task' },
  description: { type: 'text', required: true, max: 5000, label: 'Work description' },
  start_time: { type: 'time', label: 'Start time' },
  end_time: { type: 'time', label: 'End time' },
  proof_url: { type: 'url', label: 'Work proof link' },
  challenges: { type: 'text', max: 3000 }
};

export function hoursBetween(start, end) {
  if (!start || !end) return null;
  const [h1, m1] = start.split(':').map(Number), [h2, m2] = end.split(':').map(Number);
  let mins = (h2 * 60 + m2) - (h1 * 60 + m1);
  if (mins < 0) mins += 24 * 60; // crossed midnight
  return Math.round((mins / 60) * 100) / 100;
}

const SELECT = `SELECT w.*, e.full_name AS employee_name, e.photo_url, d.name AS department_name, p.name AS project_name, t.title AS task_title, t.code AS task_code,
  ru.email AS reviewer_email, re.full_name AS reviewer_name
  FROM work_reports w JOIN employees e ON e.id = w.employee_id LEFT JOIN departments d ON d.id = w.department_id
  LEFT JOIN projects p ON p.id = w.project_id LEFT JOIN tasks t ON t.id = w.task_id
  LEFT JOIN users ru ON ru.id = w.reviewer_id LEFT JOIN employees re ON re.id = ru.employee_id`;

function checkLinks(actor, data) {
  if (data.project_id) {
    const sc = projectScope(actor);
    if (!get(`SELECT p.id FROM projects p WHERE p.id = ? AND ${sc.sql}`, data.project_id, ...sc.params)) throw bad('Project not found.');
  }
  if (data.task_id) {
    const sc = taskScope(actor);
    const t = get(`SELECT t.id, t.project_id FROM tasks t WHERE t.id = ? AND ${sc.sql}`, data.task_id, ...sc.params);
    if (!t) throw bad('Task not found.');
    if (!data.project_id && t.project_id) data.project_id = t.project_id;
  }
}

export default function (r) {
  r.get('/api/work-reports', (ctx) => {
    const q = ctx.query;
    const { size, offset, page } = pageParams(q);
    const sc = q.get('mine') === '1' ? { sql: 'w.employee_id = ?', params: [ctx.actor.employeeId ?? -1] } : empScope(ctx.actor, 'w.employee_id');
    const where = [sc.sql], params = [...sc.params];
    if (q.get('date')) { where.push('w.date = ?'); params.push(q.get('date')); }
    if (q.get('from')) { where.push('w.date >= ?'); params.push(q.get('from')); }
    if (q.get('to')) { where.push('w.date <= ?'); params.push(q.get('to')); }
    if (q.get('status')) { where.push('w.status = ?'); params.push(q.get('status')); }
    for (const f of ['employee_id', 'department_id', 'project_id']) if (q.get(f)) { where.push(`w.${f} = ?`); params.push(+q.get(f)); }
    if (q.get('q')) { where.push('(w.description LIKE ? OR e.full_name LIKE ?)'); params.push(`%${q.get('q')}%`, `%${q.get('q')}%`); }
    const w = where.join(' AND ');
    const total = get(`SELECT COUNT(*) AS n FROM work_reports w JOIN employees e ON e.id = w.employee_id WHERE ${w}`, ...params).n;
    const order = sortClause(q, { date: 'w.date', employee: 'e.full_name', hours: 'w.hours', status: 'w.status', submitted: 'w.submitted_at' }, 'w.date DESC, w.submitted_at DESC');
    const rows = all(`${SELECT} WHERE ${w} ${order} LIMIT ? OFFSET ?`, ...params, size, offset);
    return { rows: rows.map(x => ({ ...x, _canReview: x.employee_id !== ctx.actor.employeeId && ctx.actor.can('reports.review') && managesEmployee(ctx.actor, x.employee_id) })), total, page, pageSize: size };
  });

  r.get('/api/work-reports/overview', (ctx) => {
    ctx.actor.require('reports.review');
    const date = ctx.query.get('date') || today();
    const sc = empScope(ctx.actor, 'e.id');
    const people = all(`SELECT e.id, e.full_name, e.photo_url, e.designation, d.name AS department_name,
        (SELECT COUNT(*) FROM work_reports w WHERE w.employee_id = e.id AND w.date = ?) AS reports,
        (SELECT COALESCE(SUM(hours),0) FROM work_reports w WHERE w.employee_id = e.id AND w.date = ?) AS hours,
        (SELECT status FROM attendance a WHERE a.employee_id = e.id AND a.date = ?) AS attendance
        FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND ${sc.sql} ORDER BY d.name, e.full_name`, date, date, date, ...sc.params);
    const sc2 = empScope(ctx.actor, 'w.employee_id');
    const status = all(`SELECT w.status, COUNT(*) AS n FROM work_reports w WHERE w.date = ? AND ${sc2.sql} GROUP BY w.status`, date, ...sc2.params);
    const pendingAll = get(`SELECT COUNT(*) AS n FROM work_reports w WHERE w.status = 'pending' AND ${sc2.sql}`, ...sc2.params).n;
    return { date, people, status, pendingAll };
  });

  r.get('/api/work-reports/:id', (ctx) => {
    const id = +ctx.params.id;
    const sc = empScope(ctx.actor, 'w.employee_id');
    const w = get(`${SELECT} WHERE w.id = ? AND ${sc.sql}`, id, ...sc.params);
    if (!w) throw notFound('Report not found.');
    w._canReview = w.employee_id !== ctx.actor.employeeId && ctx.actor.can('reports.review') && managesEmployee(ctx.actor, w.employee_id);
    w._canEdit = w.employee_id === ctx.actor.employeeId && w.status !== 'approved';
    return { report: w, history: history('work_report', id) };
  });

  r.post('/api/work-reports', async (ctx) => {
    if (!ctx.actor.employeeId) throw bad('Your login is not linked to an employee record, so you cannot submit reports.');
    const data = validate(schema, await ctx.body());
    if (data.date > today()) throw bad('You cannot submit a report for a future date.');
    checkLinks(ctx.actor, data);
    const emp = get('SELECT department_id, full_name FROM employees WHERE id = ?', ctx.actor.employeeId);
    const id = insert('work_reports', { ...data, employee_id: ctx.actor.employeeId, department_id: emp.department_id, hours: hoursBetween(data.start_time, data.end_time), status: 'pending' });
    audit(ctx, 'work_report.submitted', 'work_report', id, `Submitted daily report for ${data.date}`);
    notify(managersOfEmployee(ctx.actor.employeeId), {
      type: 'work.submitted', title: `${emp.full_name} submitted a daily report`, body: data.description.slice(0, 120),
      link: `/reports/daily?open=${id}`, dedupe: `report:${id}:submitted`, excludeUserId: ctx.actor.id
    });
    return get(`${SELECT} WHERE w.id = ?`, id);
  });

  r.patch('/api/work-reports/:id', async (ctx) => {
    const id = +ctx.params.id;
    const before = get('SELECT * FROM work_reports WHERE id = ?', id);
    if (!before || before.employee_id !== ctx.actor.employeeId) throw notFound('Report not found.');
    if (before.status === 'approved') throw bad('Approved reports are locked.');
    const data = validate(schema, await ctx.body(), { partial: true });
    if (data.date && data.date > today()) throw bad('You cannot submit a report for a future date.');
    checkLinks(ctx.actor, data);
    const start = data.start_time ?? before.start_time, end = data.end_time ?? before.end_time;
    const resubmit = before.status === 'revision_required';
    update('work_reports', id, { ...data, hours: hoursBetween(start, end), ...(resubmit ? { status: 'pending', submitted_at: isoNow() } : {}) });
    audit(ctx, resubmit ? 'work_report.resubmitted' : 'work_report.updated', 'work_report', id, resubmit ? 'Resubmitted after revision' : 'Edited report', diff(before, data));
    if (resubmit) {
      const ver = get("SELECT COUNT(*) AS n FROM audit_logs WHERE entity = 'work_report' AND entity_id = ?", id).n;
      notify(managersOfEmployee(before.employee_id), { type: 'work.submitted', title: `${ctx.actor.employee?.full_name} resubmitted a daily report`, link: `/reports/daily?open=${id}`, dedupe: `report:${id}:resubmit:${ver}`, excludeUserId: ctx.actor.id });
    }
    return get(`${SELECT} WHERE w.id = ?`, id);
  });

  r.post('/api/work-reports/:id/review', async (ctx) => {
    ctx.actor.require('reports.review');
    const id = +ctx.params.id;
    const w = get('SELECT * FROM work_reports WHERE id = ?', id);
    if (!w || !managesEmployee(ctx.actor, w.employee_id)) throw notFound('Report not found.');
    if (w.employee_id === ctx.actor.employeeId) throw forbidden('You cannot review your own report.');
    const data = validate({ decision: { type: 'enum', values: ['approved', 'revision_required'], required: true }, feedback: { type: 'text', max: 3000 } }, await ctx.body());
    if (data.decision === 'revision_required' && !data.feedback) throw bad('Tell the employee what to correct.');
    update('work_reports', id, { status: data.decision, feedback: data.feedback, reviewer_id: ctx.actor.id, reviewed_at: isoNow() });
    audit(ctx, `work_report.${data.decision}`, 'work_report', id, data.decision === 'approved' ? 'Approved report' : 'Requested corrections', { feedback: data.feedback });
    const ver = get("SELECT COUNT(*) AS n FROM audit_logs WHERE entity = 'work_report' AND entity_id = ?", id).n;
    notify([userIdForEmployee(w.employee_id)], {
      type: data.decision === 'approved' ? 'work.approved' : 'revision.requested',
      title: data.decision === 'approved' ? `Your report for ${w.date} was approved` : `Corrections requested on your ${w.date} report`,
      body: data.feedback, link: `/workspace?report=${id}`, dedupe: `report:${id}:${data.decision}:${ver}`
    });
    return get(`${SELECT} WHERE w.id = ?`, id);
  });

  r.post('/api/work-reports/bulk-approve', async (ctx) => {
    ctx.actor.require('reports.review');
    const { ids } = validate({ ids: { type: 'ids', required: true } }, await ctx.body());
    let n = 0;
    for (const id of ids) {
      const w = get("SELECT * FROM work_reports WHERE id = ? AND status = 'pending'", id);
      if (!w || w.employee_id === ctx.actor.employeeId || !managesEmployee(ctx.actor, w.employee_id)) continue;
      update('work_reports', id, { status: 'approved', reviewer_id: ctx.actor.id, reviewed_at: isoNow() });
      audit(ctx, 'work_report.approved', 'work_report', id, 'Approved report (bulk)');
      notify([userIdForEmployee(w.employee_id)], { type: 'work.approved', title: `Your report for ${w.date} was approved`, link: `/workspace?report=${id}`, dedupe: `report:${id}:approved:bulk` });
      n++;
    }
    return { approved: n };
  });
}
