import { get, post, patch, del, download } from '../api.js';
import {
  h, ic, mount, $, $$, on, dataTable, formDrawer, lookup, opt, fmt, badge, person, toast, toastError, confirmDialog, options, STATUS,
  errorState, skeleton, empty, openRawOverlay, invalidateLookup, popMenu, readForm, esc, raw
} from '../ui.js';

const ROLES = [{ value: 'super_admin', label: 'Super Admin' }, { value: 'manager', label: 'Manager' }, { value: 'dept_manager', label: 'Department Manager' }, { value: 'employee', label: 'Employee' }];
const ROLE_HELP = h`<div class="notice info" style="margin-bottom:14px">${ic('shield')}<div class="small"><b>Super Admin</b> — everything, incl. users & settings. <b>Manager</b> — the departments ticked below: assign work, approve, manage projects & clients.
  <b>Department Manager</b> — their own department (plus any ticked). <b>Employee</b> — their own work, reports and attendance.</div></div>`;

function showPassword(title, email, pw) {
  const o = openRawOverlay(h`<div class="modal" role="dialog" aria-modal="true" aria-label="${title}"><div class="modal-body"><h2>${title}</h2>
    <p class="muted small mt-4">Share this temporary password with ${email} privately. It’s shown only once — they’ll be asked to choose their own password at first sign-in.</p>
    <div class="row mt-16"><input class="input grow mono" readonly value="${pw}" data-pw aria-label="Temporary password"><button class="btn" data-copy>${ic('link')} Copy</button></div></div>
    <div class="modal-foot"><button class="btn primary" data-x>Done</button></div></div>`);
  $('[data-copy]', o.ov).onclick = async () => { try { await navigator.clipboard.writeText(pw); toast('Copied'); } catch { $('[data-pw]', o.ov).select(); } };
  $('[data-x]', o.ov).onclick = () => o.close();
}

async function userForm(existing) {
  const lk = await lookup(true);
  const emps = await get('/employees', { pageSize: 200, include_inactive: 1 });
  const users = await get('/users');
  const taken = new Set(users.rows.map(u => u.employee_id).filter(id => id && id !== existing?.employee_id));
  return formDrawer({
    title: existing ? `Edit login — ${existing.email}` : 'Create login', subtitle: existing ? existing.role_label : 'Give an employee access to the system',
    extra: ROLE_HELP,
    values: existing ? { ...existing } : { role: 'employee', status: 'active' },
    fields: [
      { name: 'employee_id', label: 'Employee', type: 'select', options: emps.rows.filter(e => !taken.has(e.id)).map(e => ({ value: e.id, label: `${e.full_name} — ${e.department_name || ''}` })), placeholder: 'Select employee', full: true,
        onChange: (v, form) => { const e = emps.rows.find(x => String(x.id) === v); if (e?.email && !form.elements.email.value) form.elements.email.value = e.email; if (e && form.elements.full_name) form.elements.full_name.value = e.full_name; } },
      ...(existing?.employee_id ? [{ name: 'full_name', label: 'Name (shown on their dashboard)', type: 'text', required: true, full: true }] : []),
      { name: 'email', label: 'Sign-in email', type: 'email', required: true },
      { name: 'role', label: 'Role', type: 'select', options: ROLES, required: true },
      { name: 'status', label: 'Status', type: 'select', options: options(STATUS.user), required: true },
      { name: 'department_ids', label: 'Managed departments (Managers / Department Managers)', type: 'multi', options: opt(lk.departments) },
      ...(!existing ? [{ name: 'password', label: 'Initial password (optional)', type: 'password', hint: 'Leave empty to generate a secure temporary password.', autocomplete: 'new-password', full: true }] : [])
    ],
    submitLabel: existing ? 'Save' : 'Create login',
    onSubmit: (v) => existing ? patch(`/users/${existing.id}`, v) : post('/users', v)
  });
}

