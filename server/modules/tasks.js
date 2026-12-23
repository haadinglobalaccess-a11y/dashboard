import { all, get, run, insert, update, nextCode, tx, today } from '../db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { validate, pageParams, sortClause } from '../lib/validate.js';
import { audit, diff, history } from '../lib/audit.js';
import { managesEmployee, managesDepartment, managersOfEmployee, userIdForEmployee } from '../lib/rbac.js';
import { notify } from '../lib/notify.js';
import { recomputeProjectProgress } from './projects.js';

export const TASK_STATUSES = ['not_started', 'in_progress', 'under_review', 'completed', 'on_hold', 'blocked'];
const EMPLOYEE_STATUSES = ['not_started', 'in_progress', 'under_review', 'on_hold', 'blocked'];
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

const schema = {
  title: { type: 'string', required: true, max: 200 },
  description: { type: 'text', max: 10000 },
  project_id: { type: 'id', label: 'Project' },
  client_id: { type: 'id', label: 'Client' },
  department_id: { type: 'id', label: 'Department' },
  priority: { type: 'enum', values: PRIORITIES },
  status: { type: 'enum', values: TASK_STATUSES },
  start_date: { type: 'date', label: 'Start date' },
  deadline: { type: 'date' },
  progress: { type: 'int', min: 0, max: 100, keepIfBlank: true },
  assignee_ids: { type: 'ids', label: 'Assignees' }
};

export function taskScope(actor, alias = 't') {
  if (actor.isAdmin) return { sql: '1=1', params: [] };
  const me = actor.employeeId ?? -1;
  const mine = `${alias}.id IN (SELECT task_id FROM task_assignees WHERE employee_id = ?)`;
  if (actor.isLead) {
    const m = actor.deptIds.map(() => '?').join(',') || 'NULL';
    return {
      sql: `(${mine} OR ${alias}.created_by = ? OR ${alias}.department_id IN (${m}) OR ${alias}.id IN (SELECT ta.task_id FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id WHERE e.department_id IN (${m}))
            OR ${alias}.id IN (SELECT ta.task_id FROM task_assignees ta JOIN employee_departments ed ON ed.employee_id = ta.employee_id WHERE ed.department_id IN (${m})))`,
      params: [me, actor.id, ...actor.deptIds, ...actor.deptIds, ...actor.deptIds]
    };
  }
  return { sql: mine, params: [me] };
}

const SELECT = `SELECT t.*, p.name AS project_name, c.company_name AS client_name, d.name AS department_name,
  (t.status != 'completed' AND t.deadline IS NOT NULL AND t.deadline < ?) AS is_overdue,
  (SELECT COUNT(*) FROM comments cm WHERE cm.entity = 'task' AND cm.entity_id = t.id) AS comment_count
  FROM tasks t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN clients c ON c.id = t.client_id LEFT JOIN departments d ON d.id = t.department_id`;

function withAssignees(rows) {
  if (!rows.length) return rows;
  const ids = rows.map(r => r.id);
  const as = all(`SELECT ta.task_id, e.id, e.full_name, e.photo_url FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id
                  WHERE ta.task_id IN (${ids.map(() => '?').join(',')}) ORDER BY e.full_name`, ...ids);
  const map = new Map(ids.map(i => [i, []]));
  for (const a of as) map.get(a.task_id).push({ id: a.id, full_name: a.full_name, photo_url: a.photo_url });
  return rows.map(r => ({ ...r, is_overdue: !!r.is_overdue, assignees: map.get(r.id) }));
}

export function loadTask(id) {
  const t = get(`${SELECT} WHERE t.id = ?`, today(), id);
  return t ? withAssignees([t])[0] : null;
}

function canManageTask(actor, t) {
  if (!actor.can('tasks.manage')) return false;
  if (actor.isAdmin || t.created_by === actor.id) return true;
  if (t.department_id && managesDepartment(actor, t.department_id)) return true;
  return t.assignees.some(a => managesEmployee(actor, a.id));
}
const isAssignee = (actor, t) => t.assignees.some(a => a.id === actor.employeeId);

function assertAssignable(actor, ids) {
  for (const id of ids || []) {
    const e = get('SELECT id, status FROM employees WHERE id = ?', id);
    if (!e) throw bad('Assignee not found.');
    if (e.status === 'inactive') throw bad('Cannot assign work to an inactive employee.');
    if (!managesEmployee(actor, id) && id !== actor.employeeId) throw forbidden('You can only assign tasks to people in departments you manage.');
  }
}

