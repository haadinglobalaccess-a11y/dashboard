// Attendance: self check-in/out, derived daily status, manager corrections (always audited).
// No GPS / biometric capture: the system records only times the employee submits.
import { all, get, insert, update, getSettings, today, nowTime, addDays } from '../db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { validate } from '../lib/validate.js';
import { audit, diff, history } from '../lib/audit.js';
import { empScope, managesEmployee } from '../lib/rbac.js';

export const ATT_STATUSES = ['present', 'absent', 'late', 'half_day', 'on_leave', 'weekend'];
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

function isWeekend(date, s = getSettings()) {
  const days = String(s.weekend_days || '').split(',').filter(Boolean).map(Number);
  return days.includes(new Date(date + 'T00:00:00Z').getUTCDay());
}

export function statusForCheckIn(time, s = getSettings()) {
  return toMin(time) > toMin(s.work_start) + Number(s.late_grace_minutes || 0) ? 'late' : 'present';
}
function statusAfterCheckOut(rec, minutes, s = getSettings()) {
  if (minutes < Number(s.half_day_hours) * 60) return 'half_day';
  return rec.status === 'late' ? 'late' : 'present';
}

function leaveOn(empId, date) {
  return get("SELECT id, type, half_day FROM leave_requests WHERE employee_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?", empId, date, date);
}

/** Effective status for a person/date, combining records, leave and the weekend calendar. */
export function effectiveStatus(empId, date, rec, s = getSettings()) {
  if (rec) return rec.status;
  if (leaveOn(empId, date)) return 'on_leave';
  if (isWeekend(date, s)) return 'weekend';
  if (date < today()) return 'absent';
  return 'not_checked_in';
}

