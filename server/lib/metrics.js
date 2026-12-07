// Performance metrics. Definitions are deliberately outcome-based (delivery, quality, reliability),
// never "hours logged" — hours are shown for capacity planning only, not as a quality score.
import { all, get, getSettings, today, addDays } from '../db.js';

export const METRIC_DEFINITIONS = [
  { key: 'tasks_completed', label: 'Tasks completed', definition: 'Tasks assigned to the person that were marked Completed within the period.' },
  { key: 'on_time_rate', label: 'On-time delivery', definition: 'Share of tasks completed in the period on or before their deadline (tasks without a deadline count as on time).' },
  { key: 'open_overdue', label: 'Open overdue', definition: 'Assigned tasks that are past their deadline and not completed, right now.' },
  { key: 'first_pass_rate', label: 'First-pass approval', definition: 'Share of videos/designs approved in the period that were approved on their first submission (no revisions requested).' },
  { key: 'report_approval_rate', label: 'Report acceptance', definition: 'Share of reviewed daily reports in the period that were approved (not sent back for revision).' },
  { key: 'attendance_rate', label: 'Attendance', definition: 'Days marked Present, Late or Half Day ÷ scheduled working days in the period (weekends and approved leave excluded).' },
  { key: 'punctuality_rate', label: 'Punctuality', definition: 'Share of attended days that were not marked Late.' }
];

const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);

export function workingDays(from, to) {
  const weekend = new Set(String(getSettings().weekend_days || '').split(',').filter(Boolean).map(Number));
  const end = to > today() ? today() : to;
  let n = 0;
  for (let d = from; d <= end; d = addDays(d, 1)) if (!weekend.has(new Date(d + 'T00:00:00Z').getUTCDay())) n++;
  return n;
}

export function employeeMetrics(empId, from, to) {
  const t = get(`SELECT
      SUM(CASE WHEN t.status = 'completed' AND date(t.completed_at) BETWEEN ? AND ? THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN t.status = 'completed' AND date(t.completed_at) BETWEEN ? AND ? AND (t.deadline IS NULL OR date(t.completed_at) <= t.deadline) THEN 1 ELSE 0 END) AS on_time,
      SUM(CASE WHEN t.status != 'completed' AND t.deadline < ? THEN 1 ELSE 0 END) AS overdue,
      SUM(CASE WHEN t.status NOT IN ('completed') THEN 1 ELSE 0 END) AS open
    FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = ?`, from, to, from, to, today(), empId);
  const c = get(`SELECT COUNT(*) AS approved, SUM(CASE WHEN s.revision = 1 THEN 1 ELSE 0 END) AS first_pass
    FROM creative_submissions s JOIN creatives c ON c.id = s.creative_id
    WHERE c.assignee_id = ? AND s.decision = 'approved' AND date(s.decided_at) BETWEEN ? AND ?`, empId, from, to);
  const r = get(`SELECT COUNT(*) AS submitted, SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
      SUM(CASE WHEN status = 'revision_required' THEN 1 ELSE 0 END) AS revision, COALESCE(SUM(hours), 0) AS hours
    FROM work_reports WHERE employee_id = ? AND date BETWEEN ? AND ?`, empId, from, to);
  const a = get(`SELECT SUM(CASE WHEN status IN ('present','late','half_day') THEN 1 ELSE 0 END) AS attended,
      SUM(CASE WHEN status = 'late' THEN 1 ELSE 0 END) AS late, SUM(CASE WHEN status = 'half_day' THEN 1 ELSE 0 END) AS half
    FROM attendance WHERE employee_id = ? AND date BETWEEN ? AND ?`, empId, from, to);
  const leaveDays = leaveDaysInRange(empId, from, to);
  const scheduled = Math.max(0, workingDays(from, to) - leaveDays);
  return {
    tasks_completed: t.completed || 0,
    tasks_open: t.open || 0,
    on_time_rate: pct(t.on_time || 0, t.completed || 0),
    open_overdue: t.overdue || 0,
    creatives_approved: c.approved || 0,
    first_pass_rate: pct(c.first_pass || 0, c.approved || 0),
    reports_submitted: r.submitted || 0,
    report_approval_rate: pct(r.approved || 0, (r.approved || 0) + (r.revision || 0)),
    hours_logged: Math.round((r.hours || 0) * 10) / 10,
    days_attended: a.attended || 0,
    days_late: a.late || 0,
    scheduled_days: scheduled,
    leave_days: leaveDays,
    attendance_rate: scheduled ? Math.min(100, pct(a.attended || 0, scheduled)) : null,
    punctuality_rate: pct((a.attended || 0) - (a.late || 0), a.attended || 0)
  };
}

export function leaveDaysInRange(empId, from, to) {
  const rows = all(`SELECT start_date, end_date, half_day FROM leave_requests WHERE employee_id = ? AND status = 'approved' AND end_date >= ? AND start_date <= ?`, empId, from, to);
  const weekend = new Set(String(getSettings().weekend_days || '').split(',').filter(Boolean).map(Number));
  let n = 0;
  for (const l of rows) {
    for (let d = l.start_date > from ? l.start_date : from; d <= (l.end_date < to ? l.end_date : to); d = addDays(d, 1)) {
      if (!weekend.has(new Date(d + 'T00:00:00Z').getUTCDay())) n += l.half_day ? 0.5 : 1;
    }
  }
  return n;
}

export function defaultRange(q) {
  const to = q?.get?.('to') || today();
  const from = q?.get?.('from') || addDays(to, -29);
  return from <= to ? { from, to } : { from: to, to: from };
}
