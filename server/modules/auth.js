import { get, all, run, update, getSettings } from '../db.js';
import { config } from '../config.js';
import { HttpError, bad } from '../lib/http.js';
import {
  verifyPassword, hashPassword, burnTime, passwordProblem, createSession, destroySession, loginLimiter, resetLimiter,
  createResetToken, consumeResetToken, revokeUserSessions, listSessions
} from '../lib/auth.js';
import { validate } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { sendEmail } from '../lib/notify.js';
import { ROLE_LABEL } from '../lib/rbac.js';
import { log } from '../lib/log.js';
import { removeOwnPhoto } from '../lib/photos.js';

const MAX_FAILS = 8;
const PERM_KEYS = ['users.manage', 'settings.manage', 'audit.view', 'departments.manage', 'employees.manage', 'clients.manage', 'clients.view', 'projects.manage',
  'tasks.manage', 'reports.review', 'creatives.manage', 'creatives.review', 'transport.manage', 'attendance.manage', 'leave.review', 'analytics.team', 'vehicles.manage'];

export function mePayload(ctx) {
  const a = ctx.actor;
  const s = getSettings();
  const unread = get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', a.id).n;
  const u = get('SELECT theme, must_change_password, last_login_at FROM users WHERE id = ?', a.id);
  const emp = a.employeeId ? get(`SELECT e.*, d.name AS department_name FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.id = ?`, a.employeeId) : null;
  if (emp) {
    delete emp.salary;
    emp.extra_department_names = all(`SELECT d.name FROM employee_departments ed JOIN departments d ON d.id = ed.department_id
                                      WHERE ed.employee_id = ? AND d.id IS NOT ? ORDER BY d.name`, emp.id, emp.department_id ?? null).map(r => r.name);
  }
  return {
    user: { id: a.id, email: a.email, role: a.role, roleLabel: ROLE_LABEL[a.role], theme: u.theme, mustChangePassword: !!u.must_change_password, lastLoginAt: u.last_login_at },
    employee: emp,
    deptIds: a.deptIds,
    permissions: PERM_KEYS.filter(p => a.can(p)),
    csrf: ctx.session.csrf,
    company: { name: s.company_name, currency: s.currency, timezone: s.timezone, driveRootUrl: s.drive_root_url },
    unread
  };
}

