// Video production and graphic design share one workflow engine.
// production_status = where the work is; approval_status = the review decision on the latest submission.
import { all, get, run, insert, update, nextCode, tx, today, isoNow } from '../db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { validate, pageParams, sortClause } from '../lib/validate.js';
import { audit, diff, history } from '../lib/audit.js';
import { managesEmployee, managersOfEmployee, userIdForEmployee } from '../lib/rbac.js';
import { notify } from '../lib/notify.js';
import { recomputeProjectProgress } from './projects.js';

export const PRODUCTION = ['not_started', 'editing', 'internal_review', 'submitted_for_approval', 'revision_required', 'approved', 'delivered'];
export const APPROVAL = ['not_submitted', 'pending', 'approved', 'changes_requested'];
const KINDS = ['video', 'design'];
const NOUN = { video: 'video', design: 'design' };

const schema = {
  title: { type: 'string', required: true, max: 200 },
  client_id: { type: 'id', label: 'Client' },
  project_id: { type: 'id', label: 'Project' },
  category: { type: 'string', max: 80, label: 'Type / category' },
  assignee_id: { type: 'id', label: 'Assignee' },
  assigned_date: { type: 'date', label: 'Assigned date' },
  deadline: { type: 'date' },
  brief: { type: 'text', max: 5000 },
  raw_url: { type: 'url', label: 'Raw footage link' },
  source_url: { type: 'url', label: 'Source / editing file link' },
  preview_url: { type: 'url', label: 'Preview link' },
  final_url: { type: 'url', label: 'Final file link' },
  production_status: { type: 'enum', values: PRODUCTION, label: 'Production status' },
  reviewer_id: { type: 'id', label: 'Reviewer' },
  delivery_date: { type: 'date', label: 'Delivery date' }
};

export function creativeScope(actor, alias = 'cr') {
  if (actor.isAdmin) return { sql: '1=1', params: [] };
  const me = actor.employeeId ?? -1;
  if (actor.isLead) {
    const m = actor.deptIds.map(() => '?').join(',') || 'NULL';
    return {
      sql: `(${alias}.assignee_id = ? OR ${alias}.created_by = ? OR ${alias}.reviewer_id = ? OR ${alias}.assignee_id IN (SELECT id FROM employees WHERE department_id IN (${m})) OR ${alias}.project_id IN (SELECT id FROM projects WHERE department_id IN (${m}))
            OR ${alias}.assignee_id IN (SELECT employee_id FROM employee_departments WHERE department_id IN (${m})))`,
      params: [me, actor.id, actor.id, ...actor.deptIds, ...actor.deptIds, ...actor.deptIds]
    };
  }
  return { sql: `${alias}.assignee_id = ?`, params: [me] };
}

const SELECT = `SELECT cr.*, c.company_name AS client_name, p.name AS project_name, e.full_name AS assignee_name, e.photo_url AS assignee_photo,
  ru.email AS reviewer_email, re.full_name AS reviewer_name, (cr.production_status NOT IN ('approved','delivered') AND cr.deadline < ?) AS is_overdue
  FROM creatives cr LEFT JOIN clients c ON c.id = cr.client_id LEFT JOIN projects p ON p.id = cr.project_id LEFT JOIN employees e ON e.id = cr.assignee_id
  LEFT JOIN users ru ON ru.id = cr.reviewer_id LEFT JOIN employees re ON re.id = ru.employee_id`;

const load = (id) => { const x = get(`${SELECT} WHERE cr.id = ?`, today(), id); if (x) x.is_overdue = !!x.is_overdue; return x; };

function canManage(actor, cr) {
  if (!actor.can('creatives.manage')) return false;
  return actor.isAdmin || cr.created_by === actor.id || (cr.assignee_id && managesEmployee(actor, cr.assignee_id)) || (!cr.assignee_id && actor.isLead);
}
function canReview(actor, cr) {
  if (!actor.can('creatives.review')) return false;
  if (cr.assignee_id && cr.assignee_id === actor.employeeId) return false; // no self-approval
  return actor.isAdmin || cr.reviewer_id === actor.id || (cr.assignee_id && managesEmployee(actor, cr.assignee_id)) || cr.created_by === actor.id;
}

