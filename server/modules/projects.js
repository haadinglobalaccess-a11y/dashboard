import { all, get, run, insert, update, nextCode, tx } from '../db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { validate, pageParams, sortClause } from '../lib/validate.js';
import { audit, diff, history } from '../lib/audit.js';
import { managesDepartment, userIdForEmployee } from '../lib/rbac.js';
import { notify } from '../lib/notify.js';

export const PROJECT_STATUSES = ['planning', 'active', 'on_hold', 'completed', 'cancelled'];
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

const schema = {
  name: { type: 'string', required: true, max: 150 },
  client_id: { type: 'id', label: 'Client' },
  description: { type: 'text', max: 5000 },
  department_id: { type: 'id', required: true, label: 'Department' },
  manager_id: { type: 'id', label: 'Project manager' },
  member_ids: { type: 'ids', label: 'Assigned employees' },
  start_date: { type: 'date', label: 'Start date' },
  deadline: { type: 'date' },
  priority: { type: 'enum', values: PRIORITIES },
  status: { type: 'enum', values: PROJECT_STATUSES },
  progress: { type: 'int', min: 0, max: 100, keepIfBlank: true },
  progress_mode: { type: 'enum', values: ['auto', 'manual'], label: 'Progress mode' },
  drive_url: { type: 'url', label: 'Google Drive folder' }
};

export function projectScope(actor, alias = 'p') {
  if (actor.isAdmin) return { sql: '1=1', params: [] };
  const me = actor.employeeId ?? -1;
  const mine = `(${alias}.manager_id = ? OR ${alias}.id IN (SELECT project_id FROM project_members WHERE employee_id = ?) OR ${alias}.id IN (SELECT t.project_id FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = ?))`;
  if (actor.isLead) {
    const marks = actor.deptIds.map(() => '?').join(',') || 'NULL';
    return { sql: `(${alias}.department_id IN (${marks}) OR ${mine})`, params: [...actor.deptIds, me, me, me] };
  }
  return { sql: mine, params: [me, me, me] };
}

export function canManageProject(actor, p) {
  if (!actor.can('projects.manage')) return false;
  if (actor.isAdmin) return true;
  return managesDepartment(actor, p.department_id) || (p.manager_id && p.manager_id === actor.employeeId);
}

export function recomputeProjectProgress(projectId) {
  if (!projectId) return;
  const p = get('SELECT progress_mode FROM projects WHERE id = ?', projectId);
  if (!p || p.progress_mode !== 'auto') return;
  const t = get("SELECT COUNT(*) AS n, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS done FROM tasks WHERE project_id = ?", projectId);
  const c = get("SELECT COUNT(*) AS n, SUM(CASE WHEN production_status IN ('approved','delivered') THEN 1 ELSE 0 END) AS done FROM creatives WHERE project_id = ?", projectId);
  const n = (t.n || 0) + (c.n || 0);
  const done = (t.done || 0) + (c.done || 0);
  run("UPDATE projects SET progress = ?, updated_at = datetime('now') WHERE id = ?", n ? Math.round((done / n) * 100) : 0, projectId);
}

function memberUserIds(projectId) {
  return all('SELECT employee_id FROM project_members WHERE project_id = ?', projectId).map(r => userIdForEmployee(r.employee_id)).filter(Boolean);
}

function loadProject(id) {
  const p = get(`SELECT p.*, c.company_name AS client_name, d.name AS department_name, e.full_name AS manager_name FROM projects p
    LEFT JOIN clients c ON c.id = p.client_id LEFT JOIN departments d ON d.id = p.department_id LEFT JOIN employees e ON e.id = p.manager_id WHERE p.id = ?`, id);
  if (p) p.members = all(`SELECT e.id, e.full_name, e.photo_url, e.designation FROM project_members pm JOIN employees e ON e.id = pm.employee_id WHERE pm.project_id = ? ORDER BY e.full_name`, id);
  return p;
}