export function participants(task) {
  const ids = new Set(task.assignees.map(a => userIdForEmployee(a.id)).filter(Boolean));
  if (task.created_by) ids.add(task.created_by);
  return [...ids];
}

export default function (r) {
  r.get('/api/tasks', (ctx) => {
    const q = ctx.query;
    const { size, offset, page } = pageParams(q);
    const sc = taskScope(ctx.actor);
    const where = [sc.sql], params = [...sc.params];
    const t0 = today();
    if (q.get('q')) { where.push('(t.title LIKE ? OR t.code LIKE ? OR t.description LIKE ?)'); const s = `%${q.get('q')}%`; params.push(s, s, s); }
    const st = q.get('status');
    if (st === 'overdue') { where.push("t.status != 'completed' AND t.deadline < ?"); params.push(t0); }
    else if (st === 'open') where.push("t.status != 'completed'");
    else if (st) { where.push('t.status IN (' + st.split(',').map(() => '?').join(',') + ')'); params.push(...st.split(',')); }
    if (q.get('priority')) { where.push('t.priority = ?'); params.push(q.get('priority')); }
    for (const f of ['project_id', 'client_id', 'department_id']) if (q.get(f)) { where.push(`t.${f} = ?`); params.push(+q.get(f)); }
    if (q.get('assignee_id')) { where.push('t.id IN (SELECT task_id FROM task_assignees WHERE employee_id = ?)'); params.push(+q.get('assignee_id')); }
    if (q.get('mine') === '1') { where.push('t.id IN (SELECT task_id FROM task_assignees WHERE employee_id = ?)'); params.push(ctx.actor.employeeId ?? -1); }
    if (q.get('from')) { where.push('t.deadline >= ?'); params.push(q.get('from')); }
    if (q.get('to')) { where.push('t.deadline <= ?'); params.push(q.get('to')); }
    const w = where.join(' AND ');
    const total = get(`SELECT COUNT(*) AS n FROM tasks t WHERE ${w}`, ...params).n;
    const order = sortClause(q, {
      title: 't.title', deadline: 't.deadline', status: 't.status', created: 't.created_at', code: 't.id',
      priority: "CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END"
    }, "(t.status = 'completed'), t.deadline NULLS LAST, t.id DESC");
    const rows = all(`${SELECT} WHERE ${w} ${order} LIMIT ? OFFSET ?`, t0, ...params, size, offset);
    const counts = all(`SELECT t.status, COUNT(*) AS n FROM tasks t WHERE ${sc.sql} GROUP BY t.status`, ...sc.params);
    return { rows: withAssignees(rows), total, page, pageSize: size, counts };
  });

  r.get('/api/tasks/:id', (ctx) => {
    const id = +ctx.params.id;
    const sc = taskScope(ctx.actor);
    if (!get(`SELECT t.id FROM tasks t WHERE t.id = ? AND ${sc.sql}`, id, ...sc.params)) throw notFound('Task not found.');
    const t = loadTask(id);
    t._canManage = canManageTask(ctx.actor, t);
    t._isAssignee = isAssignee(ctx.actor, t);
    return {
      task: t,
      comments: all(`SELECT cm.id, cm.body, cm.created_at, cm.user_id, e.full_name AS author, e.photo_url, u.email FROM comments cm
                     LEFT JOIN users u ON u.id = cm.user_id LEFT JOIN employees e ON e.id = u.employee_id
                     WHERE cm.entity = 'task' AND cm.entity_id = ? ORDER BY cm.id`, id),
      attachments: all("SELECT id, kind, label, url, mime, size, created_at FROM attachments WHERE entity = 'task' AND entity_id = ? ORDER BY id DESC", id),
      history: history('task', id)
    };
  });

  r.post('/api/tasks', async (ctx) => {
    ctx.actor.require('tasks.manage');
    const data = validate(schema, await ctx.body());
    const { assignee_ids, ...fields } = data;
    assertAssignable(ctx.actor, assignee_ids);
    if (fields.project_id) {
      const p = get('SELECT client_id, department_id FROM projects WHERE id = ?', fields.project_id);
      if (!p) throw bad('Project not found.');
      fields.client_id = fields.client_id ?? p.client_id;
      fields.department_id = fields.department_id ?? p.department_id;
    }
    if (!fields.department_id && assignee_ids?.length) fields.department_id = get('SELECT department_id FROM employees WHERE id = ?', assignee_ids[0]).department_id;
    if (fields.department_id && !managesDepartment(ctx.actor, fields.department_id) && !(assignee_ids || []).every(a => managesEmployee(ctx.actor, a))) {
      throw forbidden('You can only create tasks for departments you manage.');
    }
    if (fields.start_date && fields.deadline && fields.deadline < fields.start_date) throw bad('Deadline must be on or after the start date.');
    const status = fields.status || 'not_started';
    const id = tx(() => {
      const tid = insert('tasks', { ...fields, status, priority: fields.priority || 'medium', progress: status === 'completed' ? 100 : (fields.progress ?? 0), completed_at: status === 'completed' ? new Date().toISOString() : null, code: nextCode('TSK'), created_by: ctx.actor.id });
      for (const a of assignee_ids || []) run('INSERT INTO task_assignees (task_id, employee_id) VALUES (?, ?)', tid, a);
      return tid;
    });
    recomputeProjectProgress(fields.project_id);
    audit(ctx, 'task.created', 'task', id, `Created task "${data.title}"`);
    const t = loadTask(id);
    notify(t.assignees.map(a => userIdForEmployee(a.id)), {
      type: 'task.assigned', title: `New task: ${t.title}`, body: `${t.priority.toUpperCase()} priority${t.deadline ? ` · due ${t.deadline}` : ''}`,
      link: `/tasks/${id}`, dedupe: `task:${id}:assigned`, excludeUserId: ctx.actor.id
    });
    return t;
  });

  r.patch('/api/tasks/:id', async (ctx) => {
    const id = +ctx.params.id;
    const before = loadTask(id);
    if (!before) throw notFound('Task not found.');
    const manage = canManageTask(ctx.actor, before);
    const assignee = isAssignee(ctx.actor, before);
    if (!manage && !assignee) throw forbidden();
    const raw = await ctx.body();
    let data = validate(schema, raw, { partial: true });
    if (!manage) {
      // Assignees may only move their own work forward; managers review & complete.
      const allowed = {};
      if ('status' in data) {
        if (!EMPLOYEE_STATUSES.includes(data.status)) throw forbidden('Submit the task for review — your manager marks it completed.');
        allowed.status = data.status;
      }
      if ('progress' in data) allowed.progress = data.progress;
      if (Object.keys(data).some(k => !['status', 'progress'].includes(k))) throw forbidden('Only a manager can change task details.');
      data = allowed;
    }
    const { assignee_ids, ...fields } = data;
    if (assignee_ids) assertAssignable(ctx.actor, assignee_ids.filter(a => !before.assignees.some(b => b.id === a)));
    if (fields.status === 'completed' && before.status !== 'completed') { fields.completed_at = new Date().toISOString(); fields.progress = 100; }
    if (fields.status && fields.status !== 'completed' && before.status === 'completed') fields.completed_at = null;
    const sd = fields.start_date ?? before.start_date, dl = fields.deadline ?? before.deadline;
    if (sd && dl && dl < sd) throw bad('Deadline must be on or after the start date.');
    tx(() => {
      update('tasks', id, fields);
      if (assignee_ids) {
        run('DELETE FROM task_assignees WHERE task_id = ?', id);
        for (const a of assignee_ids) run('INSERT INTO task_assignees (task_id, employee_id) VALUES (?, ?)', id, a);
      }
    });
    recomputeProjectProgress(before.project_id);
    if (fields.project_id && fields.project_id !== before.project_id) recomputeProjectProgress(fields.project_id);
    const changes = diff(before, fields);
    if (assignee_ids) changes.assignees = { from: before.assignees.map(a => a.full_name), to: assignee_ids.length };
    audit(ctx, 'task.updated', 'task', id, fields.status && fields.status !== before.status ? `Status → ${fields.status.replace('_', ' ')}` : 'Updated task', changes);

    const after = loadTask(id);
    const ver = get("SELECT COUNT(*) AS n FROM audit_logs WHERE entity = 'task' AND entity_id = ?", id).n;
    if (assignee_ids) {
      const newOnes = assignee_ids.filter(a => !before.assignees.some(b => b.id === a)).map(userIdForEmployee);
      notify(newOnes, { type: 'task.assigned', title: `New task: ${after.title}`, link: `/tasks/${id}`, dedupe: `task:${id}:assigned`, excludeUserId: ctx.actor.id });
    }
    if (fields.status === 'under_review' && before.status !== 'under_review') {
      const mgrs = new Set(after.assignees.flatMap(a => managersOfEmployee(a.id)));
      if (after.created_by) mgrs.add(after.created_by);
      notify([...mgrs], { type: 'approval.requested', title: `Review requested: ${after.title}`, body: `${ctx.actor.employee?.full_name || ctx.actor.email} submitted this task for review.`, link: `/tasks/${id}`, dedupe: `task:${id}:review:${ver}`, excludeUserId: ctx.actor.id });
    }
    if (fields.status === 'completed' && before.status !== 'completed') {
      notify(participants(after), { type: 'work.approved', title: `Task completed: ${after.title}`, link: `/tasks/${id}`, dedupe: `task:${id}:completed:${ver}`, excludeUserId: ctx.actor.id });
    }
    if (before.status === 'under_review' && fields.status && ['in_progress', 'not_started', 'blocked'].includes(fields.status) && manage) {
      notify(after.assignees.map(a => userIdForEmployee(a.id)), { type: 'revision.requested', title: `Changes requested: ${after.title}`, link: `/tasks/${id}`, dedupe: `task:${id}:revise:${ver}`, excludeUserId: ctx.actor.id });
    }
    return after;
  });

  r.delete('/api/tasks/:id', (ctx) => {
    const id = +ctx.params.id;
    const t = loadTask(id);
    if (!t) throw notFound();
    if (!canManageTask(ctx.actor, t)) throw forbidden();
    run('DELETE FROM tasks WHERE id = ?', id);
    run("DELETE FROM comments WHERE entity = 'task' AND entity_id = ?", id);
    recomputeProjectProgress(t.project_id);
    audit(ctx, 'task.deleted', 'task', id, `Deleted task "${t.title}"`);
    return { ok: true };
  });

  r.post('/api/tasks/bulk', async (ctx) => {
    ctx.actor.require('tasks.manage');
    const data = validate({ ids: { type: 'ids', required: true }, status: { type: 'enum', values: TASK_STATUSES }, priority: { type: 'enum', values: PRIORITIES }, action: { type: 'enum', values: ['update', 'delete'] } }, await ctx.body());
    let changed = 0;
    const projects = new Set();
    for (const id of data.ids) {
      const t = loadTask(id);
      if (!t || !canManageTask(ctx.actor, t)) continue;
      projects.add(t.project_id);
      if (data.action === 'delete') { run('DELETE FROM tasks WHERE id = ?', id); audit(ctx, 'task.deleted', 'task', id, `Deleted task "${t.title}" (bulk)`); }
      else {
        const f = {};
        if (data.status) { f.status = data.status; if (data.status === 'completed' && t.status !== 'completed') { f.completed_at = new Date().toISOString(); f.progress = 100; } }
        if (data.priority) f.priority = data.priority;
        update('tasks', id, f);
        audit(ctx, 'task.updated', 'task', id, 'Bulk update', diff(t, f));
      }
      changed++;
    }
    projects.forEach(recomputeProjectProgress);
    return { changed };
  });

  r.post('/api/tasks/:id/comments', async (ctx) => {
    const id = +ctx.params.id;
    const sc = taskScope(ctx.actor);
    if (!get(`SELECT t.id FROM tasks t WHERE t.id = ? AND ${sc.sql}`, id, ...sc.params)) throw notFound('Task not found.');
    const { body } = validate({ body: { type: 'text', required: true, max: 4000, label: 'Comment' } }, await ctx.body());
    const cid = insert('comments', { entity: 'task', entity_id: id, user_id: ctx.actor.id, body });
    const t = loadTask(id);
    const recipients = new Set(participants(t));
    for (const c of all("SELECT DISTINCT user_id FROM comments WHERE entity = 'task' AND entity_id = ?", id)) recipients.add(c.user_id);
    notify([...recipients], { type: 'task.comment', title: `New comment on ${t.title}`, body: body.slice(0, 140), link: `/tasks/${id}`, dedupe: `task:${id}:comment:${cid}`, excludeUserId: ctx.actor.id });
    audit(ctx, 'task.commented', 'task', id, 'Added a comment');
    return get('SELECT * FROM comments WHERE id = ?', cid);
  });
}