function reviewers(cr) {
  const ids = new Set(cr.assignee_id ? managersOfEmployee(cr.assignee_id) : []);
  if (cr.reviewer_id) ids.add(cr.reviewer_id);
  if (cr.created_by) ids.add(cr.created_by);
  return [...ids];
}

function getVisible(ctx) {
  const id = +ctx.params.id;
  const sc = creativeScope(ctx.actor);
  if (!get(`SELECT cr.id FROM creatives cr WHERE cr.id = ? AND ${sc.sql}`, id, ...sc.params)) throw notFound('Item not found.');
  return load(id);
}

export default function (r) {
  r.get('/api/creatives', (ctx) => {
    const q = ctx.query;
    const kind = q.get('kind');
    if (!KINDS.includes(kind)) throw bad('kind must be video or design');
    const { size, offset, page } = pageParams(q);
    const sc = creativeScope(ctx.actor);
    const where = ['cr.kind = ?', sc.sql], params = [kind, ...sc.params];
    if (q.get('q')) { where.push('(cr.title LIKE ? OR cr.code LIKE ? OR c.company_name LIKE ?)'); const s = `%${q.get('q')}%`; params.push(s, s, s); }
    if (q.get('production_status')) { where.push('cr.production_status = ?'); params.push(q.get('production_status')); }
    if (q.get('approval_status')) { where.push('cr.approval_status = ?'); params.push(q.get('approval_status')); }
    for (const f of ['client_id', 'project_id', 'assignee_id']) if (q.get(f)) { where.push(`cr.${f} = ?`); params.push(+q.get(f)); }
    if (q.get('category')) { where.push('cr.category = ?'); params.push(q.get('category')); }
    if (q.get('mine') === '1') { where.push('cr.assignee_id = ?'); params.push(ctx.actor.employeeId ?? -1); }
    if (q.get('overdue') === '1') { where.push("cr.production_status NOT IN ('approved','delivered') AND cr.deadline < ?"); params.push(today()); }
    const w = where.join(' AND ');
    const total = get(`SELECT COUNT(*) AS n FROM creatives cr LEFT JOIN clients c ON c.id = cr.client_id WHERE ${w}`, ...params).n;
    const order = sortClause(q, { title: 'cr.title', deadline: 'cr.deadline', status: 'cr.production_status', updated: 'cr.updated_at', code: 'cr.id' },
      "(cr.production_status = 'delivered'), (cr.approval_status != 'pending'), cr.deadline NULLS LAST");
    const rows = all(`${SELECT} WHERE ${w} ${order} LIMIT ? OFFSET ?`, today(), ...params, size, offset).map(x => ({ ...x, is_overdue: !!x.is_overdue }));
    const sc2 = creativeScope(ctx.actor);
    const counts = all(`SELECT production_status AS status, COUNT(*) AS n FROM creatives cr WHERE cr.kind = ? AND ${sc2.sql} GROUP BY production_status`, kind, ...sc2.params);
    const categories = all('SELECT DISTINCT category FROM creatives WHERE kind = ? AND category IS NOT NULL ORDER BY category', kind).map(x => x.category);
    return { rows, total, page, pageSize: size, counts, categories };
  });

  r.get('/api/creatives/:id', (ctx) => {
    const cr = getVisible(ctx);
    cr._canManage = canManage(ctx.actor, cr);
    cr._canReview = canReview(ctx.actor, cr);
    cr._isAssignee = cr.assignee_id === ctx.actor.employeeId;
    return {
      item: cr,
      submissions: all(`SELECT s.*, su.email AS submitted_by_email, se.full_name AS submitted_by_name, de.full_name AS decided_by_name
        FROM creative_submissions s LEFT JOIN users su ON su.id = s.submitted_by LEFT JOIN employees se ON se.id = su.employee_id
        LEFT JOIN users du ON du.id = s.decided_by LEFT JOIN employees de ON de.id = du.employee_id WHERE s.creative_id = ? ORDER BY s.revision DESC`, cr.id),
      attachments: all("SELECT id, kind, label, url, mime, size, created_at FROM attachments WHERE entity = 'creative' AND entity_id = ? ORDER BY id DESC", cr.id),
      history: history('creative', cr.id)
    };
  });

  r.post('/api/creatives', async (ctx) => {
    ctx.actor.require('creatives.manage');
    const body = await ctx.body();
    const kind = body.kind;
    if (!KINDS.includes(kind)) throw bad('kind must be video or design');
    const data = validate(schema, body);
    if (data.assignee_id && !managesEmployee(ctx.actor, data.assignee_id)) throw forbidden('You can only assign work to people in departments you manage.');
    if (data.project_id) {
      const p = get('SELECT client_id FROM projects WHERE id = ?', data.project_id);
      if (!p) throw bad('Project not found.');
      data.client_id = data.client_id ?? p.client_id;
    }
    const id = insert('creatives', {
      ...data, kind, code: nextCode(kind === 'video' ? 'VID' : 'DSG'), assigned_date: data.assigned_date || (data.assignee_id ? today() : null),
      production_status: 'not_started', approval_status: 'not_submitted', revision: 0, created_by: ctx.actor.id
    });
    recomputeProjectProgress(data.project_id);
    audit(ctx, 'creative.created', 'creative', id, `Created ${NOUN[kind]} "${data.title}"`);
    if (data.assignee_id) notify([userIdForEmployee(data.assignee_id)], { type: 'task.assigned', title: `New ${NOUN[kind]} assigned: ${data.title}`, body: data.deadline ? `Due ${data.deadline}` : null, link: `/${kind === 'video' ? 'videos' : 'designs'}/${id}`, dedupe: `creative:${id}:assigned:${data.assignee_id}`, excludeUserId: ctx.actor.id });
    return load(id);
  });

  r.patch('/api/creatives/:id', async (ctx) => {
    const cr = getVisible(ctx);
    const manage = canManage(ctx.actor, cr);
    const mine = cr.assignee_id === ctx.actor.employeeId;
    if (!manage && !mine) throw forbidden();
    let data = validate(schema, await ctx.body(), { partial: true });
    if (!manage) {
      // Assignees can update working links and move between the working stages only.
      for (const k of Object.keys(data)) if (!['raw_url', 'source_url', 'production_status'].includes(k)) throw forbidden('Only a manager can change these details.');
      if (data.production_status && !['not_started', 'editing', 'internal_review'].includes(data.production_status)) throw forbidden('Use “Submit for approval” to send work for review.');
    }
    if (data.assignee_id && data.assignee_id !== cr.assignee_id && !managesEmployee(ctx.actor, data.assignee_id)) throw forbidden('You can only assign work to people in departments you manage.');
    update('creatives', cr.id, data);
    recomputeProjectProgress(cr.project_id);
    audit(ctx, 'creative.updated', 'creative', cr.id, data.production_status && data.production_status !== cr.production_status ? `Production → ${data.production_status.replace(/_/g, ' ')}` : 'Updated details', diff(cr, data));
    if (data.assignee_id && data.assignee_id !== cr.assignee_id) {
      notify([userIdForEmployee(data.assignee_id)], { type: 'task.assigned', title: `New ${NOUN[cr.kind]} assigned: ${cr.title}`, link: `/${cr.kind === 'video' ? 'videos' : 'designs'}/${cr.id}`, dedupe: `creative:${cr.id}:assigned:${data.assignee_id}`, excludeUserId: ctx.actor.id });
    }
    return load(cr.id);
  });

  r.post('/api/creatives/:id/submit', async (ctx) => {
    const cr = getVisible(ctx);
    if (cr.assignee_id !== ctx.actor.employeeId && !canManage(ctx.actor, cr)) throw forbidden('Only the assigned person can submit this.');
    if (cr.production_status === 'delivered') throw bad('This item has already been delivered.');
    if (cr.approval_status === 'pending') throw bad('A submission is already waiting for review.');
    const data = validate({ preview_url: { type: 'url', required: true, label: 'Preview link' }, note: { type: 'text', max: 2000 } }, await ctx.body());
    const revision = cr.revision + 1;
    tx(() => {
      insert('creative_submissions', { creative_id: cr.id, revision, preview_url: data.preview_url, note: data.note, submitted_by: ctx.actor.id });
      update('creatives', cr.id, { preview_url: data.preview_url, revision, production_status: 'submitted_for_approval', approval_status: 'pending' });
    });
    recomputeProjectProgress(cr.project_id);
    audit(ctx, 'creative.submitted', 'creative', cr.id, `Submitted revision ${revision} for approval`, { note: data.note });
    notify(reviewers(cr), {
      type: 'approval.requested', title: `Approval needed: ${cr.title} (v${revision})`, body: `${ctx.actor.employee?.full_name || ctx.actor.email} submitted a ${NOUN[cr.kind]} preview.`,
      link: `/${cr.kind === 'video' ? 'videos' : 'designs'}/${cr.id}`, dedupe: `creative:${cr.id}:submitted:${revision}`, excludeUserId: ctx.actor.id
    });
    return load(cr.id);
  });

  r.post('/api/creatives/:id/review', async (ctx) => {
    const cr = getVisible(ctx);
    if (!canReview(ctx.actor, cr)) throw forbidden(cr.assignee_id === ctx.actor.employeeId ? 'You cannot approve your own work.' : 'You cannot review this item.');
    if (cr.approval_status !== 'pending') throw bad('There is no submission waiting for review.');
    const data = validate({ decision: { type: 'enum', values: ['approved', 'changes_requested'], required: true }, feedback: { type: 'text', max: 5000 } }, await ctx.body());
    if (data.decision === 'changes_requested' && !data.feedback) throw bad('Describe the changes you need.');
    tx(() => {
      const sub = get('SELECT id FROM creative_submissions WHERE creative_id = ? ORDER BY revision DESC LIMIT 1', cr.id);
      update('creative_submissions', sub.id, { decision: data.decision, feedback: data.feedback, decided_by: ctx.actor.id, decided_at: isoNow() }, { touch: false });
      update('creatives', cr.id, data.decision === 'approved'
        ? { approval_status: 'approved', production_status: 'approved', feedback: data.feedback, reviewer_id: cr.reviewer_id ?? ctx.actor.id, final_url: cr.final_url || cr.preview_url }
        : { approval_status: 'changes_requested', production_status: 'revision_required', feedback: data.feedback, reviewer_id: cr.reviewer_id ?? ctx.actor.id });
    });
    recomputeProjectProgress(cr.project_id);
    audit(ctx, `creative.${data.decision}`, 'creative', cr.id, data.decision === 'approved' ? `Approved revision ${cr.revision}` : `Requested changes on revision ${cr.revision}`, { feedback: data.feedback });
    if (cr.assignee_id) notify([userIdForEmployee(cr.assignee_id)], {
      type: data.decision === 'approved' ? 'work.approved' : 'revision.requested',
      title: data.decision === 'approved' ? `Approved: ${cr.title} (v${cr.revision})` : `Revisions requested: ${cr.title} (v${cr.revision})`,
      body: data.feedback, link: `/${cr.kind === 'video' ? 'videos' : 'designs'}/${cr.id}`, dedupe: `creative:${cr.id}:${data.decision}:${cr.revision}`
    });
    return load(cr.id);
  });

  r.post('/api/creatives/:id/deliver', async (ctx) => {
    const cr = getVisible(ctx);
    if (!canManage(ctx.actor, cr)) throw forbidden();
    if (cr.approval_status !== 'approved') throw bad('Only approved work can be marked delivered.');
    const data = validate({ final_url: { type: 'url', label: 'Final file link' }, delivery_date: { type: 'date', label: 'Delivery date' } }, await ctx.body());
    update('creatives', cr.id, { production_status: 'delivered', final_url: data.final_url || cr.final_url, delivery_date: data.delivery_date || today() });
    recomputeProjectProgress(cr.project_id);
    audit(ctx, 'creative.delivered', 'creative', cr.id, 'Marked as delivered to client');
    return load(cr.id);
  });

  r.delete('/api/creatives/:id', (ctx) => {
    const cr = getVisible(ctx);
    if (!canManage(ctx.actor, cr)) throw forbidden();
    run('DELETE FROM creatives WHERE id = ?', cr.id);
    recomputeProjectProgress(cr.project_id);
    audit(ctx, 'creative.deleted', 'creative', cr.id, `Deleted "${cr.title}"`);
    return { ok: true };
  });
}
