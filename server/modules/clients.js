import { all, get, insert, update, nextCode } from '../db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { validate, pageParams, sortClause } from '../lib/validate.js';
import { audit, diff, history } from '../lib/audit.js';

const schema = {
  company_name: { type: 'string', required: true, max: 150, label: 'Company name' },
  contact_person: { type: 'string', max: 120 },
  email: { type: 'email' },
  phone: { type: 'string', max: 40 },
  business_type: { type: 'string', max: 80 },
  manager_id: { type: 'id', label: 'Assigned manager' },
  status: { type: 'enum', values: ['lead', 'active', 'paused', 'former'] },
  notes: { type: 'text', max: 3000 }
};

/** Clients an ordinary employee can see: ones they actually work on. */
export function clientScope(actor, col = 'c.id') {
  if (actor.can('clients.view')) return { sql: '1=1', params: [] };
  const me = actor.employeeId ?? -1;
  return {
    sql: `${col} IN (
      SELECT p.client_id FROM projects p JOIN project_members pm ON pm.project_id = p.id WHERE pm.employee_id = ?
      UNION SELECT t.client_id FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id WHERE ta.employee_id = ?
      UNION SELECT cr.client_id FROM creatives cr WHERE cr.assignee_id = ?)`,
    params: [me, me, me]
  };
}

export default function (r) {
  r.get('/api/clients', (ctx) => {
    const q = ctx.query;
    const { size, offset, page } = pageParams(q);
    const sc = clientScope(ctx.actor);
    const where = [sc.sql], params = [...sc.params];
    if (q.get('q')) { where.push('(c.company_name LIKE ? OR c.contact_person LIKE ? OR c.email LIKE ? OR c.code LIKE ?)'); const s = `%${q.get('q')}%`; params.push(s, s, s, s); }
    if (q.get('status')) { where.push('c.status = ?'); params.push(q.get('status')); }
    if (q.get('manager_id')) { where.push('c.manager_id = ?'); params.push(+q.get('manager_id')); }
    const w = where.join(' AND ');
    const total = get(`SELECT COUNT(*) AS n FROM clients c WHERE ${w}`, ...params).n;
    const order = sortClause(q, { name: 'c.company_name', code: 'c.code', status: 'c.status', created: 'c.created_at' }, 'c.company_name');
    const rows = all(`SELECT c.*, e.full_name AS manager_name,
        (SELECT COUNT(*) FROM projects p WHERE p.client_id = c.id AND p.status NOT IN ('completed','cancelled')) AS active_projects
        FROM clients c LEFT JOIN employees e ON e.id = c.manager_id WHERE ${w} ${order} LIMIT ? OFFSET ?`, ...params, size, offset);
    if (!ctx.actor.can('clients.view')) rows.forEach(c => { delete c.notes; });
    return { rows, total, page, pageSize: size };
  });

  r.get('/api/clients/:id', (ctx) => {
    const id = +ctx.params.id;
    const sc = clientScope(ctx.actor);
    const c = get(`SELECT c.*, e.full_name AS manager_name FROM clients c LEFT JOIN employees e ON e.id = c.manager_id WHERE c.id = ? AND ${sc.sql}`, id, ...sc.params);
    if (!c) throw notFound('Client not found.');
    const lead = ctx.actor.can('clients.view');
    if (!lead) delete c.notes;
    c._canEdit = ctx.actor.can('clients.manage');
    return {
      client: c,
      projects: all(`SELECT p.id, p.code, p.name, p.status, p.progress, p.deadline, p.priority FROM projects p WHERE p.client_id = ? ORDER BY p.deadline NULLS LAST`, id),
      tasks: lead ? all(`SELECT id, code, title, status, priority, deadline FROM tasks WHERE client_id = ? ORDER BY (status = 'completed'), deadline NULLS LAST LIMIT 50`, id) : [],
      creatives: all(`SELECT cr.id, cr.kind, cr.code, cr.title, cr.production_status, cr.approval_status, cr.deadline FROM creatives cr WHERE cr.client_id = ?
                      ${lead ? '' : 'AND cr.assignee_id = ' + Number(ctx.actor.employeeId ?? -1)} ORDER BY cr.updated_at DESC LIMIT 50`, id),
      history: lead ? history('client', id) : []
    };
  });

  r.post('/api/clients', async (ctx) => {
    ctx.actor.require('clients.manage');
    const data = validate(schema, await ctx.body());
    if (get('SELECT id FROM clients WHERE company_name = ?', data.company_name)) throw bad('A client with this name already exists.');
    const id = insert('clients', { ...data, code: nextCode('CLI'), status: data.status || 'active' });
    audit(ctx, 'client.created', 'client', id, `Added client ${data.company_name}`);
    return get('SELECT * FROM clients WHERE id = ?', id);
  });

  r.patch('/api/clients/:id', async (ctx) => {
    ctx.actor.require('clients.manage');
    const id = +ctx.params.id;
    const before = get('SELECT * FROM clients WHERE id = ?', id);
    if (!before) throw notFound('Client not found.');
    const data = validate(schema, await ctx.body(), { partial: true });
    update('clients', id, data);
    audit(ctx, 'client.updated', 'client', id, `Updated client ${before.company_name}`, diff(before, data));
    return get('SELECT * FROM clients WHERE id = ?', id);
  });

  r.delete('/api/clients/:id', (ctx) => {
    if (!ctx.actor.isAdmin) throw forbidden('Only a Super Admin can delete clients. Set the status to "Former" instead.');
    const id = +ctx.params.id;
    const c = get('SELECT * FROM clients WHERE id = ?', id);
    if (!c) throw notFound();
    if (get('SELECT COUNT(*) AS n FROM projects WHERE client_id = ?', id).n) throw bad('This client has projects. Mark the client as Former instead of deleting.');
    update('clients', id, { status: 'former' });
    audit(ctx, 'client.archived', 'client', id, `Archived client ${c.company_name}`);
    return { ok: true };
  });
}