export default function (r) {
  r.get('/api/attendance/me', (ctx) => {
    if (!ctx.actor.employeeId) return { record: null, linked: false };
    const d = today();
    const record = get('SELECT * FROM attendance WHERE employee_id = ? AND date = ?', ctx.actor.employeeId, d);
    const s = getSettings();
    const from = addDays(d, -29);
    const recent = all('SELECT * FROM attendance WHERE employee_id = ? AND date >= ? ORDER BY date DESC', ctx.actor.employeeId, from);
    return {
      linked: true, date: d, now: nowTime(), record, status: effectiveStatus(ctx.actor.employeeId, d, record, s),
      policy: { work_start: s.work_start, late_grace_minutes: +s.late_grace_minutes, half_day_hours: +s.half_day_hours, full_day_hours: +s.full_day_hours, location_tracking: s.attendance_location_tracking },
      recent
    };
  });

  r.post('/api/attendance/check-in', async (ctx) => {
    if (!ctx.actor.employeeId) throw bad('Your login is not linked to an employee record.');
    const { note } = validate({ note: { type: 'string', max: 300 } }, await ctx.body());
    const d = today(), t = nowTime();
    if (get('SELECT id FROM attendance WHERE employee_id = ? AND date = ?', ctx.actor.employeeId, d)) throw bad('You have already checked in today.');
    let id;
    try {
      id = insert('attendance', { employee_id: ctx.actor.employeeId, date: d, check_in: t, status: statusForCheckIn(t), note, source: 'self' });
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) throw bad('You have already checked in today.');
      throw e;
    }
    audit(ctx, 'attendance.check_in', 'attendance', id, `Checked in at ${t}`);
    return get('SELECT * FROM attendance WHERE id = ?', id);
  });

  r.post('/api/attendance/check-out', async (ctx) => {
    if (!ctx.actor.employeeId) throw bad('Your login is not linked to an employee record.');
    const { note } = validate({ note: { type: 'string', max: 300 } }, await ctx.body());
    const d = today(), t = nowTime();
    const rec = get('SELECT * FROM attendance WHERE employee_id = ? AND date = ?', ctx.actor.employeeId, d);
    if (!rec || !rec.check_in) throw bad('Check in first.');
    if (rec.check_out) throw bad('You have already checked out today.');
    const minutes = Math.max(0, toMin(t) - toMin(rec.check_in));
    update('attendance', rec.id, { check_out: t, minutes, status: statusAfterCheckOut(rec, minutes), note: note ? [rec.note, note].filter(Boolean).join(' · ') : rec.note });
    audit(ctx, 'attendance.check_out', 'attendance', rec.id, `Checked out at ${t}`);
    return get('SELECT * FROM attendance WHERE id = ?', rec.id);
  });

  r.get('/api/attendance/daily', (ctx) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.get('date') || '') ? ctx.query.get('date') : today();
    const sc = empScope(ctx.actor, 'e.id');
    const where = ["e.status != 'inactive'", sc.sql], params = [...sc.params];
    if (ctx.query.get('department_id')) { where.push('(e.department_id = ? OR e.id IN (SELECT employee_id FROM employee_departments WHERE department_id = ?))'); params.push(+ctx.query.get('department_id'), +ctx.query.get('department_id')); }
    const s = getSettings();
    const rows = all(`SELECT e.id AS employee_id, e.full_name, e.photo_url, e.designation, d.name AS department_name, a.id, a.check_in, a.check_out, a.minutes, a.status AS rec_status, a.note, a.source
        FROM employees e LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = ?
        WHERE ${where.join(' AND ')} ORDER BY d.name, e.full_name`, date, ...params)
      .map(x => ({ ...x, status: effectiveStatus(x.employee_id, date, x.id ? { status: x.rec_status } : null, s), _canEdit: ctx.actor.can('attendance.manage') && managesEmployee(ctx.actor, x.employee_id) }));
    const summary = {};
    for (const x of rows) summary[x.status] = (summary[x.status] || 0) + 1;
    return { date, rows, summary };
  });

  r.get('/api/attendance/monthly', (ctx) => {
    const month = /^\d{4}-\d{2}$/.test(ctx.query.get('month') || '') ? ctx.query.get('month') : today().slice(0, 7);
    const from = `${month}-01`;
    const to = addDays(addDays(from, 32).slice(0, 8) + '01', -1);
    const sc = empScope(ctx.actor, 'e.id');
    const where = ["e.status != 'inactive'", sc.sql], params = [...sc.params];
    if (ctx.query.get('employee_id')) { where.push('e.id = ?'); params.push(+ctx.query.get('employee_id')); }
    if (ctx.query.get('department_id')) { where.push('(e.department_id = ? OR e.id IN (SELECT employee_id FROM employee_departments WHERE department_id = ?))'); params.push(+ctx.query.get('department_id'), +ctx.query.get('department_id')); }
    const emps = all(`SELECT e.id, e.full_name, e.photo_url, d.name AS department_name FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE ${where.join(' AND ')} ORDER BY e.full_name`, ...params);
    const s = getSettings();
    const days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
    const out = emps.map(e => {
      const recs = new Map(all('SELECT * FROM attendance WHERE employee_id = ? AND date BETWEEN ? AND ?', e.id, from, to).map(x => [x.date, x]));
      const cells = days.map(d => {
        const rec = recs.get(d);
        return { date: d, status: d > today() ? (isWeekend(d, s) ? 'weekend' : 'future') : effectiveStatus(e.id, d, rec, s), check_in: rec?.check_in, check_out: rec?.check_out, minutes: rec?.minutes };
      });
      const counts = {};
      for (const c of cells) counts[c.status] = (counts[c.status] || 0) + 1;
      const minutes = cells.reduce((a, c) => a + (c.minutes || 0), 0);
      return { ...e, cells, counts, hours: Math.round(minutes / 6) / 10 };
    });
    return { month, from, to, days, employees: out };
  });

  r.put('/api/attendance/manual', async (ctx) => {
    ctx.actor.require('attendance.manage');
    const data = validate({
      employee_id: { type: 'id', required: true, label: 'Employee' }, date: { type: 'date', required: true },
      status: { type: 'enum', values: ATT_STATUSES, required: true }, check_in: { type: 'time', label: 'Check-in' }, check_out: { type: 'time', label: 'Check-out' },
      note: { type: 'string', required: true, max: 300, label: 'Reason for correction' }
    }, await ctx.body());
    if (!managesEmployee(ctx.actor, data.employee_id)) throw forbidden('This employee is outside the departments you manage.');
    if (data.employee_id === ctx.actor.employeeId && !ctx.actor.isAdmin) throw forbidden('Ask another manager to correct your own attendance.');
    if (data.date > today()) throw bad('Cannot record attendance for a future date.');
    if (data.check_in && data.check_out && data.check_out < data.check_in) throw bad('Check-out must be after check-in.');
    const minutes = data.check_in && data.check_out ? toMin(data.check_out) - toMin(data.check_in) : null;
    const before = get('SELECT * FROM attendance WHERE employee_id = ? AND date = ?', data.employee_id, data.date);
    const fields = { status: data.status, check_in: data.check_in, check_out: data.check_out, minutes, note: data.note, source: 'manual', edited_by: ctx.actor.id };
    let id;
    if (before) { update('attendance', before.id, fields); id = before.id; }
    else id = insert('attendance', { ...fields, employee_id: data.employee_id, date: data.date });
    audit(ctx, 'attendance.corrected', 'attendance', id, `Set ${data.date} to ${data.status.replace('_', ' ')}`, { ...diff(before || {}, fields), employee_id: data.employee_id });
    return get('SELECT * FROM attendance WHERE id = ?', id);
  });

  r.get('/api/attendance/:id/history', (ctx) => {
    const a = get('SELECT * FROM attendance WHERE id = ?', +ctx.params.id);
    if (!a || (a.employee_id !== ctx.actor.employeeId && !managesEmployee(ctx.actor, a.employee_id))) throw notFound();
    return history('attendance', a.id);
  });
}
