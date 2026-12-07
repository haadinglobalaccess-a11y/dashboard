import { all, get, run } from '../db.js';
import { pageParams } from '../lib/validate.js';

// Notifications are always filtered to the signed-in user — never anyone else's.
export default function (r) {
  r.get('/api/notifications', (ctx) => {
    const { size, offset, page } = pageParams(ctx.query);
    const unreadOnly = ctx.query.get('unread') === '1';
    const type = ctx.query.get('type');
    const where = ['user_id = ?'], params = [ctx.actor.id];
    if (unreadOnly) where.push('read_at IS NULL');
    if (type) { where.push('type LIKE ?'); params.push(type + '%'); }
    const w = where.join(' AND ');
    return {
      rows: all(`SELECT id, type, title, body, link, read_at, created_at FROM notifications WHERE ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, ...params, size, offset),
      total: get(`SELECT COUNT(*) AS n FROM notifications WHERE ${w}`, ...params).n,
      unread: get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', ctx.actor.id).n,
      page, pageSize: size
    };
  });

  r.get('/api/notifications/count', (ctx) => ({ unread: get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', ctx.actor.id).n }));

  r.post('/api/notifications/:id/read', (ctx) => {
    run("UPDATE notifications SET read_at = datetime('now') WHERE id = ? AND user_id = ? AND read_at IS NULL", +ctx.params.id, ctx.actor.id);
    return { ok: true };
  });

  r.post('/api/notifications/read-all', (ctx) => {
    const r2 = run("UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL", ctx.actor.id);
    return { updated: r2.changes };
  });
}