// One dialog to give every employee without a login access, all with one starting password.
async function bulkLogins() {
  const [emps, users] = await Promise.all([get('/employees', { pageSize: 200 }), get('/users')]);
  const taken = new Set(users.rows.map(u => u.employee_id));
  const list = emps.rows.filter(e => !taken.has(e.id));
  const teamRoles = ROLES.filter(r => r.value !== 'super_admin');
  return new Promise((resolve) => {
    const o = openRawOverlay(h`<div class="modal" role="dialog" aria-modal="true" aria-label="Create team logins" style="max-width:640px"><form data-bulk novalidate><div class="modal-body">
      <h2>Create team logins</h2>
      <p class="muted small mt-4">Every employee below gets a login with their own email as the sign-in email and the starting password you choose. Each person must set their own password at first sign-in, and can change their email from their profile.</p>
      ${list.length ? h`<div class="list mt-16" style="max-height:46vh;overflow:auto">${list.map(e => h`<label class="list-item" style="gap:10px">
          <input type="checkbox" data-emp="${e.id}" ${e.email ? 'checked' : 'disabled'}>
          <div class="grow" style="min-width:0"><div class="main-t">${e.full_name}</div><div class="meta">${e.email || 'No email on record: add one in Employees first'}${e.department_name ? ` · ${e.department_name}` : ''}${e.designation ? ` · ${e.designation}` : ''}</div></div>
          <select class="input" style="width:auto" data-role="${e.id}" aria-label="Role for ${e.full_name}">${teamRoles.map(r => h`<option value="${r.value}" ${r.value === 'employee' ? 'selected' : ''}>${r.label}</option>`)}</select>
        </label>`)}</div>
        <div class="field mt-16"><label for="b_pw">Starting password for everyone</label><input class="input" id="b_pw" name="password" type="password" autocomplete="new-password" required><span class="hint">At least 10 characters with letters and numbers.</span></div>`
      : h`<p class="mt-16">Every employee already has a login.</p>`}
    </div><div class="modal-foot"><button class="btn" type="button" data-x>Cancel</button>${list.length ? h`<button class="btn primary" type="submit">Create logins</button>` : ''}</div></form></div>`, { onClose: () => resolve(null) });
    const close = (v) => { resolve(v); o.close(); };
    $('[data-x]', o.ov).onclick = () => close(null);
    $('[data-bulk]', o.ov).onsubmit = async (ev) => {
      ev.preventDefault();
      const items = $$('[data-emp]:checked', o.ov).map(c => ({ employee_id: +c.dataset.emp, role: $(`[data-role="${c.dataset.emp}"]`, o.ov).value }));
      if (!items.length) return toast('Tick at least one employee', 'bad');
      try { close(await post('/users/bulk', { password: ev.target.password.value, items })); }
      catch (err) { toastError(err); }
    };
  });
}

