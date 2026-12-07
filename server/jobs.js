// Background jobs: deadline reminders, overdue alerts, session cleanup, daily backups.
import fs from 'node:fs';
import path from 'node:path';
import { all, getSettings, today, addDays } from './db.js';
import { config } from './config.js';
import { notify } from './lib/notify.js';
import { managersOfEmployee, userIdForEmployee } from './lib/rbac.js';
import { purgeExpired } from './lib/auth.js';
import { createBackup } from './modules/settings.js';
import { log } from './lib/log.js';

export function runDeadlineChecks() {
  const t0 = today();
  const hours = Number(getSettings().deadline_reminder_hours || 24);
  const soonUntil = addDays(t0, Math.max(1, Math.ceil(hours / 24)));
  let sent = 0;

  // Tasks due soon → assignees
  for (const t of all(`SELECT t.id, t.title, t.deadline FROM tasks t WHERE t.status != 'completed' AND t.deadline >= ? AND t.deadline <= ?`, t0, soonUntil)) {
    const users = all('SELECT employee_id FROM task_assignees WHERE task_id = ?', t.id).map(a => userIdForEmployee(a.employee_id));
    sent += notify(users, { type: 'deadline.soon', title: `Due ${t.deadline === t0 ? 'today' : 'soon'}: ${t.title}`, body: `Deadline ${t.deadline}`, link: `/tasks/${t.id}`, dedupe: `task:${t.id}:due:${t.deadline}` });
  }
  // Overdue tasks → assignees + their managers (once per task per deadline)
  for (const t of all(`SELECT t.id, t.title, t.deadline, t.created_by FROM tasks t WHERE t.status != 'completed' AND t.deadline < ?`, t0)) {
    const emps = all('SELECT employee_id FROM task_assignees WHERE task_id = ?', t.id).map(a => a.employee_id);
    const users = new Set(emps.map(userIdForEmployee));
    emps.forEach(e => managersOfEmployee(e).forEach(u => users.add(u)));
    if (t.created_by) users.add(t.created_by);
    sent += notify([...users], { type: 'task.overdue', title: `Overdue: ${t.title}`, body: `Was due ${t.deadline}`, link: `/tasks/${t.id}`, dedupe: `task:${t.id}:overdue:${t.deadline}` });
  }
  // Videos / designs due soon or overdue → assignee
  for (const c of all(`SELECT id, kind, title, deadline, assignee_id FROM creatives WHERE production_status NOT IN ('approved','delivered') AND deadline IS NOT NULL AND deadline <= ? AND assignee_id IS NOT NULL`, soonUntil)) {
    const overdue = c.deadline < t0;
    const link = `/${c.kind === 'video' ? 'videos' : 'designs'}/${c.id}`;
    const users = [userIdForEmployee(c.assignee_id), ...(overdue ? managersOfEmployee(c.assignee_id) : [])];
    sent += notify(users, { type: overdue ? 'task.overdue' : 'deadline.soon', title: `${overdue ? 'Overdue' : 'Due soon'}: ${c.title}`, body: `Deadline ${c.deadline}`, link, dedupe: `creative:${c.id}:${overdue ? 'overdue' : 'due'}:${c.deadline}` });
  }
  return sent;
}

let lastBackupDay = null;
export function dailyBackup() {
  const day = today();
  if (lastBackupDay === day) return;
  fs.mkdirSync(config.backupDir, { recursive: true });
  const existing = fs.readdirSync(config.backupDir).filter(f => f.endsWith('.db')).sort();
  if (!existing.some(f => f.includes(day))) {
    createBackup();
    // keep the 14 most recent automatic backups
    const files = fs.readdirSync(config.backupDir).filter(f => f.endsWith('.db')).sort();
    for (const f of files.slice(0, Math.max(0, files.length - 14))) fs.rmSync(path.join(config.backupDir, f), { force: true });
    log.info('Daily backup created');
  }
  lastBackupDay = day;
}

export function startJobs() {
  const tick = () => {
    try {
      const n = runDeadlineChecks();
      if (n) log.info('Deadline notifications sent', { n });
      purgeExpired();
      if (process.env.DISABLE_AUTO_BACKUP !== 'true') dailyBackup();
    } catch (e) {
      log.error('Background job failed', { err: String(e?.stack || e) });
    }
  };
  setTimeout(tick, 5000).unref();
  setInterval(tick, 15 * 60 * 1000).unref();
}
