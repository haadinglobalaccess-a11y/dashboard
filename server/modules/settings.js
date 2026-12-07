import fs from 'node:fs';
import path from 'node:path';
import { getSettings, saveSettings, getDb, DEFAULT_SETTINGS } from '../db.js';
import { config } from '../config.js';
import { validate } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { notFound, bad } from '../lib/http.js';

const schema = {
  company_name: { type: 'string', max: 120, label: 'Company name' },
  timezone: { type: 'string', max: 60 },
  currency: { type: 'string', max: 10 },
  work_start: { type: 'time', label: 'Work start time' },
  late_grace_minutes: { type: 'int', min: 0, max: 240, label: 'Late grace period' },
  half_day_hours: { type: 'number', min: 0, max: 12, label: 'Half-day threshold' },
  full_day_hours: { type: 'number', min: 1, max: 16, label: 'Full day hours' },
  weekend_days: { type: 'string', max: 20, label: 'Weekend days' },
  annual_leave_days: { type: 'int', min: 0, max: 60, label: 'Annual leave days' },
  drive_root_url: { type: 'url', label: 'Company Drive folder' },
  deadline_reminder_hours: { type: 'int', min: 1, max: 168, label: 'Deadline reminder window' },
  salary_visible_to_managers: { type: 'enum', values: ['true', 'false'] },
  attendance_location_tracking: { type: 'enum', values: ['disabled'], label: 'Location tracking' }
};

export function createBackup() {
  fs.mkdirSync(config.backupDir, { recursive: true });
  const name = `opsdesk-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.db`;
  const file = path.join(config.backupDir, name);
  getDb().exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return { name, size: fs.statSync(file).size };
}

export default function (r) {
  r.get('/api/settings', (ctx) => {
    ctx.actor.require('settings.manage');
    return {
      settings: getSettings(),
      defaults: DEFAULT_SETTINGS,
      integrations: {
        email: { provider: config.email.provider, configured: config.email.provider !== 'none' && (config.email.provider !== 'webhook' || !!config.email.webhookUrl) },
        googleDrive: {
          mode: 'links',
          apiConfigured: !!(config.google.clientId && config.google.clientSecret),
          note: 'Drive is used through shared folder/file links attached to records. Full Drive API sync is not enabled in this build — see docs/GOOGLE_DRIVE.md.'
        }
      },
      system: { node: process.version, database: config.dbFile, uploadDir: config.uploadDir, maxUploadMb: config.maxUploadMb, env: config.env },
      backups: fs.existsSync(config.backupDir) ? fs.readdirSync(config.backupDir).filter(f => f.endsWith('.db')).sort().reverse().slice(0, 10)
        .map(f => ({ name: f, size: fs.statSync(path.join(config.backupDir, f)).size })) : []
    };
  });

  r.patch('/api/settings', async (ctx) => {
    ctx.actor.require('settings.manage');
    const body = await ctx.body();
    const data = validate(schema, body, { partial: true });
    if (data.weekend_days && !/^([0-6])(,[0-6])*$/.test(data.weekend_days)) throw bad('Weekend days must be numbers 0–6 separated by commas (0 = Sunday).');
    if (data.timezone) { try { new Intl.DateTimeFormat('en', { timeZone: data.timezone }); } catch { throw bad('Unknown timezone. Use a name like Asia/Karachi.'); } }
    const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null));
    saveSettings(clean);
    audit(ctx, 'settings.updated', 'settings', null, 'Updated system settings', clean);
    return getSettings();
  });

  r.post('/api/settings/backup', (ctx) => {
    ctx.actor.require('settings.manage');
    const b = createBackup();
    audit(ctx, 'system.backup', 'settings', null, `Created backup ${b.name}`);
    return b;
  });

  r.get('/api/settings/backup/:name', (ctx) => {
    ctx.actor.require('settings.manage');
    const name = ctx.params.name;
    if (!/^opsdesk-[\w-]+\.db$/.test(name)) throw notFound();
    const file = path.join(config.backupDir, name);
    if (!fs.existsSync(file)) throw notFound();
    audit(ctx, 'system.backup_downloaded', 'settings', null, `Downloaded backup ${name}`);
    return { __file: true, type: 'application/octet-stream', name, buffer: fs.readFileSync(file) };
  });
}
