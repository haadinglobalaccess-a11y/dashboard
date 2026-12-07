import { all, get, insert, update, getSettings, today, isoNow, addDays } from '../db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { validate, pageParams } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { empScope, managesEmployee, managersOfEmployee, userIdForEmployee } from '../lib/rbac.js';
import { notify } from '../lib/notify.js';

export const LEAVE_TYPES = ['annual', 'sick', 'casual', 'unpaid', 'other'];

function countDays(start, end, halfDay) {
  const weekend = String(getSettings().weekend_days || '').split(',').filter(Boolean).map(Number);
  let n = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) if (!weekend.includes(new Date(d + 'T00:00:00Z').getUTCDay())) n++;
  return halfDay ? n * 0.5 : n;
}

export function leaveBalance(empId) {
  const year = today().slice(0, 4);
  const used = get(`SELECT COALESCE(SUM(days),0) AS d FROM leave_requests WHERE employee_id = ? AND type = 'annual' AND status = 'approved' AND substr(start_date,1,4) = ?`, empId, year).d;
  const pending = get(`SELECT COALESCE(SUM(days),0) AS d FROM leave_requests WHERE employee_id = ? AND type = 'annual' AND status = 'pending'`, empId).d;
  const allowance = Number(getSettings().annual_leave_days);
  return { allowance, used, pending, remaining: allowance - used };
}

const SELECT = `SELECT l.*, e.full_name AS employee_name, e.photo_url, d.name AS department_name, re.full_name AS reviewer_name
  FROM leave_requests l JOIN employees e ON e.id = l.employee_id LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN users ru ON ru.id = l.reviewer_id LEFT JOIN employees re ON re.id = ru.employee_id`;

export default function (r) {
  r.get('/api/leave', (ctx) => {
    const q = ctx.query;
    const { size, offset, page } = pageParams(q);
    const sc = q.get('mine') === '1' ? { sql: 'l.employee_id = ?', params: [ctx.actor.employeeId ?? -1] } : empScope(ctx.actor, 'l.employee_id');
    const where = [sc.sql], params = [...sc.params];
    if (q.get('status')) { where.push('l.status = ?'); params.push(q.get('status')); }
    if (q.get('employee_id')) { where.push('l.employee_id = ?'); params.push(+q.get('employee_id')); }
    if (q.get('upcoming') === '1') { where.push("l.end_date >= ? AND l.status = 'approved'"); params.push(today()); }
    const w = where.join(' AND ');
    const total = get(`SELECT COUNT(*) AS n FROM leave_requests l WHERE ${w}`, ...params).n;
    const rows = all(`${SELECT} WHERE ${w} ORDER BY (l.status = 'pending') DESC, l.start_date DESC LIMIT ? OFFSET ?`, ...params, size, offset)
      .map(l => ({ ...l, _canReview: l.status === 'pending' && l.employee_id !== ctx.actor.employeeId && ctx.actor.can('leave.review') && managesEmployee(ctx.actor, l.employee_id), _canCancel: l.employee_id === ctx.actor.employeeId && l.status === 'pending' }));
    return { rows, total, page, pageSize: size, balance: ctx.actor.employeeId ? leaveBalance(ctx.actor.employeeId) : null };
  });

  r.post('/api/leave', async (ctx) => {
    if (!ctx.actor.employeeId) throw bad('Your login is not linked to an employee record.');
    const data = validate({
      type: { type: 'enum', values: LEAVE_TYPES, required: true }, start_date: { type: 'date', required: true, label: 'Start date' },
      end_date: { type: 'date', required: true, label: 'End date' }, half_day: { type: 'bool' }, reason: { type: 'text', max: 1000 }
    }, await ctx.body());
    if (data.end_date < data.start_date) throw bad('End date must be on or after the start date.');
    if (data.half_day && data.start_date !== data.end_date) throw bad('A half day must start and end on the same date.');
    const overlap = get("SELECT id FROM leave_requests WHERE employee_id = ? AND status IN ('pending','approved') AND start_date <= ? AND end_date >= ?", ctx.actor.employeeId, data.end_date, data.start_date);
    if (overlap) throw bad('You already have leave requested for some of these dates.');
    const days = countDays(data.start_date, data.end_date, data.half_day);
    if (!days) throw bad('These dates fall on weekends only.');
    const id = insert('leave_requests', { ...data, employee_id: ctx.actor.employeeId, days });
    audit(ctx, 'leave.requested', 'leave', id, `Requested ${days} day(s) ${data.type} leave`);
    notify(managersOfEmployee(ctx.actor.employeeId), { type: 'approval.requested', title: `Leave request from ${ctx.actor.employee?.full_name}`, body: `${data.start_date} → ${data.end_date} · ${days} day(s)`, link: '/leave', dedupe: `leave:${id}:requested`, excludeUserId: ctx.actor.id });
    return get(`${SELECT} WHERE l.id = ?`, id);
  });

  r.post('/api/leave/:id/review', async (ctx) => {
    ctx.actor.require('leave.review');
    const l = get('SELECT * FROM leave_requests WHERE id = ?', +ctx.params.id);
    if (!l || !managesEmployee(ctx.actor, l.employee_id)) throw notFound('Leave request not found.');
    if (l.employee_id === ctx.actor.employeeId) throw forbidden('You cannot approve your own leave.');
    if (l.status !== 'pending') throw bad('This request has already been decided.');
    const data = validate({ decision: { type: 'enum', values: ['approved', 'rejected'], required: true }, note: { type: 'text', max: 1000 } }, await ctx.body());
    update('leave_requests', l.id, { status: data.decision, review_note: data.note, reviewer_id: ctx.actor.id, decided_at: isoNow() }, { touch: false });
    audit(ctx, `leave.${data.decision}`, 'leave', l.id, `${data.decision === 'approved' ? 'Approved' : 'Rejected'} leave ${l.start_date} → ${l.end_date}`);
    notify([userIdForEmployee(l.employee_id)], { type: data.decision === 'approved' ? 'work.approved' : 'revision.requested', title: `Your leave request was ${data.decision}`, body: data.note, link: '/leave', dedupe: `leave:${l.id}:${data.decision}` });
    return get(`${SELECT} WHERE l.id = ?`, l.id);
  });

  r.post('/api/leave/:id/cancel', (ctx) => {
    const l = get('SELECT * FROM leave_requests WHERE id = ?', +ctx.params.id);
    if (!l || l.employee_id !== ctx.actor.employeeId) throw notFound();
    if (l.status !== 'pending') throw bad('Only pending requests can be cancelled.');
    update('leave_requests', l.id, { status: 'cancelled' }, { touch: false });
    audit(ctx, 'leave.cancelled', 'leave', l.id, 'Cancelled leave request');
    return { ok: true };
  });
}
