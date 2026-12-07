// In-app notifications with de-duplication, plus optional email delivery.
import { run, get } from '../db.js';
import { config } from '../config.js';
import { log } from './log.js';

/**
 * Notify a set of users. `dedupe` makes the notification idempotent per user,
 * e.g. "task:12:overdue" is only ever created once for each recipient.
 */
export function notify(userIds, { type, title, body = null, link = null, dedupe = null, excludeUserId = null }) {
  const ids = [...new Set((userIds || []).filter(Boolean))].filter(id => id !== excludeUserId);
  let created = 0;
  for (const uid of ids) {
    const key = dedupe ?? `${type}:${link}:${Date.now()}:${Math.random()}`;
    const r = run(`INSERT INTO notifications (user_id, type, title, body, link, dedupe_key) VALUES (?, ?, ?, ?, ?, ?)
                   ON CONFLICT(user_id, dedupe_key) DO NOTHING`, uid, type, title, body, link, key);
    if (r.changes) {
      created++;
      queueEmail(uid, title, body, link);
    }
  }
  return created;
}

function queueEmail(userId, subject, body, link) {
  if (config.email.provider === 'none') return;
  const u = get("SELECT email FROM users WHERE id = ? AND status = 'active'", userId);
  if (!u) return;
  const text = `${body || ''}\n\n${link ? config.appUrl + link : config.appUrl}`;
  sendEmail(u.email, subject, text).catch(err => log.warn('Email failed', { err: String(err) }));
}

/**
 * Email providers:
 *  - none:    disabled (default)
 *  - console: prints emails to the server log (useful for setup / password resets without SMTP)
 *  - webhook: POSTs {to, from, subject, text} as JSON to EMAIL_WEBHOOK_URL (e.g. a Make/Zapier/
 *             n8n/Google Apps Script endpoint that forwards it through your mail provider)
 */
export async function sendEmail(to, subject, text) {
  const { provider, webhookUrl, from } = config.email;
  if (provider === 'console') {
    log.info('EMAIL', { to, subject, text });
    return true;
  }
  if (provider === 'webhook' && webhookUrl) {
    const res = await fetch(webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to, from, subject, text }) });
    if (!res.ok) throw new Error(`Webhook responded ${res.status}`);
    return true;
  }
  return false;
}
