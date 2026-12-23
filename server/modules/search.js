import { all } from '../db.js';
import { empScope } from '../lib/rbac.js';
import { taskScope } from './tasks.js';
import { projectScope } from './projects.js';
import { clientScope } from './clients.js';
import { creativeScope } from './creatives.js';

export default function (r) {
  // Global search across everything the user is allowed to see.
  r.get('/api/search', (ctx) => {
    const q = String(ctx.query.get('q') || '').trim();
    if (q.length < 2) return { results: [] };
    const s = `%${q}%`;
    const a = ctx.actor;
    const ts = taskScope(a), ps = projectScope(a), cs = clientScope(a), crs = creativeScope(a), trs = empScope(a, 't.driver_id');
    const results = [
      ...all(`SELECT 'employee' AS type, e.id, e.full_name AS title, COALESCE(e.designation, '') AS subtitle FROM employees e WHERE e.status != 'inactive' AND (e.full_name LIKE ? OR e.email LIKE ? OR e.code LIKE ?) LIMIT 5`, s, s, s),
      ...all(`SELECT 'client' AS type, c.id, c.company_name AS title, c.code AS subtitle FROM clients c WHERE (c.company_name LIKE ? OR c.contact_person LIKE ? OR c.code LIKE ?) AND ${cs.sql} LIMIT 5`, s, s, s, ...cs.params),
      ...all(`SELECT 'project' AS type, p.id, p.name AS title, p.code AS subtitle FROM projects p WHERE (p.name LIKE ? OR p.code LIKE ?) AND ${ps.sql} LIMIT 5`, s, s, ...ps.params),
      ...all(`SELECT 'task' AS type, t.id, t.title, t.code || ' · ' || t.status AS subtitle FROM tasks t WHERE (t.title LIKE ? OR t.code LIKE ?) AND ${ts.sql} LIMIT 6`, s, s, ...ts.params),
      ...all(`SELECT cr.kind AS type, cr.id, cr.title, cr.code AS subtitle FROM creatives cr WHERE (cr.title LIKE ? OR cr.code LIKE ?) AND ${crs.sql} LIMIT 6`, s, s, ...crs.params),
      ...all(`SELECT 'trip' AS type, t.id, t.pickup || ' → ' || t.destination AS title, t.code || ' · ' || t.date AS subtitle FROM trips t WHERE (t.pickup LIKE ? OR t.destination LIKE ? OR t.code LIKE ?) AND ${trs.sql} LIMIT 4`, s, s, s, ...trs.params)
    ];
    return { results };
  });

  // Options for form dropdowns, filtered to what the user may reference.
  r.get('/api/lookup', (ctx) => {
    const a = ctx.actor;
    const ps = projectScope(a), cs = clientScope(a), ts = taskScope(a);
    const assignable = a.isAdmin ? { sql: '1=1', params: [] } : a.isLead ? empScope(a, 'e.id') : { sql: 'e.id = ?', params: [a.employeeId ?? -1] };
    return {
      departments: all('SELECT id, name FROM departments ORDER BY id'),
      employees: all(`SELECT e.id, e.full_name AS name, e.department_id, d.name AS department, COALESCE(d.slug, '') || COALESCE((SELECT ',' || group_concat(d2.slug) FROM employee_departments ed JOIN departments d2 ON d2.id = ed.department_id WHERE ed.employee_id = e.id), '') AS department_slug, e.photo_url FROM employees e LEFT JOIN departments d ON d.id = e.department_id
                      WHERE e.status != 'inactive' ORDER BY e.full_name`),
      assignable: all(`SELECT e.id, e.full_name AS name, e.department_id, COALESCE(d.slug, '') || COALESCE((SELECT ',' || group_concat(d2.slug) FROM employee_departments ed JOIN departments d2 ON d2.id = ed.department_id WHERE ed.employee_id = e.id), '') AS department_slug FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND ${assignable.sql} ORDER BY e.full_name`, ...assignable.params),
      clients: all(`SELECT c.id, c.company_name AS name FROM clients c WHERE c.status != 'former' AND ${cs.sql} ORDER BY c.company_name`, ...cs.params),
      projects: all(`SELECT p.id, p.name, p.client_id, p.department_id FROM projects p WHERE p.status IN ('planning','active','on_hold') AND ${ps.sql} ORDER BY p.name`, ...ps.params),
      tasks: all(`SELECT t.id, t.code || ' · ' || t.title AS name, t.project_id FROM tasks t WHERE t.status != 'completed' AND ${ts.sql} ORDER BY t.id DESC LIMIT 300`, ...ts.params),
      vehicles: all("SELECT id, name || ' (' || plate || ')' AS name FROM vehicles WHERE status = 'active' ORDER BY name"),
      reviewers: a.isLead ? all("SELECT u.id, COALESCE(e.full_name, u.email) AS name FROM users u LEFT JOIN employees e ON e.id = u.employee_id WHERE u.status = 'active' AND u.role != 'employee' ORDER BY name") : []
    };
  });
}
