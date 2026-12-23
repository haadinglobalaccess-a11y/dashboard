// Dashboard, personal workspace, department performance and exportable reports.
// Every number is computed from live database rows within the viewer's permission scope.
import { all, get, getSettings, today, addDays } from '../db.js';
import { bad, forbidden } from '../lib/http.js';
import { empScope, deptScope } from '../lib/rbac.js';
import { taskScope } from './tasks.js';
import { creativeScope } from './creatives.js';
import { projectScope } from './projects.js';
import { clientScope } from './clients.js';
import { effectiveStatus } from './attendance.js';
import { leaveBalance } from './leave.js';
import { employeeMetrics, METRIC_DEFINITIONS, defaultRange, workingDays } from '../lib/metrics.js';
import { toCsv, toXlsx } from '../lib/export.js';

const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);

function lastNDays(n) {
  const t = today();
  return Array.from({ length: n }, (_, i) => addDays(t, i - n + 1));
}

function lastNMonths(n) {
  const [y, m] = today().split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

export function dashboard(actor) {
  const t0 = today();
  const es = empScope(actor, 'e.id');
  const ts = taskScope(actor);
  const cs = creativeScope(actor);
  const ps = projectScope(actor);
  const cls = clientScope(actor);
  const ws = empScope(actor, 'w.employee_id');
  const ls = empScope(actor, 'l.employee_id');

  const emp = get(`SELECT COUNT(*) AS total, SUM(CASE WHEN e.status = 'active' THEN 1 ELSE 0 END) AS active FROM employees e WHERE e.status != 'inactive' AND ${es.sql}`, ...es.params);
  const clients = get(`SELECT COUNT(*) AS total, SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) AS active FROM clients c WHERE ${cls.sql}`, ...cls.params);
  const projects = get(`SELECT SUM(CASE WHEN p.status IN ('planning','active','on_hold') THEN 1 ELSE 0 END) AS active, COUNT(*) AS total FROM projects p WHERE ${ps.sql}`, ...ps.params);
  const tasks = get(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN t.status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,
      SUM(CASE WHEN t.status = 'under_review' THEN 1 ELSE 0 END) AS under_review,
      SUM(CASE WHEN t.status != 'completed' AND t.deadline < ? THEN 1 ELSE 0 END) AS overdue
      FROM tasks t WHERE ${ts.sql}`, t0, ...ts.params);
  const pending = {
    creatives: get(`SELECT COUNT(*) AS n FROM creatives cr WHERE cr.approval_status = 'pending' AND ${cs.sql}`, ...cs.params).n,
    reports: actor.can('reports.review') ? get(`SELECT COUNT(*) AS n FROM work_reports w WHERE w.status = 'pending' AND w.employee_id IS NOT ? AND ${ws.sql}`, actor.employeeId, ...ws.params).n : 0,
    tasks: tasks.under_review || 0,
    leave: actor.can('leave.review') ? get(`SELECT COUNT(*) AS n FROM leave_requests l WHERE l.status = 'pending' AND l.employee_id IS NOT ? AND ${ls.sql}`, actor.employeeId, ...ls.params).n : 0
  };
  pending.total = pending.creatives + pending.reports + pending.tasks + pending.leave;

  // Today's attendance
  const s = getSettings();
  const people = all(`SELECT e.id, a.status FROM employees e LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = ? WHERE e.status = 'active' AND ${es.sql}`, t0, ...es.params);
  const attToday = {};
  for (const p of people) { const st = effectiveStatus(p.id, t0, p.status ? { status: p.status } : null, s); attToday[st] = (attToday[st] || 0) + 1; }
  const presentToday = (attToday.present || 0) + (attToday.late || 0) + (attToday.half_day || 0);

  // Monthly productivity: completed tasks + delivered/approved creatives, this month vs last
  const months = lastNMonths(6);
  const monthly = months.map(m => ({
    month: m,
    tasks: get(`SELECT COUNT(*) AS n FROM tasks t WHERE t.status = 'completed' AND substr(t.completed_at,1,7) = ? AND ${ts.sql}`, m, ...ts.params).n,
    creatives: get(`SELECT COUNT(*) AS n FROM creative_submissions s JOIN creatives cr ON cr.id = s.creative_id WHERE s.decision = 'approved' AND substr(s.decided_at,1,7) = ? AND ${cs.sql}`, m, ...cs.params).n,
    onTime: get(`SELECT COUNT(*) AS done, SUM(CASE WHEN t.deadline IS NULL OR date(t.completed_at) <= t.deadline THEN 1 ELSE 0 END) AS ok FROM tasks t WHERE t.status = 'completed' AND substr(t.completed_at,1,7) = ? AND ${ts.sql}`, m, ...ts.params)
  })).map(x => ({ month: x.month, tasks: x.tasks, creatives: x.creatives, output: x.tasks + x.creatives, on_time_rate: pct(x.onTime.ok || 0, x.onTime.done || 0) }));
  const thisM = monthly[monthly.length - 1], lastM = monthly[monthly.length - 2];

  // Weekly activity (last 7 days)
  const weekly = lastNDays(7).map(d => ({
    date: d,
    tasks_completed: get(`SELECT COUNT(*) AS n FROM tasks t WHERE t.status = 'completed' AND date(t.completed_at) = ? AND ${ts.sql}`, d, ...ts.params).n,
    reports: get(`SELECT COUNT(*) AS n FROM work_reports w WHERE w.date = ? AND ${ws.sql}`, d, ...ws.params).n,
    submissions: get(`SELECT COUNT(*) AS n FROM creative_submissions s JOIN creatives cr ON cr.id = s.creative_id WHERE date(s.submitted_at) = ? AND ${cs.sql}`, d, ...cs.params).n
  }));

  // Department performance (last 30 days)
  const ds = deptScope(actor, 'd.id');
  const from30 = addDays(t0, -29);
  const departments = all(`SELECT d.id, d.name FROM departments d WHERE ${ds.sql} ORDER BY d.id`, ...ds.params).map(d => {
    const x = get(`SELECT
        SUM(CASE WHEN t.status = 'completed' AND date(t.completed_at) >= ? THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN t.status = 'completed' AND date(t.completed_at) >= ? AND (t.deadline IS NULL OR date(t.completed_at) <= t.deadline) THEN 1 ELSE 0 END) AS on_time,
        SUM(CASE WHEN t.status != 'completed' THEN 1 ELSE 0 END) AS open,
        SUM(CASE WHEN t.status != 'completed' AND t.deadline < ? THEN 1 ELSE 0 END) AS overdue
        FROM tasks t WHERE t.department_id = ?`, from30, from30, t0, d.id);
    return { ...d, completed: x.completed || 0, open: x.open || 0, overdue: x.overdue || 0, on_time_rate: pct(x.on_time || 0, x.completed || 0) };
  });

  const statusDist = all(`SELECT t.status, COUNT(*) AS n FROM tasks t WHERE ${ts.sql} GROUP BY t.status`, ...ts.params);

  const attendanceTrend = lastNDays(14).map(d => {
    const recs = all(`SELECT a.status FROM attendance a JOIN employees e ON e.id = a.employee_id WHERE a.date = ? AND ${es.sql}`, d, ...es.params);
    const c = { date: d, present: 0, late: 0, half_day: 0, on_leave: 0 };
    for (const r of recs) if (r.status in c) c[r.status]++;
    return c;
  });

  const videoStats = (() => {
    const v = get(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN cr.approval_status = 'pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN cr.approval_status = 'changes_requested' THEN 1 ELSE 0 END) AS changes,
        SUM(CASE WHEN cr.production_status IN ('approved','delivered') THEN 1 ELSE 0 END) AS approved,
        SUM(CASE WHEN cr.production_status IN ('approved','delivered') AND cr.revision = 1 THEN 1 ELSE 0 END) AS first_pass,
        SUM(CASE WHEN cr.production_status = 'delivered' THEN 1 ELSE 0 END) AS delivered,
        SUM(CASE WHEN cr.production_status IN ('not_started','editing','internal_review') THEN 1 ELSE 0 END) AS in_production
        FROM creatives cr WHERE cr.kind = 'video' AND ${cs.sql}`, ...cs.params);
    return { ...v, first_pass_rate: pct(v.first_pass || 0, v.approved || 0) };
  })();

  const overdueTasks = all(`SELECT t.id, t.code, t.title, t.deadline, t.priority, t.status, p.name AS project_name,
      (SELECT GROUP_CONCAT(e.full_name, ', ') FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id WHERE ta.task_id = t.id) AS assignees
      FROM tasks t LEFT JOIN projects p ON p.id = t.project_id WHERE t.status != 'completed' AND t.deadline < ? AND ${ts.sql} ORDER BY t.deadline LIMIT 8`, t0, ...ts.params);

  const upcoming = [
    ...all(`SELECT 'task' AS kind, t.id, t.title, t.deadline, t.priority, t.status FROM tasks t WHERE t.status != 'completed' AND t.deadline BETWEEN ? AND ? AND ${ts.sql}`, t0, addDays(t0, 7), ...ts.params),
    ...all(`SELECT cr.kind, cr.id, cr.title, cr.deadline, NULL AS priority, cr.production_status AS status FROM creatives cr WHERE cr.production_status NOT IN ('approved','delivered') AND cr.deadline BETWEEN ? AND ? AND ${cs.sql}`, t0, addDays(t0, 7), ...cs.params),
    ...all(`SELECT 'project' AS kind, p.id, p.name AS title, p.deadline, p.priority, p.status FROM projects p WHERE p.status IN ('planning','active','on_hold') AND p.deadline BETWEEN ? AND ? AND ${ps.sql}`, t0, addDays(t0, 14), ...ps.params)
  ].sort((a, b) => a.deadline.localeCompare(b.deadline)).slice(0, 10);

  const pendingList = [
    ...all(`SELECT 'creative' AS kind, cr.kind AS sub, cr.id, cr.title, cr.revision, cr.updated_at AS at, e.full_name AS who FROM creatives cr LEFT JOIN employees e ON e.id = cr.assignee_id WHERE cr.approval_status = 'pending' AND ${cs.sql}`, ...cs.params),
    ...all(`SELECT 'task' AS kind, NULL AS sub, t.id, t.title, NULL AS revision, t.updated_at AS at, (SELECT GROUP_CONCAT(e.full_name, ', ') FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id WHERE ta.task_id = t.id) AS who FROM tasks t WHERE t.status = 'under_review' AND ${ts.sql}`, ...ts.params),
    ...(actor.can('reports.review') ? all(`SELECT 'report' AS kind, NULL AS sub, w.id, w.date || ' daily report' AS title, NULL AS revision, w.submitted_at AS at, e.full_name AS who FROM work_reports w JOIN employees e ON e.id = w.employee_id WHERE w.status = 'pending' AND w.employee_id IS NOT ? AND ${ws.sql}`, actor.employeeId, ...ws.params) : []),
    ...(actor.can('leave.review') ? all(`SELECT 'leave' AS kind, NULL AS sub, l.id, l.type || ' leave · ' || l.days || 'd' AS title, NULL AS revision, l.created_at AS at, e.full_name AS who FROM leave_requests l JOIN employees e ON e.id = l.employee_id WHERE l.status = 'pending' AND l.employee_id IS NOT ? AND ${ls.sql}`, actor.employeeId, ...ls.params) : [])
  ].sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(0, 10);

  const recentlyCompleted = [
    ...all(`SELECT 'task' AS kind, t.id, t.title, t.completed_at AS at FROM tasks t WHERE t.status = 'completed' AND ${ts.sql} ORDER BY t.completed_at DESC LIMIT 6`, ...ts.params),
    ...all(`SELECT cr.kind, cr.id, cr.title, cr.updated_at AS at FROM creatives cr WHERE cr.production_status IN ('approved','delivered') AND ${cs.sql} ORDER BY cr.updated_at DESC LIMIT 6`, ...cs.params)
  ].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 6);

  const attention = all(`SELECT p.id, p.code, p.name, p.progress, p.deadline, p.status, p.start_date, c.company_name AS client_name,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status != 'completed' AND t.deadline < ?) AS overdue_tasks
      FROM projects p LEFT JOIN clients c ON c.id = p.client_id WHERE p.status IN ('planning','active','on_hold') AND ${ps.sql}`, t0, ...ps.params)
    .map(p => {
      const reasons = [];
      if (p.deadline && p.deadline < t0) reasons.push('Past deadline');
      if (p.overdue_tasks) reasons.push(`${p.overdue_tasks} overdue task${p.overdue_tasks > 1 ? 's' : ''}`);
      if (p.start_date && p.deadline && p.deadline >= t0 && p.start_date < t0) {
        const total = (Date.parse(p.deadline) - Date.parse(p.start_date)) / 864e5, gone = (Date.parse(t0) - Date.parse(p.start_date)) / 864e5;
        const expected = Math.round((gone / Math.max(1, total)) * 100);
        if (expected - p.progress >= 25) reasons.push(`Behind schedule (${p.progress}% vs ~${expected}% expected)`);
      }
      if (p.status === 'on_hold') reasons.push('On hold');
      return { ...p, reasons };
    }).filter(p => p.reasons.length).slice(0, 6);

  const projectProgress = all(`SELECT p.id, p.name, p.progress, p.deadline, p.status FROM projects p WHERE p.status IN ('planning','active','on_hold') AND ${ps.sql} ORDER BY p.deadline NULLS LAST LIMIT 8`, ...ps.params);

  // Activity feed: admins see everything; leads see activity by people in their scope.
  const activity = actor.isAdmin
    ? all(`SELECT a.id, a.action, a.entity, a.entity_id, a.summary, a.created_at, e.full_name AS user_name, e.photo_url FROM audit_logs a
           LEFT JOIN users u ON u.id = a.user_id LEFT JOIN employees e ON e.id = u.employee_id WHERE a.action NOT LIKE 'auth.%' ORDER BY a.id DESC LIMIT 12`)
    : all(`SELECT a.id, a.action, a.entity, a.entity_id, a.summary, a.created_at, e.full_name AS user_name, e.photo_url FROM audit_logs a
           JOIN users u ON u.id = a.user_id LEFT JOIN employees e ON e.id = u.employee_id WHERE a.action NOT LIKE 'auth.%' AND (a.user_id = ? OR ${empScope(actor, 'u.employee_id').sql}) ORDER BY a.id DESC LIMIT 12`, actor.id, ...empScope(actor, 'u.employee_id').params);

  const employeeActivity = all(`SELECT e.id, e.full_name, e.photo_url, e.designation, a.status AS att, a.check_in,
      (SELECT COUNT(*) FROM work_reports w WHERE w.employee_id = e.id AND w.date = ?) AS reports_today,
      (SELECT COUNT(*) FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = e.id AND t.status = 'in_progress') AS active_tasks,
      (SELECT MAX(x.created_at) FROM audit_logs x JOIN users u ON u.id = x.user_id WHERE u.employee_id = e.id AND x.action NOT LIKE 'auth.%') AS last_active
      FROM employees e LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = ? WHERE e.status = 'active' AND ${es.sql} ORDER BY last_active DESC NULLS LAST LIMIT 10`, t0, t0, ...es.params);

  return {
    generatedAt: new Date().toISOString(),
    kpis: {
      totalEmployees: emp.total || 0, activeEmployees: emp.active || 0, totalClients: clients.total || 0, activeClients: clients.active || 0,
      activeProjects: projects.active || 0, totalTasks: tasks.total || 0, completedTasks: tasks.completed || 0, inProgressTasks: tasks.in_progress || 0,
      overdueTasks: tasks.overdue || 0, pendingApprovals: pending.total, presentToday, expectedToday: (people.length - (attToday.on_leave || 0) - (attToday.weekend || 0)),
      monthlyOutput: thisM.output, monthlyOutputPrev: lastM.output, onTimeRate: thisM.on_time_rate
    },
    pending, attendanceToday: attToday, monthly, weekly, departments, statusDist, attendanceTrend, videoStats,
    overdueTasks, upcoming, pendingList, recentlyCompleted, attention, projectProgress, activity, employeeActivity
  };
}

