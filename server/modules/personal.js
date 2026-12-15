import fs from 'node:fs';
import path from 'node:path';
import { all, get, insert, update, run, tx } from '../db.js';
import { config } from '../config.js';
import { bad, notFound } from '../lib/http.js';
import { validate } from '../lib/validate.js';
import { ownsPersonal, viewsPersonal } from '../lib/personal.js';
import { notify } from '../lib/notify.js';
import { ROLE_LABEL } from '../lib/rbac.js';

const fields = { title: { type: 'string', required: true, max: 150 }, content: { type: 'text', max: 20000 }, url: { type: 'url' } };
function recipient(id, actor) {
  if (id === actor.id) throw bad('Choose another person.');
  if (!get("SELECT id FROM users WHERE id = ? AND status = 'active'", id)) throw notFound('Person unavailable.');
}
function ping(userId, title) {
  // Notifications contain no private titles, links or request messages.
  notify([userId], { type: 'personal', title, link: '/my-data' });
}
export default function (r) {
  r.get('/api/people', () => all(`SELECT u.id, COALESCE(e.full_name, u.email) AS name, u.role,
    e.designation, d.name AS department FROM users u LEFT JOIN employees e ON e.id = u.employee_id
    LEFT JOIN departments d ON d.id = e.department_id WHERE u.status = 'active' ORDER BY name`)
    .map(p => ({ ...p, roleLabel: ROLE_LABEL[p.role] })));

  r.get('/api/personal/items', ctx => {
    const rows = all(`SELECT p.*, COALESCE(e.full_name, u.email) AS owner_name FROM personal_items p
      JOIN users u ON u.id = p.owner_id LEFT JOIN employees e ON e.id = u.employee_id
      WHERE p.owner_id = ? OR EXISTS (SELECT 1 FROM personal_shares s WHERE s.item_id = p.id AND s.user_id = ?)
      ORDER BY p.updated_at DESC, p.id DESC`, ctx.actor.id, ctx.actor.id);
    return rows.map(p => ({ ...p, shares: p.owner_id === ctx.actor.id
      ? all('SELECT user_id, created_at FROM personal_shares WHERE item_id = ?', p.id) : undefined }));
  });
  r.post('/api/personal/items', async ctx => {
    const data = validate(fields, await ctx.body());
    const id = insert('personal_items', { ...data, owner_id: ctx.actor.id });
    return get('SELECT * FROM personal_items WHERE id = ?', id);
  });
  r.get('/api/personal/items/:id', ctx => {
    const id = +ctx.params.id;
    if (!viewsPersonal(ctx.actor, id)) throw notFound();
    return get('SELECT * FROM personal_items WHERE id = ?', id);
  });
  r.patch('/api/personal/items/:id', async ctx => {
    const id = +ctx.params.id;
    if (!ownsPersonal(ctx.actor, id)) throw notFound();
    update('personal_items', id, validate(fields, await ctx.body(), { partial: true }));
    return { ok: true };
  });
  r.delete('/api/personal/items/:id', ctx => {
    const id = +ctx.params.id;
    if (!ownsPersonal(ctx.actor, id)) throw notFound();
    const files = all("SELECT stored_name FROM attachments WHERE entity = 'personal' AND entity_id = ? AND stored_name IS NOT NULL", id);
    tx(() => {
      run("DELETE FROM attachments WHERE entity = 'personal' AND entity_id = ?", id);
      run('DELETE FROM personal_items WHERE id = ?', id);
    });
    for (const file of files) fs.rm(path.join(config.uploadDir, path.basename(file.stored_name)), { force: true }, () => {});
    return { ok: true };
  });
  r.post('/api/personal/items/:id/shares', async ctx => {
    const id = +ctx.params.id;
    if (!ownsPersonal(ctx.actor, id)) throw notFound();
    const { user_id } = validate({ user_id: { type: 'id', required: true } }, await ctx.body());
    recipient(user_id, ctx.actor);
    const result = run('INSERT OR IGNORE INTO personal_shares (item_id, user_id) VALUES (?, ?)', id, user_id);
    if (result.changes) ping(user_id, 'Someone shared personal data with you');
    return { ok: true };
  });
  r.delete('/api/personal/items/:id/shares/:userId', ctx => {
    const id = +ctx.params.id;
    if (!ownsPersonal(ctx.actor, id)) throw notFound();
    run('DELETE FROM personal_shares WHERE item_id = ? AND user_id = ?', id, +ctx.params.userId);
    return { ok: true };
  });
  r.get('/api/personal/requests', ctx => all('SELECT * FROM personal_requests WHERE owner_id = ? OR requester_id = ? ORDER BY id DESC', ctx.actor.id, ctx.actor.id));
  r.post('/api/personal/requests', async ctx => {
    const data = validate({ owner_id: { type: 'id', required: true }, message: { type: 'text', required: true, max: 2000 } }, await ctx.body());
    recipient(data.owner_id, ctx.actor);
    if (get("SELECT id FROM personal_requests WHERE owner_id = ? AND requester_id = ? AND status = 'pending'", data.owner_id, ctx.actor.id)) throw bad('You already have a pending request for this person.');
    const id = insert('personal_requests', { ...data, requester_id: ctx.actor.id });
    ping(data.owner_id, 'New personal data access request');
    return { id };
  });
  r.post('/api/personal/requests/:id/resolve', async ctx => {
    const request = get("SELECT * FROM personal_requests WHERE id = ? AND owner_id = ? AND status = 'pending'", +ctx.params.id, ctx.actor.id);
    if (!request) throw notFound();
    const { status, item_ids } = validate({ status: { type: 'enum', values: ['approved', 'declined'], required: true }, item_ids: { type: 'ids' } }, await ctx.body());
    if (status === 'approved') {
      recipient(request.requester_id, ctx.actor);
      if (!item_ids.length) throw bad('Select the items you want to share.');
      if (item_ids.some(id => !ownsPersonal(ctx.actor, id))) throw notFound();
    }
    tx(() => {
      if (status === 'approved') for (const id of item_ids) run('INSERT OR IGNORE INTO personal_shares (item_id, user_id) VALUES (?, ?)', id, request.requester_id);
      update('personal_requests', request.id, { status });
    });
    ping(request.requester_id, `Personal data request ${status}`);
    return { ok: true };
  });
  r.post('/api/personal/requests/:id/cancel', ctx => {
    const result = run("UPDATE personal_requests SET status = 'cancelled', updated_at = datetime('now') WHERE id = ? AND requester_id = ? AND status = 'pending'", +ctx.params.id, ctx.actor.id);
    if (!result.changes) throw notFound();
    return { ok: true };
  });
}
