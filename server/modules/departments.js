import { all, get, run, insert, update } from '../db.js';
import { bad, notFound } from '../lib/http.js';
import { validate } from '../lib/validate.js';
import { audit } from '../lib/audit.js';

const schema = {
  name: { type: 'string', required: true, max: 80 },
  description: { type: 'text', max: 500 },
  head_id: { type: 'id', label: 'Department head' }
};
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'department';
/** A slug no other department uses (e.g. "design", "design-2"). */
function uniqueSlug(name) {
  const base = slugify(name);
  let slug = base, n = 1;
  while (get('SELECT id FROM departments WHERE slug = ?', slug)) slug = `${base}-${++n}`;
  return slug;
}
const nameTaken = (name, exceptId = 0) => !!get('SELECT id FROM departments WHERE name = ? COLLATE NOCASE AND id != ?', name, exceptId);

export default function (r) {
  // Department names are not confidential: everyone can list them (used in filters and forms).
  r.get('/api/departments', () => all(`SELECT d.*, e.full_name AS head_name,
      (SELECT COUNT(*) FROM employees x WHERE x.status = 'active' AND (x.department_id = d.id OR x.id IN (SELECT employee_id FROM employee_departments WHERE department_id = d.id))) AS employee_count
      FROM departments d LEFT JOIN employees e ON e.id = d.head_id ORDER BY d.id`));

  r.post('/api/departments', async (ctx) => {
    ctx.actor.require('departments.manage');
    const data = validate(schema, await ctx.body());
    if (nameTaken(data.name)) throw bad('A department with this name exists.', { name: 'A department with this name exists.' });
    const id = insert('departments', { ...data, slug: uniqueSlug(data.name) });
    audit(ctx, 'department.created', 'department', id, `Created department ${data.name}`);
    return get('SELECT * FROM departments WHERE id = ?', id);
  });

  r.patch('/api/departments/:id', async (ctx) => {
    ctx.actor.require('departments.manage');
    const id = +ctx.params.id;
    if (!get('SELECT id FROM departments WHERE id = ?', id)) throw notFound();
    const data = validate(schema, await ctx.body(), { partial: true });
    // The slug stays as it was: it is a stable internal key, not the display name.
    if (data.name && nameTaken(data.name, id)) throw bad('A department with this name exists.', { name: 'A department with this name exists.' });
    update('departments', id, data, { touch: false });
    audit(ctx, 'department.updated', 'department', id, 'Updated department', data);
    return get('SELECT * FROM departments WHERE id = ?', id);
  });

  r.delete('/api/departments/:id', (ctx) => {
    ctx.actor.require('departments.manage');
    const id = +ctx.params.id;
    const n = get("SELECT COUNT(*) AS n FROM employees WHERE department_id = ? AND status = 'active'", id).n;
    if (n) throw bad('Move active employees to another department first.');
    run('DELETE FROM departments WHERE id = ?', id);
    audit(ctx, 'department.deleted', 'department', id, 'Deleted department');
  });
}