const REPORTS = {
  daily_work: { title: 'Daily Work Report', perm: null },
  weekly_work: { title: 'Weekly Work Report', perm: null },
  monthly_work: { title: 'Monthly Work Report', perm: null },
  employee_performance: { title: 'Employee Performance', perm: 'analytics.team' },
  department_performance: { title: 'Department Performance', perm: 'analytics.team' },
  task_completion: { title: 'Task Completion', perm: null },
  overdue_tasks: { title: 'Overdue Tasks', perm: null },
  video_production: { title: 'Video Production', perm: null },
  video_approvals: { title: 'Video Approvals', perm: null },
  graphic_design: { title: 'Graphic Design', perm: null },
  attendance: { title: 'Attendance', perm: null },
  driver_trips: { title: 'Driver Trips', perm: null },
  project_progress: { title: 'Project Progress', perm: null }
};

function runReport(actor, type, from, to) {
  const ws = empScope(actor, 'w.employee_id');
  const ts = taskScope(actor);
  const cs = creativeScope(actor);
  const ps = projectScope(actor);
  const es = empScope(actor, 'e.id');
  const t0 = today();
  const C = (key, label) => ({ key, label });
  switch (type) {
    case 'daily_work':
      return {
        columns: [C('date', 'Date'), C('employee', 'Employee'), C('department', 'Department'), C('project', 'Project'), C('task', 'Task'), C('description', 'Work description'), C('start_time', 'Start'), C('end_time', 'End'), C('hours', 'Hours'), C('proof_url', 'Proof link'), C('challenges', 'Challenges'), C('status', 'Review status'), C('submitted_at', 'Submitted')],
        rows: all(`SELECT w.date, e.full_name AS employee, d.name AS department, p.name AS project, t.title AS task, w.description, w.start_time, w.end_time, w.hours, w.proof_url, w.challenges, w.status, w.submitted_at
                   FROM work_reports w JOIN employees e ON e.id = w.employee_id LEFT JOIN departments d ON d.id = w.department_id LEFT JOIN projects p ON p.id = w.project_id LEFT JOIN tasks t ON t.id = w.task_id
                   WHERE w.date BETWEEN ? AND ? AND ${ws.sql} ORDER BY w.date DESC, e.full_name`, from, to, ...ws.params)
      };
    case 'weekly_work':
    case 'monthly_work': {
      const bucket = type === 'weekly_work' ? "strftime('%Y-W%W', w.date)" : 'substr(w.date,1,7)';
      return {
        columns: [C('period', type === 'weekly_work' ? 'Week' : 'Month'), C('employee', 'Employee'), C('department', 'Department'), C('reports', 'Reports submitted'), C('approved', 'Approved'), C('revision', 'Sent back'), C('pending', 'Pending'), C('hours', 'Hours logged'), C('days', 'Days reported')],
        rows: all(`SELECT ${bucket} AS period, e.full_name AS employee, d.name AS department, COUNT(*) AS reports, SUM(w.status = 'approved') AS approved, SUM(w.status = 'revision_required') AS revision,
                   SUM(w.status = 'pending') AS pending, ROUND(COALESCE(SUM(w.hours),0), 1) AS hours, COUNT(DISTINCT w.date) AS days
                   FROM work_reports w JOIN employees e ON e.id = w.employee_id LEFT JOIN departments d ON d.id = w.department_id
                   WHERE w.date BETWEEN ? AND ? AND ${ws.sql} GROUP BY period, e.id ORDER BY period DESC, e.full_name`, from, to, ...ws.params)
      };
    }
    case 'employee_performance': {
      const emps = all(`SELECT e.id, e.full_name, d.name AS department FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.status != 'inactive' AND ${es.sql} ORDER BY d.name, e.full_name`, ...es.params);
      return {
        columns: [C('employee', 'Employee'), C('department', 'Department'), C('tasks_completed', 'Tasks completed'), C('on_time_rate', 'On-time %'), C('open_overdue', 'Open overdue'), C('creatives_approved', 'Creatives approved'), C('first_pass_rate', 'First-pass approval %'), C('report_approval_rate', 'Report acceptance %'), C('attendance_rate', 'Attendance %'), C('punctuality_rate', 'Punctuality %'), C('hours_logged', 'Hours logged (info only)')],
        rows: emps.map(e => ({ employee: e.full_name, department: e.department, ...employeeMetrics(e.id, from, to) })),
        notes: METRIC_DEFINITIONS
      };
    }
    case 'department_performance': {
      const ds = deptScope(actor, 'd.id');
      return {
        columns: [C('department', 'Department'), C('headcount', 'Active staff'), C('completed', 'Tasks completed'), C('on_time_rate', 'On-time %'), C('open', 'Open tasks'), C('overdue', 'Overdue now'), C('creatives', 'Creatives approved'), C('reports', 'Reports submitted'), C('attendance_rate', 'Attendance %')],
        rows: all(`SELECT d.id, d.name AS department FROM departments d WHERE ${ds.sql} ORDER BY d.id`, ...ds.params).map(d => {
          const x = get(`SELECT SUM(t.status = 'completed' AND date(t.completed_at) BETWEEN ? AND ?) AS completed,
              SUM(t.status = 'completed' AND date(t.completed_at) BETWEEN ? AND ? AND (t.deadline IS NULL OR date(t.completed_at) <= t.deadline)) AS on_time,
              SUM(t.status != 'completed') AS open, SUM(t.status != 'completed' AND t.deadline < ?) AS overdue FROM tasks t WHERE t.department_id = ?`, from, to, from, to, t0, d.id);
          const staff = all("SELECT id FROM employees WHERE status = 'active' AND (department_id = ? OR id IN (SELECT employee_id FROM employee_departments WHERE department_id = ?))", d.id, d.id);
          let att = 0, sched = 0;
          for (const s of staff) { const m = employeeMetrics(s.id, from, to); att += m.days_attended; sched += m.scheduled_days; }
          return {
            department: d.department, headcount: staff.length, completed: x.completed || 0, on_time_rate: pct(x.on_time || 0, x.completed || 0), open: x.open || 0, overdue: x.overdue || 0,
            creatives: get(`SELECT COUNT(*) AS n FROM creative_submissions s JOIN creatives cr ON cr.id = s.creative_id JOIN employees e ON e.id = cr.assignee_id WHERE (e.department_id = ? OR e.id IN (SELECT employee_id FROM employee_departments WHERE department_id = ?)) AND s.decision = 'approved' AND date(s.decided_at) BETWEEN ? AND ?`, d.id, d.id, from, to).n,
            reports: get('SELECT COUNT(*) AS n FROM work_reports WHERE department_id = ? AND date BETWEEN ? AND ?', d.id, from, to).n,
            attendance_rate: sched ? Math.min(100, pct(att, sched)) : null
          };
        }),
        notes: METRIC_DEFINITIONS
      };
    }
    case 'task_completion':
      return {
        columns: [C('code', 'Task ID'), C('title', 'Task'), C('project', 'Project'), C('department', 'Department'), C('assignees', 'Assignees'), C('priority', 'Priority'), C('deadline', 'Deadline'), C('completed', 'Completed on'), C('on_time', 'On time')],
        rows: all(`SELECT t.code, t.title, p.name AS project, d.name AS department, t.priority, t.deadline, date(t.completed_at) AS completed,
                   CASE WHEN t.deadline IS NULL OR date(t.completed_at) <= t.deadline THEN 'Yes' ELSE 'No' END AS on_time,
                   (SELECT GROUP_CONCAT(e.full_name, ', ') FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id WHERE ta.task_id = t.id) AS assignees
                   FROM tasks t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN departments d ON d.id = t.department_id
                   WHERE t.status = 'completed' AND date(t.completed_at) BETWEEN ? AND ? AND ${ts.sql} ORDER BY t.completed_at DESC`, from, to, ...ts.params)
      };
    case 'overdue_tasks':
      return {
        columns: [C('code', 'Task ID'), C('title', 'Task'), C('project', 'Project'), C('assignees', 'Assignees'), C('priority', 'Priority'), C('status', 'Status'), C('deadline', 'Deadline'), C('days_overdue', 'Days overdue')],
        rows: all(`SELECT t.code, t.title, p.name AS project, t.priority, t.status, t.deadline, CAST(julianday(?) - julianday(t.deadline) AS INTEGER) AS days_overdue,
                   (SELECT GROUP_CONCAT(e.full_name, ', ') FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id WHERE ta.task_id = t.id) AS assignees
                   FROM tasks t LEFT JOIN projects p ON p.id = t.project_id WHERE t.status != 'completed' AND t.deadline < ? AND ${ts.sql} ORDER BY t.deadline`, t0, t0, ...ts.params)
      };
    case 'video_production':
    case 'graphic_design': {
      const kind = type === 'video_production' ? 'video' : 'design';
      return {
        columns: [C('code', 'ID'), C('title', 'Title'), C('client', 'Client'), C('project', 'Project'), C('category', kind === 'video' ? 'Video type' : 'Category'), C('assignee', kind === 'video' ? 'Editor' : 'Designer'), C('assigned_date', 'Assigned'), C('deadline', 'Deadline'), C('production_status', 'Production status'), C('approval_status', 'Approval status'), C('revision', 'Revision #'), C('delivery_date', 'Delivered'), C('preview_url', 'Preview link'), C('final_url', 'Final link')],
        rows: all(`SELECT cr.code, cr.title, c.company_name AS client, p.name AS project, cr.category, e.full_name AS assignee, cr.assigned_date, cr.deadline, cr.production_status, cr.approval_status, cr.revision, cr.delivery_date, cr.preview_url, cr.final_url
                   FROM creatives cr LEFT JOIN clients c ON c.id = cr.client_id LEFT JOIN projects p ON p.id = cr.project_id LEFT JOIN employees e ON e.id = cr.assignee_id
                   WHERE cr.kind = ? AND (cr.assigned_date BETWEEN ? AND ? OR date(cr.updated_at) BETWEEN ? AND ?) AND ${cs.sql} ORDER BY cr.deadline`, kind, from, to, from, to, ...cs.params)
      };
    }
    case 'video_approvals':
      return {
        columns: [C('code', 'Video ID'), C('title', 'Title'), C('editor', 'Editor'), C('revision', 'Revision'), C('submitted_at', 'Submitted'), C('decision', 'Decision'), C('decided_by', 'Reviewer'), C('decided_at', 'Decided'), C('feedback', 'Feedback')],
        rows: all(`SELECT cr.code, cr.title, e.full_name AS editor, s.revision, s.submitted_at, COALESCE(s.decision, 'pending') AS decision, de.full_name AS decided_by, s.decided_at, s.feedback
                   FROM creative_submissions s JOIN creatives cr ON cr.id = s.creative_id LEFT JOIN employees e ON e.id = cr.assignee_id
                   LEFT JOIN users du ON du.id = s.decided_by LEFT JOIN employees de ON de.id = du.employee_id
                   WHERE cr.kind = 'video' AND date(s.submitted_at) BETWEEN ? AND ? AND ${cs.sql} ORDER BY s.submitted_at DESC`, from, to, ...cs.params)
      };
    case 'attendance': {
      const s = getSettings();
      const emps = all(`SELECT e.id, e.full_name, d.name AS department FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.status != 'inactive' AND ${es.sql} ORDER BY e.full_name`, ...es.params);
      const rows = emps.map(e => {
        const recs = new Map(all('SELECT date, status, minutes FROM attendance WHERE employee_id = ? AND date BETWEEN ? AND ?', e.id, from, to).map(x => [x.date, x]));
        const c = { present: 0, late: 0, half_day: 0, absent: 0, on_leave: 0, weekend: 0 };
        let minutes = 0;
        for (let d = from; d <= (to > t0 ? t0 : to); d = addDays(d, 1)) {
          const rec = recs.get(d);
          const st = effectiveStatus(e.id, d, rec, s);
          if (st in c) c[st]++;
          minutes += rec?.minutes || 0;
        }
        const sched = workingDays(from, to) - c.on_leave;
        return { employee: e.full_name, department: e.department, ...c, hours: Math.round(minutes / 6) / 10, attendance_rate: sched > 0 ? Math.min(100, pct(c.present + c.late + c.half_day, sched)) : null };
      });
      return { columns: [C('employee', 'Employee'), C('department', 'Department'), C('present', 'Present'), C('late', 'Late'), C('half_day', 'Half day'), C('absent', 'Absent'), C('on_leave', 'On leave'), C('weekend', 'Weekend'), C('hours', 'Hours'), C('attendance_rate', 'Attendance %')], rows };
    }
    case 'driver_trips': {
      const sc = empScope(actor, 't.driver_id');
      return {
        columns: [C('code', 'Trip ID'), C('date', 'Date'), C('driver', 'Driver'), C('vehicle', 'Vehicle'), C('pickup', 'Pickup'), C('destination', 'Destination'), C('purpose', 'Purpose'), C('departure_time', 'Departure'), C('arrival_time', 'Arrival'), C('distance_km', 'Distance (km)'), C('fuel_expense', `Fuel (${getSettings().currency})`), C('status', 'Status')],
        rows: all(`SELECT t.code, t.date, e.full_name AS driver, v.name || ' (' || v.plate || ')' AS vehicle, t.pickup, t.destination, t.purpose, t.departure_time, t.arrival_time, t.distance_km, t.fuel_expense, t.status
                   FROM trips t LEFT JOIN employees e ON e.id = t.driver_id LEFT JOIN vehicles v ON v.id = t.vehicle_id WHERE t.date BETWEEN ? AND ? AND ${sc.sql} ORDER BY t.date DESC`, from, to, ...sc.params)
      };
    }
    case 'project_progress':
      return {
        columns: [C('code', 'Project ID'), C('name', 'Project'), C('client', 'Client'), C('department', 'Department'), C('manager', 'Project manager'), C('status', 'Status'), C('priority', 'Priority'), C('start_date', 'Start'), C('deadline', 'Deadline'), C('progress', 'Progress %'), C('tasks', 'Tasks'), C('tasks_done', 'Tasks done'), C('overdue', 'Overdue tasks')],
        rows: all(`SELECT p.code, p.name, c.company_name AS client, d.name AS department, e.full_name AS manager, p.status, p.priority, p.start_date, p.deadline, p.progress,
                   (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS tasks, (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'completed') AS tasks_done,
                   (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status != 'completed' AND t.deadline < ?) AS overdue
                   FROM projects p LEFT JOIN clients c ON c.id = p.client_id LEFT JOIN departments d ON d.id = p.department_id LEFT JOIN employees e ON e.id = p.manager_id
                   WHERE ${ps.sql} AND (p.status IN ('planning','active','on_hold') OR date(p.updated_at) BETWEEN ? AND ?) ORDER BY p.deadline NULLS LAST`, t0, ...ps.params, from, to)
      };
    default:
      throw bad('Unknown report.');
  }
}

