// Append-only audit trail. Also powers per-record activity history and the dashboard feed.
import { insert, all } from '../db.js';

export function audit(ctx, action, entity, entityId, summary, meta) {
  insert('audit_logs', {
    user_id: ctx?.actor?.id ?? null,
    action,
    entity: entity ?? null,
    entity_id: entityId ?? null,
    summary: summary ?? null,
    meta: meta ? JSON.stringify(meta) : null,
    ip: ctx?.ip ?? null
  });
}

export function history(entity, entityId, limit = 50) {
  return all(`SELECT a.id, a.action, a.summary, a.meta, a.created_at, e.full_name AS user_name, u.email AS user_email
              FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN employees e ON e.id = u.employee_id
              WHERE a.entity = ? AND a.entity_id = ? ORDER BY a.id DESC LIMIT ?`, entity, entityId, limit);
}

/** Field-level diff for audit meta (skips unchanged + sensitive fields). */
export function diff(before, after, skip = ['password_hash', 'updated_at']) {
  const out = {};
  for (const k of Object.keys(after)) {
    if (skip.includes(k)) continue;
    const a = before?.[k] ?? null, b = after[k] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = k === 'salary' ? { changed: true } : { from: a, to: b };
  }
  return out;
}