export default function (r) {
  r.get('/api/projects', (ctx) => {
    const q = ctx.query;
    const { size, offset, page } = pageParams(q);
    const sc = projectScope(ctx.actor);
    const where = [sc.sql], params = [...sc.params];
    if (q.get('q')) { where.push('(p.name LIKE ? OR p.code LIKE ? OR c.company_name LIKE ?)'); const s = `%${q.get('q')}%`; params.push(s, s, s); }
    for (const f of ['status', 'priority']) if (q.get(f)) { where.push(`p.${f} = ?`); params.push(q.get(f)); }
    for (const f of ['client_id', 'department_id', 'manager_id']) if (q.get(f)) { where.push(`p.${f} = ?`); params.push(+q.get(f)); }
    if (q.get('active') === '1') where.push("p.status IN ('planning','active','on_hold')");
    const w = where.join(' AND ');
    const total = get(`SELECT COUNT(*) AS n FROM projects p LEFT JOIN clients c ON c.id = p.client_id WHERE ${w}`, ...params).n;
    const order = sortClause(q, { name: 'p.name', deadline: 'p.deadline', progress: 'p.progress', status: 'p.status', priority: "CASE p.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END" }, "(p.status IN ('completed','cancelled')), p.deadline NULLS LAST");
    const rows = all(`SELECT p.*, c.company_name AS client_name, d.name AS department_name, e.full_name AS manager_name,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status != 'completed' AND t.deadline < date('now')) AS overdue_count
        FROM projects p LEFT JOIN clients c ON c.id = p.client_id LEFT JOIN departments d ON d.id = p.department_id LEFT JOIN employees e ON e.id = p.manager_id
        WHERE ${w} ${order} LIMIT ? OFFSET ?`, ...params, size, offset);
    return { rows, total, page, pageSize: size };
  });

  r.get('/api/projects/:id', (ctx) => {
    const id = +ctx.params.id;
    const sc = projectScope(ctx.actor);
    if (!get(`SELECT p.id FROM projects p WHERE p.id = ? AND ${sc.sql}`, id, ...sc.params)) throw notFound('Project not found.');
    const p = loadProject(id);
    p._canEdit = canManageProject(ctx.actor, p);
    const seeAll = p._canEdit || ctx.actor.isLead || p.manager_id === ctx.actor.employeeId;
    const me = Number(ctx.actor.employeeId ?? -1);
    return {
      project: p,
      tasks: all(`SELECT t.id, t.code, t.title, t.status, t.priority, t.deadline, t.progress,
                  (SELECT GROUP_CONCAT(e.full_name, ', ') FROM task_assignees ta JOIN employees e ON e.id = ta.employee_id WHERE ta.task_id = t.id) AS assignees
                  FROM tasks t WHERE t.project_id = ? ${seeAll ? '' : `AND t.id IN (SELECT task_id FROM task_assignees WHERE employee_id = ${me})`}
                  ORDER BY (t.status = 'completed'), t.deadline NULLS LAST`, id),
      creatives: all(`SELECT cr.id, cr.kind, cr.code, cr.title, cr.production_status, cr.approval_status, cr.deadline, cr.revision, e.full_name AS assignee_name
                      FROM creatives cr LEFT JOIN employees e ON e.id = cr.assignee_id WHERE cr.project_id = ? ${seeAll ? '' : `AND cr.assignee_id = ${me}`} ORDER BY cr.deadline NULLS LAST`, id),
      attachments: all('SELECT id, kind, label, url, mime, size, created_at FROM attachments WHERE entity = ? AND entity_id = ? ORDER BY id DESC', 'project', id),
      history: history('project', id, 40)
    };
  });

  r.post('/api/projects', async (ctx) => {
    ctx.actor.require('projects.manage');
    const data = validate(schema, await ctx.body());
    if (!managesDepartment(ctx.actor, data.department_id)) throw forbidden('You can only create projects for departments you manage.');
    if (data.client_id && !get('SELECT id FROM clients WHERE id = ?', data.client_id)) throw bad('Client not found.');
    if (data.start_date && data.deadline && data.deadline < data.start_date) throw bad('Deadline must be after the start date.');
    const { member_ids, ...fields } = data;
    const id = tx(() => {
      const pid = insert('projects', { ...fields, code: nextCode('PRJ'), priority: fields.priority || 'medium', status: fields.status || 'planning', progress: fields.progress ?? 0, progress_mode: fields.progress_mode || 'auto', created_by: ctx.actor.id });
      for (const m of member_ids || []) run('INSERT OR IGNORE INTO project_members (project_id, employee_id) VALUES (?, ?)', pid, m);
      return pid;
    });
    audit(ctx, 'project.created', 'project', id, `Created project ${data.name}`);
    notify(memberUserIds(id), { type: 'project.assigned', title: `You were added to project ${data.name}`, link: `/projects/${id}`, dedupe: `project:${id}:added`, excludeUserId: ctx.actor.id });
    return loadProject(id);
  });

  r.patch('/api/projects/:id', async (ctx) => {
    const id = +ctx.params.id;
    const before = loadProject(id);
    if (!before) throw notFound('Project not found.');
    if (!canManageProject(ctx.actor, before)) throw forbidden();
    const data = validate(schema, await ctx.body(), { partial: true });
    if (data.department_id && !managesDepartment(ctx.actor, data.department_id)) throw forbidden('You can only move projects into departments you manage.');
    const { member_ids, ...fields } = data;
    const sd = fields.start_date ?? before.start_date, dl = fields.deadline ?? before.deadline;
    if (sd && dl && dl < sd) throw bad('Deadline must be after the start date.');
    const oldMembers = new Set(before.members.map(m => m.id));
    tx(() => {
      update('projects', id, fields);
      if (member_ids) {
        run('DELETE FROM project_members WHERE project_id = ?', id);
        for (const m of member_ids) run('INSERT OR IGNORE INTO project_members (project_id, employee_id) VALUES (?, ?)', id, m);
      }
    });
    if (fields.progress_mode === 'auto') recomputeProjectProgress(id);
    const changes = diff(before, fields);
    audit(ctx, 'project.updated', 'project', id, `Updated project ${before.name}`, changes);
    const newbies = (member_ids || []).filter(m => !oldMembers.has(m)).map(userIdForEmployee);
    notify(newbies, { type: 'project.assigned', title: `You were added to project ${before.name}`, link: `/projects/${id}`, dedupe: `project:${id}:added`, excludeUserId: ctx.actor.id });
    if (Object.keys(changes).some(k => ['status', 'deadline', 'priority', 'name'].includes(k))) {
      const ver = get("SELECT COUNT(*) AS n FROM audit_logs WHERE entity = 'project' AND entity_id = ?", id).n;
      notify(memberUserIds(id), { type: 'project.updated', title: `Project updated: ${fields.name || before.name}`, body: Object.keys(changes).join(', ') + ' changed', link: `/projects/${id}`, dedupe: `project:${id}:update:${ver}`, excludeUserId: ctx.actor.id });
    }
    return loadProject(id);
  });

  r.delete('/api/projects/:id', (ctx) => {
    const id = +ctx.params.id;
    const p = loadProject(id);
    if (!p) throw notFound();
    if (!canManageProject(ctx.actor, p)) throw forbidden();
    update('projects', id, { status: 'cancelled' });
    audit(ctx, 'project.cancelled', 'project', id, `Cancelled project ${p.name}`);
    return { ok: true };
  });
}