export default function (r) {
  r.get('/api/dashboard', (ctx) => {
    if (!ctx.actor.isLead) throw forbidden('The executive dashboard is for managers. Use My Workspace.');
    return dashboard(ctx.actor);
  });

  r.get('/api/workspace', (ctx) => {
    const me = ctx.actor.employeeId;
    if (!me) return { linked: false };
    const t0 = today();
    const tasks = all(`SELECT t.id, t.code, t.title, t.status, t.priority, t.deadline, t.progress, p.name AS project_name, (t.deadline < ?) AS is_overdue
        FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id LEFT JOIN projects p ON p.id = t.project_id
        WHERE ta.employee_id = ? AND t.status != 'completed' ORDER BY t.deadline NULLS LAST, CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`, t0, me)
      .map(t => ({ ...t, is_overdue: !!t.is_overdue }));
    const { from, to } = defaultRange(null);
    return {
      linked: true,
      today: t0,
      tasks,
      creatives: all(`SELECT id, kind, code, title, production_status, approval_status, deadline, revision, feedback FROM creatives WHERE assignee_id = ? AND production_status != 'delivered' ORDER BY deadline NULLS LAST`, me),
      reports: all(`SELECT w.id, w.date, w.description, w.hours, w.status, w.feedback, p.name AS project_name FROM work_reports w LEFT JOIN projects p ON p.id = w.project_id WHERE w.employee_id = ? ORDER BY w.date DESC, w.id DESC LIMIT 10`, me),
      reportedToday: get('SELECT COUNT(*) AS n FROM work_reports WHERE employee_id = ? AND date = ?', me, t0).n,
      trips: all(`SELECT t.id, t.code, t.date, t.pickup, t.destination, t.status, t.departure_time, v.name AS vehicle_name FROM trips t LEFT JOIN vehicles v ON v.id = t.vehicle_id
                  WHERE t.driver_id = ? AND (t.status IN ('scheduled','in_progress') OR t.date = ?) ORDER BY t.date, t.departure_time`, me, t0),
      leave: leaveBalance(me),
      metrics: employeeMetrics(me, from, to),
      metricDefinitions: METRIC_DEFINITIONS,
      notifications: all('SELECT id, type, title, body, link, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 6', ctx.actor.id)
    };
  });

  r.get('/api/analytics/departments', (ctx) => {
    ctx.actor.require('analytics.team');
    const { from, to } = defaultRange(ctx.query);
    const dept = runReport(ctx.actor, 'department_performance', from, to);
    const people = runReport(ctx.actor, 'employee_performance', from, to);
    return { from, to, departments: dept.rows, employees: people.rows, definitions: METRIC_DEFINITIONS };
  });

  r.get('/api/analytics/reports', (ctx) => Object.entries(REPORTS).filter(([, v]) => !v.perm || ctx.actor.can(v.perm)).map(([key, v]) => ({ key, title: v.title })));

  r.get('/api/analytics/reports/:type', (ctx) => {
    const type = ctx.params.type;
    const meta = REPORTS[type];
    if (!meta) throw bad('Unknown report.');
    if (meta.perm) ctx.actor.require(meta.perm);
    const { from, to } = defaultRange(ctx.query);
    const rep = runReport(ctx.actor, type, from, to);
    const format = ctx.query.get('format') || 'json';
    const fname = `${type}_${from}_to_${to}`;
    if (format === 'csv') return { __file: true, type: 'text/csv; charset=utf-8', name: fname + '.csv', buffer: Buffer.from(toCsv(rep.columns, rep.rows), 'utf8') };
    if (format === 'xlsx') return { __file: true, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', name: fname + '.xlsx', buffer: toXlsx(meta.title, rep.columns, rep.rows) };
    return { title: meta.title, from, to, ...rep };
  });
}