export async function users({ el, me, setCrumbs, can }) {
  setCrumbs([{ label: 'User Management' }]);
  if (!can('users.manage')) return mount(el, empty('No access', '', { iconName: 'lock' }));
  mount(el, h`<div class="page-head"><div><h1>User Management</h1><p class="desc">Logins, roles and permissions. Access is enforced on the server — hiding a button never grants or removes access on its own.</p></div>
    <div class="page-actions"><a class="btn" href="/admin/audit">${ic('activity')} Audit log</a><button class="btn" data-bulk-open>${ic('plus')} Team logins</button><button class="btn primary" data-new>${ic('plus')} Create login</button></div></div><div data-table></div>`);
  let rows = [];
  const table = dataTable($('[data-table]', el), {
    endpoint: '/users', noun: 'user', searchPlaceholder: 'Search users…',
    filters: [{ name: 'role', label: 'Role', options: ROLES }, { name: 'status', label: 'Status', options: options(STATUS.user) }],
    columns: [
      { label: 'User', render: (u) => person(u.full_name || u.email, u.photo_url, { sub: u.email, size: '' }) },
      { label: 'Role', render: (u) => h`<span class="badge ${u.role === 'super_admin' ? 'violet' : u.role === 'employee' ? '' : 'accent'} plain">${u.role_label}</span>` },
      { label: 'Scope', hideSm: true, render: (u) => u.role === 'super_admin' ? h`<span class="small muted">Everything</span>` : u.role === 'employee' ? h`<span class="small muted">Own work</span>` : h`<span class="small">${u.department_ids.length ? `${u.department_ids.length} dept${u.department_ids.length > 1 ? 's' : ''}` : ''}${u.role === 'dept_manager' ? `${u.department_ids.length ? ' + ' : ''}${u.department_name || 'own'}` : ''}</span>` },
      { label: 'Last sign-in', hideSm: true, render: (u) => u.last_login_at ? fmt.ago(u.last_login_at) : h`<span class="muted small">Never</span>` },
      { label: 'Status', render: (u) => h`${badge('user', u.status)}${u.must_change_password ? h` <span class="badge warn plain">Temp password</span>` : ''}${u.locked_until && Date.parse(u.locked_until + 'Z') > Date.now() ? h` <span class="badge bad plain">Locked</span>` : ''}` },
      { label: '', cls: 'right', render: (u) => h`<button class="icon-btn" data-menu="${u.id}" aria-label="Actions">${ic('more')}</button>` }
    ],
    onLoad: (d) => { rows = d.rows; },
    onRow: async (u) => { if (await userForm(u)) { toast('User updated'); table.reload(); } }
  });
  on(el, 'click', '[data-menu]', (e, b) => {
    const u = rows.find(x => x.id === +b.dataset.menu);
    popMenu(b, [
      { label: 'Edit role & access', icon: 'edit', onClick: async () => { if (await userForm(u)) { toast('User updated'); table.reload(); } } },
      { label: 'Reset password', icon: 'key', onClick: async () => {
        if (!(await confirmDialog({ title: `Reset password for ${u.email}?`, body: 'They will be signed out everywhere and must set a new password at next sign-in.', confirm: 'Reset password' }))) return;
        try { const r = await post(`/users/${u.id}/reset-password`); showPassword('Temporary password', u.email, r.temporaryPassword); table.reload(); } catch (err) { toastError(err); }
      } },
      { label: `Sign out of all devices (${u.active_sessions})`, icon: 'logout', onClick: async () => { try { await post(`/users/${u.id}/revoke-sessions`); toast('Signed out everywhere'); table.reload(); } catch (err) { toastError(err); } } },
      '-',
      u.status === 'active'
        ? { label: 'Disable login', icon: 'lock', onClick: async () => { if (await confirmDialog({ title: `Disable ${u.email}?`, body: 'They will be signed out immediately and cannot sign in until re-enabled.', confirm: 'Disable', danger: true })) { try { await patch(`/users/${u.id}`, { status: 'disabled' }); toast('Login disabled'); table.reload(); } catch (err) { toastError(err); } } } }
        : { label: 'Enable login', icon: 'check', onClick: async () => { try { await patch(`/users/${u.id}`, { status: 'active' }); toast('Login enabled'); table.reload(); } catch (err) { toastError(err); } } }
    ]);
  });
  $('[data-new]', el).onclick = async () => {
    const r = await userForm();
    if (r) { table.reload(); if (r.temporaryPassword) showPassword(r.generated ? 'Login created' : 'Login created — initial password', r.user.email, r.temporaryPassword); }
  };
  $('[data-bulk-open]', el).onclick = async () => {
    try {
      const r = await bulkLogins();
      if (!r) return;
      table.reload();
      toast(`${r.created.length} login${r.created.length === 1 ? '' : 's'} created${r.skipped.length ? ` · ${r.skipped.length} skipped` : ''}`);
      for (const s of r.skipped) toast(`${s.name || 'Employee'}: ${s.reason}`, 'bad');
    } catch (err) { toastError(err); }
  };
  void me;
}

export async function auditLog({ el, setCrumbs, can }) {
  setCrumbs([{ label: 'User Management', href: '/admin/users' }, { label: 'Audit log' }]);
  if (!can('audit.view')) return mount(el, empty('No access', '', { iconName: 'lock' }));
  mount(el, h`<div class="page-head"><div><h1>Audit log</h1><p class="desc">Append-only record of sign-ins, changes, approvals and corrections — who did what, and when.</p></div></div><div data-table></div>`);
  const ENT = ['user', 'employee', 'task', 'project', 'client', 'creative', 'work_report', 'attendance', 'leave', 'trip', 'vehicle', 'settings', 'department'].map(v => ({ value: v, label: fmt.label(v) }));
  dataTable($('[data-table]', el), {
    endpoint: '/audit', noun: 'entry', nounPlural: 'entries', searchPlaceholder: 'Search summary or user…', pageSize: 50,
    filters: [{ name: 'entity', label: 'Record type', options: ENT }, { name: 'action', label: 'Action', options: [{ value: 'auth', label: 'Sign-in & security' }, { value: 'user', label: 'User changes' }, { value: 'attendance', label: 'Attendance' }, { value: 'creative', label: 'Approvals (creative)' }] }],
    columns: [
      { label: 'When', render: (a) => h`<span class="nowrap small">${fmt.datetime(a.created_at)}</span>` },
      { label: 'User', render: (a) => h`<span class="small">${a.user_name || a.user_email || h`<span class="muted">—</span>`}</span>` },
      { label: 'Action', render: (a) => h`<span class="mono">${a.action}</span>` },
      { label: 'Summary', render: (a) => h`<span class="small">${a.summary || ''}</span>${a.entity ? h`<div class="xs muted">${fmt.label(a.entity)}${a.entity_id ? ` #${a.entity_id}` : ''}</div>` : ''}` },
      { label: 'IP', hideSm: true, render: (a) => h`<span class="mono xs muted">${a.ip || ''}</span>` }
    ]
  });
}

