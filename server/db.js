// SQLite access layer (Node's built-in node:sqlite), migrations, and small helpers.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, ROOT } from './config.js';

let db;

export function openDb(file = config.dbFile) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate();
  return db;
}

export function getDb() {
  if (!db) openDb();
  return db;
}

export function closeDb() {
  if (db) { db.close(); db = undefined; }
}

export function migrate() {
  db.exec('CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime(\'now\')))');
  const dir = path.join(ROOT, 'server', 'migrations');
  const done = new Set(db.prepare('SELECT name FROM _migrations').all().map(r => r.name));
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  const applied = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO _migrations (name) VALUES (?)').run(f);
      db.exec('COMMIT');
      applied.push(f);
    } catch (e) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${f} failed: ${e.message}`);
    }
  }
  return applied;
}

// node:sqlite rejects `undefined`; normalise params to null and booleans to 0/1.
const norm = (params) => params.map(p => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));
const plain = (row) => (row ? { ...row } : row);

export const all = (sql, ...params) => getDb().prepare(sql).all(...norm(params)).map(plain);
export const get = (sql, ...params) => plain(getDb().prepare(sql).get(...norm(params)));
export const run = (sql, ...params) => {
  const r = getDb().prepare(sql).run(...norm(params));
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
};

export function tx(fn) {
  const d = getDb();
  if (d.isTransaction) return fn();
  d.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    d.exec('COMMIT');
    return out;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

/** Insert an object into a table; only whitelisted columns are used. */
export function insert(table, obj) {
  const keys = Object.keys(obj).filter(k => obj[k] !== undefined);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  return run(sql, ...keys.map(k => obj[k])).id;
}

export function update(table, id, obj, { touch = true } = {}) {
  const keys = Object.keys(obj).filter(k => obj[k] !== undefined);
  if (!keys.length) return 0;
  const sets = keys.map(k => `${k} = ?`);
  if (touch) sets.push("updated_at = datetime('now')");
  return run(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`, ...keys.map(k => obj[k]), id).changes;
}

/** Human-friendly sequential codes like TSK-0042. */
export function nextCode(prefix) {
  return tx(() => {
    run('INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1', prefix);
    const { value } = get('SELECT value FROM counters WHERE name = ?', prefix);
    return `${prefix}-${String(value).padStart(4, '0')}`;
  });
}

// ---------- Settings ----------
export const DEFAULT_SETTINGS = {
  company_name: 'Your Company',
  timezone: 'Asia/Karachi',
  currency: 'PKR',
  work_start: '09:30',          // check-in after work_start + grace => Late
  late_grace_minutes: '15',
  half_day_hours: '4.5',        // worked less than this => Half Day
  full_day_hours: '8',
  weekend_days: '0',            // comma list, 0 = Sunday ... 6 = Saturday
  annual_leave_days: '14',
  drive_root_url: '',
  deadline_reminder_hours: '24',
  salary_visible_to_managers: 'false',
  attendance_location_tracking: 'disabled'
};

export function getSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of all('SELECT key, value FROM settings')) out[r.key] = r.value;
  return out;
}
export const setting = (key) => getSettings()[key];
export function saveSettings(obj) {
  tx(() => {
    for (const [k, v] of Object.entries(obj)) {
      if (!(k in DEFAULT_SETTINGS)) continue;
      run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, String(v));
    }
  });
}

// ---------- Time helpers (company timezone aware) ----------
function parts(date, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const o = Object.fromEntries(f.formatToParts(date).map(p => [p.type, p.value]));
  return o;
}
export function today(date = new Date()) {
  const p = parts(date, setting('timezone'));
  return `${p.year}-${p.month}-${p.day}`;
}
export function nowTime(date = new Date()) {
  const p = parts(date, setting('timezone'));
  return `${p.hour}:${p.minute}`;
}
export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const isoNow = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