export default function (r) {
  r.post('/api/auth/login', async (ctx) => {
    const body = await ctx.body();
    const { email, password } = validate({ email: { type: 'email', required: true }, password: { type: 'string', required: true, max: 200 } }, body);
    const key = `${ctx.ip}`;
    if (!loginLimiter.hit(key)) throw new HttpError(429, 'Too many sign-in attempts. Please wait 15 minutes and try again.');

    const user = get('SELECT * FROM users WHERE email = ?', email);
    if (!user) { burnTime(password); throw new HttpError(401, 'Email or password is incorrect.'); }
    if (user.locked_until && Date.parse(user.locked_until + 'Z') > Date.now()) {
      throw new HttpError(423, 'This account is temporarily locked after repeated failed sign-ins. Try again in 15 minutes.');
    }
    if (!verifyPassword(password, user.password_hash)) {
      const fails = user.failed_attempts + 1;
      if (fails >= MAX_FAILS) run("UPDATE users SET failed_attempts = 0, locked_until = datetime('now', '+15 minutes') WHERE id = ?", user.id);
      else run('UPDATE users SET failed_attempts = ? WHERE id = ?', fails, user.id);
      audit({ ip: ctx.ip }, 'auth.login_failed', 'user', user.id, `Failed sign-in for ${email}`);
      throw new HttpError(401, 'Email or password is incorrect.');
    }
    if (user.status !== 'active') throw new HttpError(403, 'This account is disabled. Contact your administrator.');

    run("UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = datetime('now') WHERE id = ?", user.id);
    loginLimiter.reset(key);
    createSession(ctx.res, user, ctx.req, ctx.ip);
    audit({ actor: { id: user.id }, ip: ctx.ip }, 'auth.login', 'user', user.id, 'Signed in');
    return { ok: true, mustChangePassword: !!user.must_change_password };
  }, { public: true });

  // Lets the sign-in page show demo hints only when the demo dataset is installed.
  r.get('/api/auth/config', () => ({
    demo: !!get("SELECT id FROM users WHERE email = 'admin@northwind.test' AND status = 'active'"),
    company: getSettings().company_name
  }), { public: true });

  r.post('/api/auth/logout', (ctx) => {
    audit(ctx, 'auth.logout', 'user', ctx.actor.id, 'Signed out');
    destroySession(ctx.req, ctx.res);
    return { ok: true };
  }, { allowPasswordChange: true });

  r.get('/api/auth/me', (ctx) => mePayload(ctx), { allowPasswordChange: true });

  r.post('/api/auth/forgot', async (ctx) => {
    const { email } = validate({ email: { type: 'email', required: true } }, await ctx.body());
    if (!resetLimiter.hit(ctx.ip)) throw new HttpError(429, 'Too many reset requests. Please try again later.');
    const user = get("SELECT id, email FROM users WHERE email = ? AND status = 'active'", email);
    if (user) {
      const token = createResetToken(user.id);
      const link = `${config.appUrl}/reset-password?token=${token}`;
      const sent = await sendEmail(user.email, 'Reset your password', `Use this link within 1 hour to set a new password:\n${link}\n\nIf you did not ask for this, ignore this email.`).catch(() => false);
      if (!sent) log.warn('Password reset requested but no email provider is configured. An administrator can reset the password from User Management.', { email });
      audit({ ip: ctx.ip }, 'auth.reset_requested', 'user', user.id, 'Password reset requested');
    }
    // Same answer whether or not the account exists.
    return { ok: true, message: 'If that email belongs to an account, a reset link has been sent. If your company has not set up email, ask your administrator to reset your password.' };
  }, { public: true });

  r.post('/api/auth/reset', async (ctx) => {
    const body = await ctx.body();
    const { token, password } = validate({ token: { type: 'string', required: true, max: 100 }, password: { type: 'string', required: true, max: 200 } }, body);
    const problem = passwordProblem(password);
    if (problem) throw bad(problem);
    const userId = consumeResetToken(token);
    if (!userId) throw bad('This reset link is invalid or has expired. Request a new one.');
    update('users', userId, { password_hash: hashPassword(password), must_change_password: 0, failed_attempts: 0, locked_until: null });
    revokeUserSessions(userId);
    audit({ actor: { id: userId }, ip: ctx.ip }, 'auth.password_reset', 'user', userId, 'Password reset via link');
    return { ok: true };
  }, { public: true });

  r.post('/api/auth/change-password', async (ctx) => {
    const { current, password } = validate({ current: { type: 'string', required: true, max: 200 }, password: { type: 'string', required: true, max: 200 } }, await ctx.body());
    const user = get('SELECT password_hash FROM users WHERE id = ?', ctx.actor.id);
    if (!verifyPassword(current, user.password_hash)) throw bad('Current password is incorrect.');
    const problem = passwordProblem(password);
    if (problem) throw bad(problem);
    if (current === password) throw bad('Choose a password different from your current one.');
    update('users', ctx.actor.id, { password_hash: hashPassword(password), must_change_password: 0 });
    revokeUserSessions(ctx.actor.id, ctx.session.sid); // sign out other devices
    audit(ctx, 'auth.password_changed', 'user', ctx.actor.id, 'Changed password');
    return { ok: true };
  }, { allowPasswordChange: true });

  r.post('/api/auth/change-email', async (ctx) => {
    const { current, email } = validate({ current: { type: 'string', required: true, max: 200 }, email: { type: 'email', required: true } }, await ctx.body());
    const user = get('SELECT email, password_hash FROM users WHERE id = ?', ctx.actor.id);
    if (!verifyPassword(current, user.password_hash)) throw bad('Current password is incorrect.');
    if (email.toLowerCase() === user.email.toLowerCase()) throw bad('That is already your email.');
    if (get('SELECT id FROM users WHERE email = ? AND id != ?', email, ctx.actor.id)) throw bad('That email is already used by another account.');
    update('users', ctx.actor.id, { email });
    if (ctx.actor.employeeId) update('employees', ctx.actor.employeeId, { email });
    audit(ctx, 'auth.email_changed', 'user', ctx.actor.id, `Changed sign-in email from ${user.email} to ${email}`);
    ctx.actor.email = email;
    return mePayload(ctx);
  });

  r.patch('/api/auth/profile', async (ctx) => {
    const data = validate({
      full_name: { type: 'string', max: 120, label: 'Name' },
      phone: { type: 'string', max: 40 },
      photo_url: { type: 'photo', label: 'Photo URL' },
      theme: { type: 'enum', values: ['light', 'dark', 'system'] }
    }, await ctx.body(), { partial: true });
    if (data.theme) update('users', ctx.actor.id, { theme: data.theme });
    const empFields = {};
    if ('full_name' in data) {
      const name = String(data.full_name || '').trim();
      if (!name) throw bad('Name cannot be empty.');
      empFields.full_name = name;
    }
    if ('phone' in data) empFields.phone = data.phone;
    if ('photo_url' in data) empFields.photo_url = data.photo_url;
    if (Object.keys(empFields).length && ctx.actor.employeeId) {
      const oldPhoto = get('SELECT photo_url FROM employees WHERE id = ?', ctx.actor.employeeId)?.photo_url;
      update('employees', ctx.actor.employeeId, empFields);
      if ('photo_url' in empFields && empFields.photo_url !== oldPhoto) removeOwnPhoto(oldPhoto);
      audit(ctx, 'employee.profile_updated', 'employee', ctx.actor.employeeId, 'Updated own profile', empFields);
    }
    return mePayload(ctx);
  });

  r.get('/api/auth/sessions', (ctx) => listSessions(ctx.actor.id).map(s => ({ ...s, id: s.id.slice(0, 12), current: s.id === ctx.session.sid })));

  r.delete('/api/auth/sessions/:id', (ctx) => {
    const prefix = ctx.params.id;
    if (!/^[a-f0-9]{12}$/.test(prefix)) throw bad('Invalid session.');
    const s = listSessions(ctx.actor.id).find(x => x.id.startsWith(prefix));
    if (!s) throw bad('Session not found.');
    run('DELETE FROM sessions WHERE id = ? AND user_id = ?', s.id, ctx.actor.id);
    audit(ctx, 'auth.session_revoked', 'user', ctx.actor.id, 'Signed out a device');
    return { ok: true };
  });

  r.post('/api/auth/sessions/revoke-others', (ctx) => {
    revokeUserSessions(ctx.actor.id, ctx.session.sid);
    audit(ctx, 'auth.session_revoked', 'user', ctx.actor.id, 'Signed out all other devices');
    return { ok: true };
  });
}