export async function settings({ el, setCrumbs, can, navigate, refreshMe }) {
  setCrumbs([{ label: 'Settings' }]);
  if (!can('settings.manage')) return navigate('/profile', { replace: true });
  mount(el, skeleton(5));
  let d, depts;
  async function load() {
    try { [d, depts] = await Promise.all([get('/settings'), get('/departments')]); render(); }
    catch (e) { mount(el, errorState(e)); el.querySelector('[data-retry]')?.addEventListener('click', load); }
  }
  on(el, 'click', '[data-dl]', (e, b) => download(`/settings/backup/${b.dataset.dl}`, null, b.dataset.dl).catch(toastError));
  const field = (name, label, type = 'text', hint = '', extra = '') => h`<div class="field"><label for="s_${name}">${label}</label><input class="input" id="s_${name}" name="${name}" type="${type}" value="${d.settings[name] ?? ''}" ${raw(extra)}>${hint ? h`<span class="hint">${hint}</span>` : ''}</div>`;
  function render() {
    const s = d.settings, i = d.integrations;
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const weekend = new Set(String(s.weekend_days).split(',').filter(Boolean));
    mount(el, h`<div class="page-head"><div><h1>System Settings</h1><p class="desc">Company details, attendance policy, leave, integrations and backups.</p></div><div class="page-actions"><a class="btn" href="/profile">${ic('user')} My account</a></div></div>
      <div class="grid g-side">
        <form class="stack gap-16" data-form novalidate>
          <div class="card"><div class="card-head"><h2>Company</h2></div><div class="card-body form-grid">${field('company_name', 'Company name')}${field('currency', 'Currency code', 'text', 'e.g. PKR, USD, AED')}${field('timezone', 'Time zone', 'text', 'IANA name, e.g. Asia/Karachi. Used for “today”, check-in times and deadlines.')}</div></div>
          <div class="card"><div class="card-head"><h2>Attendance policy</h2></div><div class="card-body form-grid">
            ${field('work_start', 'Work day starts', 'time')}${field('late_grace_minutes', 'Late grace (minutes)', 'number', 'Check-ins after start + grace are marked Late.', 'min="0" max="240"')}
            ${field('half_day_hours', 'Half-day threshold (hours)', 'number', 'Worked less than this → Half Day.', 'min="0" max="12" step="0.5"')}${field('full_day_hours', 'Full day (hours)', 'number', '', 'min="1" max="16" step="0.5"')}
            <div class="field full"><label>Weekend days</label><div class="row wrap">${days.map((n, k) => h`<label class="chip"><input type="checkbox" data-weekend value="${k}" ${weekend.has(String(k)) ? 'checked' : ''}> ${n}</label>`)}</div></div>
            <div class="field full"><label>Location tracking</label><div class="notice">${ic('lock')}<span class="small">Disabled. The system records only the check-in/out times employees submit. GPS or biometric capture is not built in and must not be added without a written company policy and employee notice.</span></div></div>
          </div></div>
          <div class="card"><div class="card-head"><h2>Leave, deadlines & privacy</h2></div><div class="card-body form-grid">
            ${field('annual_leave_days', 'Annual leave allowance (days)', 'number', '', 'min="0" max="60"')}${field('deadline_reminder_hours', 'Deadline reminder window (hours)', 'number', 'Assignees are notified this long before a deadline.', 'min="1" max="168"')}
            <div class="field full"><label class="row" style="font-weight:500;color:var(--ink)"><input type="checkbox" name="salary_visible_to_managers" ${s.salary_visible_to_managers === 'true' ? 'checked' : ''}> Let Managers see salaries of employees in their departments</label><span class="hint">Off by default — only Super Admins see salaries.</span></div>
          </div></div>
          <div class="card"><div class="card-head"><div><h2>Google Drive</h2><div class="sub">Link-based workflow (works without API keys)</div></div></div><div class="card-body stack">
            ${field('drive_root_url', 'Company workspace folder', 'url', 'Paste the shared “COMPANY WORKSPACE” folder link. Records link to subfolders inside it.')}
            <div class="notice ${i.googleDrive.apiConfigured ? 'good' : ''}">${ic('drive')}<div class="small">${i.googleDrive.note}<br>Recommended structure: 01_Management · 02_Employees · 03_Clients · 04_Active_Projects · 05_Video_Production · 06_Graphic_Design · 07_Approved_Content · 08_Driver_Documents · 09_Daily_Reports · 10_Archives. Inside each project: Raw Files · Working Files · Internal Review · Submitted for Approval · Revisions · Final Approved.</div></div>
          </div></div>
          <div class="row" style="justify-content:flex-end"><button class="btn primary lg" type="submit">Save settings</button></div>
        </form>
        <div class="stack gap-16">
          <div class="card"><div class="card-head"><h2>Departments</h2><button class="btn sm" data-adddept>${ic('plus')} Add</button></div><div class="card-body flush"><div class="list">${depts.map(x => h`<div class="list-item"><div class="grow" style="min-width:0"><div class="main-t">${x.name}</div><div class="meta">${x.employee_count} active · head: ${x.head_name || '—'}</div></div><button class="icon-btn" data-dept="${x.id}" aria-label="Edit ${x.name}">${ic('edit')}</button></div>`)}</div></div></div>
          <div class="card"><div class="card-head"><h2>Integrations</h2></div><div class="card-body"><dl class="props">
            <dt>Email</dt><dd>${i.email.configured ? h`<span class="badge good">${i.email.provider}</span>` : h`<span class="badge">Not configured</span>`}<div class="xs muted mt-4">Set EMAIL_PROVIDER in .env. In-app notifications always work.</div></dd>
            <dt>Google Drive API</dt><dd>${i.googleDrive.apiConfigured ? h`<span class="badge info">Credentials present</span>` : h`<span class="badge">Not connected</span>`}<div class="xs muted mt-4">Drive links work without it.</div></dd>
          </dl></div></div>
          <div class="card"><div class="card-head"><div><h2>Backups</h2><div class="sub">A backup is taken automatically each day (last 14 kept)</div></div><button class="btn sm" data-backup>${ic('database')} Back up now</button></div><div class="card-body flush">
            ${d.backups.length ? h`<div class="list">${d.backups.map(b => h`<div class="list-item"><div class="grow mono xs truncate">${b.name}</div><span class="xs muted">${fmt.bytes(b.size)}</span><button class="btn sm ghost" data-dl="${b.name}">${ic('download')}</button></div>`)}</div>` : h`<p class="muted small" style="padding:0 16px 12px">No backups yet.</p>`}
            <p class="xs muted" style="padding:4px 16px 12px">Copy backups off the server regularly (see README → Backups).</p></div></div>
          <div class="card"><div class="card-head"><h2>System</h2></div><div class="card-body"><dl class="props"><dt>Node.js</dt><dd class="mono xs">${d.system.node}</dd><dt>Environment</dt><dd>${d.system.env}</dd><dt>Upload limit</dt><dd>${d.system.maxUploadMb} MB</dd></dl></div></div>
        </div>
      </div>`);
    $('[data-form]', el).onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      const body = {};
      for (const k of ['company_name', 'currency', 'timezone', 'work_start', 'late_grace_minutes', 'half_day_hours', 'full_day_hours', 'annual_leave_days', 'deadline_reminder_hours', 'drive_root_url']) body[k] = f.elements[k].value === '' ? null : f.elements[k].value;
      body.weekend_days = $$('[data-weekend]:checked', f).map(c => c.value).join(',') || '0';
      body.salary_visible_to_managers = f.elements.salary_visible_to_managers.checked ? 'true' : 'false';
      try {
        await patch('/settings', body);
        toast('Settings saved');
        const me = await refreshMe();
        const name = me?.company?.name;
        if (name) { const b = $('.brand-name'); if (b) b.textContent = name; }
      }
      catch (err) { toastError(err); }
    };
    $('[data-backup]', el).onclick = async () => { try { const b = await post('/settings/backup'); toast(`Backup created (${fmt.bytes(b.size)})`); load(); } catch (err) { toastError(err); } };
    const deptForm = async (x) => {
      const lk = await lookup();
      return formDrawer({ title: x ? `Edit ${x.name}` : 'Add department', values: x || {}, fields: [{ name: 'name', label: 'Name', required: true, full: true }, { name: 'head_id', label: 'Department head', type: 'select', options: opt(lk.employees), placeholder: 'None' }, { name: 'description', label: 'Description', type: 'textarea', rows: 2 }],
        onSubmit: (v) => { invalidateLookup(); return x ? patch(`/departments/${x.id}`, v) : post('/departments', v); } });
    };
    $('[data-adddept]', el).onclick = async () => { if (await deptForm()) { toast('Department added'); load(); } };
    $$('[data-dept]', el).forEach(b => b.onclick = async () => { if (await deptForm(depts.find(x => x.id === +b.dataset.dept))) { toast('Department updated'); load(); } });
  }
  void del; void readForm; void esc;
  await load();
}
