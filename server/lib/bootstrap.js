// Creates a Super Admin account. Used by `npm run create-admin` and, on hosts without a terminal
// (Hostinger hPanel and similar), automatically at startup when the database has no users yet and
// ADMIN_EMAIL + ADMIN_PASSWORD are set in the environment.
import { get, insert, nextCode, tx } from '../db.js';
import { hashPassword, passwordProblem } from './auth.js';

const DEFAULT_DEPARTMENTS = [
  ['Management / Administration', 'management'], ['Video Editors', 'video-editors'], ['Graphic Designers', 'graphic-designers'],
  ['Drivers', 'drivers'], ['Social Media Managers', 'social-media'], ['Marketing Team', 'marketing']
];

/** Returns an error message, or null when the account was created. */
export function createSuperAdmin({ name, email, password }) {
  email = String(email || '').trim().toLowerCase();
  password = String(password || '');
  const problem = passwordProblem(password);
  if (problem) return problem;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return 'Invalid email.';
  if (get('SELECT id FROM users WHERE email = ?', email)) return 'A user with this email already exists.';
  tx(() => {
    let dept = get("SELECT id FROM departments WHERE slug = 'management'");
    if (!dept) {
      for (const [n, s] of DEFAULT_DEPARTMENTS) if (!get('SELECT id FROM departments WHERE slug = ?', s)) insert('departments', { name: n, slug: s });
      dept = get("SELECT id FROM departments WHERE slug = 'management'");
    }
    const empId = insert('employees', { code: nextCode('EMP'), full_name: String(name || '').trim() || email.split('@')[0], email, department_id: dept.id, designation: 'Owner / Administrator', joining_date: new Date().toISOString().slice(0, 10) });
    insert('users', { email, password_hash: hashPassword(password), role: 'super_admin', employee_id: empId, must_change_password: 0 });
  });
  return null;
}

// Hosting panels sometimes keep the quotes or stray spaces people paste around a value.
const clean = (v) => {
  let s = String(v ?? '').trim();
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) s = s.slice(1, -1).trim();
  return s;
};

// What happened at startup, reported (without secrets) by /api/health while nobody can sign in yet.
let lastSetupError = null;

/** At startup: if nobody can sign in yet and ADMIN_EMAIL/ADMIN_PASSWORD are provided, create that Super Admin. */
export function ensureFirstAdmin(env, log) {
  if (get('SELECT id FROM users LIMIT 1')) return;
  const email = clean(env.ADMIN_EMAIL), password = clean(env.ADMIN_PASSWORD), name = clean(env.ADMIN_NAME);
  if (!email || !password) {
    lastSetupError = `${!email ? 'ADMIN_EMAIL' : 'ADMIN_PASSWORD'} is not set in the environment.`;
    log.warn('No users yet. Set ADMIN_EMAIL, ADMIN_PASSWORD (and ADMIN_NAME) in the environment and restart, or run: npm run create-admin');
    return;
  }
  const err = createSuperAdmin({ name, email, password });
  lastSetupError = err;
  if (err) log.error(`Could not create the first Super Admin from ADMIN_EMAIL/ADMIN_PASSWORD: ${err}`);
  else log.info(`First Super Admin created: ${email.toLowerCase()}. You can now remove ADMIN_PASSWORD from the environment.`);
}

/** Setup status for /api/health: only reveals anything while the database has no users at all. */
export function setupStatus() {
  if (get('SELECT id FROM users LIMIT 1')) return { ready: true };
  return { ready: false, problem: lastSetupError || 'No users yet. Set ADMIN_EMAIL and ADMIN_PASSWORD, then restart the app.' };
}
