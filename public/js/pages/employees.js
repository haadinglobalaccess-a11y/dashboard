import { get, post, patch } from '../api.js';
import {
  h, ic, mount, $, $$, on, dataTable, formDrawer, lookup, opt, fmt, badge, prio, person, avatar, toast, toastError, confirmDialog,
  options, STATUS, errorState, skeleton, linkOut, empty, invalidateLookup, kpi, progress, todayIso
} from '../ui.js';
import { attachmentsCard, historyList, changePhoto, photoField, readPhotoField, uploadPhotoBlob } from './shared.js';

/** Main department, then any additional ones: "Graphic Designers + Video Editors". */
const deptNames = (e) => [e.department_name, ...(e.extra_department_names || [])].filter(Boolean).join(' + ');

const EMP_TYPES = [['full_time', 'Full-time'], ['part_time', 'Part-time'], ['contract', 'Contract'], ['intern', 'Intern'], ['freelance', 'Freelance']].map(([value, label]) => ({ value, label }));
const typeLabel = (v) => EMP_TYPES.find(t => t.value === v)?.label || v;

export async function openEmployeeForm(existing, me) {
  const lk = await lookup();
  const meNow = me || (await get('/auth/me'));
  const canSalary = meNow.user.role === 'super_admin' || (existing && 'salary' in existing);
  const depts = lk.departments.filter(d => meNow.user.role === 'super_admin' || meNow.deptIds.includes(d.id));
  return formDrawer({
    title: existing ? 'Edit employee' : 'Add employee', subtitle: existing ? existing.code : 'Create the employee record. Give them a login later in User Management.',
    values: existing || { employment_type: 'full_time', status: 'active', joining_date: todayIso() },
    fields: [
      { name: 'full_name', label: 'Full name', required: true },
      { name: 'designation', label: 'Designation', placeholder: 'e.g. Video Editor' },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'phone', label: 'Phone', type: 'tel' },
      { name: 'department_id', label: 'Main department', type: 'select', options: opt(depts), required: true },
      { name: 'extra_department_ids', label: 'Additional departments', type: 'multi', full: true, hint: 'Optional: other departments this person also works in. Their managers can see and assign their work too.',
        options: opt(lk.departments.filter(d => depts.some(x => x.id === d.id) || existing?.extra_department_ids?.includes(d.id))) },
      { name: 'manager_id', label: 'Reporting manager', type: 'select', options: opt(lk.employees.filter(e => e.id !== existing?.id)), placeholder: 'None' },
      { name: 'joining_date', label: 'Joining date', type: 'date' },
      { name: 'employment_type', label: 'Employment type', type: 'select', options: EMP_TYPES, required: true },
      { name: 'status', label: 'Account status', type: 'select', options: options(STATUS.employee), required: true },
      ...(canSalary ? [{ name: 'salary', label: `Monthly salary (${meNow.company.currency})`, type: 'number', min: 0, hint: 'Visible only to authorised roles.' }] : []),
      { name: 'photo', type: 'custom', html: photoField(existing?.full_name, existing?.photo_url) },
      { name: 'drive_url', label: 'Drive folder link', type: 'url', full: true, placeholder: 'https://drive.google.com/drive/folders/…' },
      { name: 'notes', label: 'Manager notes', type: 'textarea', rows: 3, hint: 'Visible to managers only.' }
    ],
    submitLabel: existing ? 'Save changes' : 'Add employee',
    onSubmit: async (v, form) => {
      const photo = await readPhotoField(form);
      if ('url' in photo) v.photo_url = photo.url;
      invalidateLookup();
      const saved = existing ? await patch(`/employees/${existing.id}`, v) : await post('/employees', v);
      if (photo.blob) {
        try { saved.photo_url = (await uploadPhotoBlob(saved.id, photo.blob)).photo_url; }
        catch (err) {
          if (existing) throw err;
          toastError(err); // the new employee is already saved; the photo can be added from their page
        }
      }
      return saved;
    }
  });
}

export async function list({ el, me, can, setCrumbs, navigate, query }) {
  setCrumbs([{ label: 'Employees' }]);
  const lk = await lookup();
  const manage = can('employees.manage');
  mount(el, h`
    <div class="page-head"><div><h1>Employees</h1><p class="desc">Your team directory. ${manage ? 'Managers see full profiles for the departments they manage.' : 'Contact details for everyone at the company.'}</p></div>
      <div class="page-actions">${manage ? h`<button class="btn primary" data-new>${ic('plus')} Add employee</button>` : ''}</div></div>
    <div class="kpis" data-depts>${lk.departments.map(() => '')}</div>
    <div data-table></div>`);
  get('/departments').then(ds => mount($('[data-depts]', el), h`${ds.map(d => h`<button class="card kpi" style="text-align:left;cursor:pointer;font:inherit;color:inherit" data-dept="${d.id}"><div class="kpi-label">${d.name}</div><div class="kpi-value">${d.employee_count}</div><div class="kpi-foot">${d.head_name ? `Head: ${d.head_name}` : 'active staff'}</div></button>`)}`)).catch(() => {});
  const table = dataTable($('[data-table]', el), {
    endpoint: '/employees', noun: 'employee', searchPlaceholder: 'Search by name, email, ID…', defaultSort: 'name',
    initialFilters: { department_id: query.get('department_id') || '' },
    filters: [
      { name: 'department_id', label: 'Department', options: opt(lk.departments) },
      { name: 'status', label: 'Status', options: options(STATUS.employee) },
      { name: 'employment_type', label: 'Type', options: EMP_TYPES }
    ],
    columns: [
      { label: 'Name', sort: 'name', render: (e) => person(e.full_name, e.photo_url, { sub: e.designation, size: '' }) },
      { label: 'ID', sort: 'code', hideSm: true, render: (e) => h`<span class="mono">${e.code}</span>` },
      { label: 'Department', sort: 'department', render: (e) => deptNames(e) || '—' },
      { label: 'Contact', hideSm: true, render: (e) => h`<div class="small truncate" style="max-width:220px">${e.email || '—'}</div><div class="xs muted">${e.phone || ''}</div>` },
      { label: 'Type', hideSm: true, render: (e) => e._limited ? h`<span class="muted">—</span>` : typeLabel(e.employment_type) },
      { label: 'Status', sort: 'status', render: (e) => badge('employee', e.status) }
    ],
    rowHref: (e) => `/employees/${e.id}`,
    emptyTitle: 'No employees yet', emptyText: 'Add your first team member.'
  });
  on(el, 'click', '[data-dept]', (e, b) => table.setFilter('department_id', b.dataset.dept));
  $('[data-new]', el)?.addEventListener('click', async () => { const r = await openEmployeeForm(null, me); if (r) { toast('Employee added'); navigate(`/employees/${r.id}`); } });
}

export async function profile({ el, params, me, setCrumbs, navigate, query, refreshMe }) {
  const id = +params.id;
  setCrumbs([{ label: 'Employees', href: '/employees' }, { label: 'Loading…' }]);
  mount(el, skeleton(6));
  let d, tab = query.get('tab') || 'overview';
  const load = async () => {
    try { d = await get(`/employees/${id}`); render(); }
    catch (e) { mount(el, errorState(e)); el.querySelector('[data-retry]')?.addEventListener('click', load); }
  };
  function header(e) {
    return h`<div class="card" style="margin-bottom:16px"><div class="card-body row wrap gap-16" style="align-items:center">
      ${avatar(e.full_name, e.photo_url, 'xl')}
      <div class="grow" style="min-width:200px"><div class="row wrap"><h1>${e.full_name}</h1>${badge('employee', e.status)}</div>
        <div class="muted mt-4">${e.designation || '—'} · ${deptNames(e) || 'No department'}${e.code ? h` · <span class="mono">${e.code}</span>` : ''}</div>
        <div class="row wrap gap-16 mt-8 small">${e.email ? h`<a href="mailto:${e.email}" class="row gap-4">${ic('mail')}${e.email}</a>` : ''}${e.phone ? h`<a href="tel:${e.phone}" class="row gap-4">${ic('phone')}${e.phone}</a>` : ''}${e.drive_url ? linkOut(e.drive_url, 'Drive folder') : ''}</div></div>
      <div class="page-actions">${e._canEdit || e.id === me.employee?.id ? h`<button class="btn" data-photo>${ic('upload')} Change photo</button>` : ''}${e._canEdit ? h`<button class="btn" data-edit>${ic('edit')} Edit</button>${e.status !== 'inactive' && e.id !== me.employee?.id ? h`<button class="btn danger" data-deactivate>Deactivate</button>` : e.status === 'inactive' ? h`<button class="btn" data-reactivate>Reactivate</button>` : ''}` : ''}</div>
    </div></div>`;
  }
  function render() {
    const e = d.employee;
    setCrumbs([{ label: 'Employees', href: '/employees' }, { label: e.full_name }]);
    if (e._limited) {
      mount(el, h`${header(e)}<div class="notice">${ic('lock')}<span>You can see this person’s contact details. Work history, attendance and performance are visible to their managers only.</span></div>`);
      return;
    }
    const m = d.metrics;
    const tabs = [['overview', 'Overview'], ['tasks', 'Tasks', d.tasks.length], ['projects', 'Projects', d.projects.length], ['work', 'Work history', d.reports.length], ['attendance', 'Attendance'], ['performance', 'Performance'], ...(d.history.length ? [['activity', 'Activity']] : [])];
    mount(el, h`${header(e)}
      <div class="tabs">${tabs.map(([k, l, n]) => h`<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}${n !== undefined ? h`<span class="n">${n}</span>` : ''}</button>`)}</div>
      <div data-tabbody></div>`);
    const tb = $('[data-tabbody]', el);
    const taskList = (rows) => rows.length ? h`<div class="card"><div class="card-body flush"><div class="list">${rows.map(t => h`<a class="list-item" href="/tasks/${t.id}" data-link><div class="grow" style="min-width:0"><div class="main-t truncate">${t.title}</div><div class="meta">${t.code}${t.project_name ? ` · ${t.project_name}` : ''}</div></div><span class="desktop-only">${prio(t.priority)}</span>${badge('task', t.status)}<span class="small muted nowrap" style="width:80px;text-align:right">${fmt.due(t.deadline)}</span></a>`)}</div></div></div>` : empty('No tasks', '', { small: true, iconName: 'tasks' });
    if (tab === 'overview') {
      mount(tb, h`<div class="kpis">
        ${kpi({ label: 'Tasks completed', value: m.tasks_completed, iconName: 'circleCheck', foot: 'Last 30 days' })}
        ${kpi({ label: 'On-time delivery', value: m.on_time_rate ?? '—', suffix: m.on_time_rate !== null ? '%' : '', iconName: 'target' })}
        ${kpi({ label: 'Open overdue', value: m.open_overdue, iconName: 'alert', alert: m.open_overdue > 0 })}
        ${kpi({ label: 'Attendance', value: m.attendance_rate ?? '—', suffix: m.attendance_rate !== null ? '%' : '', iconName: 'clock', foot: `${m.days_late} late` })}
      </div>
      <div class="grid g-side"><div class="stack gap-16">
        <div class="card"><div class="card-head"><h2>Current work</h2></div><div class="card-body flush">${d.tasks.filter(t => t.status !== 'completed').length ? h`<div class="list">${d.tasks.filter(t => t.status !== 'completed').slice(0, 6).map(t => h`<a class="list-item" href="/tasks/${t.id}" data-link><div class="grow truncate main-t">${t.title}</div>${badge('task', t.status)}<span class="small muted nowrap">${fmt.due(t.deadline)}</span></a>`)}</div>` : empty('No open tasks', '', { small: true })}</div></div>
        ${d.creatives.length ? h`<div class="card"><div class="card-head"><h2>Videos & designs</h2></div><div class="card-body flush"><div class="list">${d.creatives.slice(0, 6).map(c => h`<a class="list-item" href="/${c.kind === 'video' ? 'videos' : 'designs'}/${c.id}" data-link><span class="kind-ico ${c.kind}">${ic(c.kind === 'video' ? 'video' : 'palette')}</span><div class="grow truncate main-t">${c.title}</div>${badge('approval', c.approval_status)}</a>`)}</div></div></div>` : ''}
        ${d.trips.length ? h`<div class="card"><div class="card-head"><h2>Recent trips</h2></div><div class="card-body flush"><div class="list">${d.trips.slice(0, 6).map(t => h`<a class="list-item" href="/transport/trips/${t.id}" data-link><div class="grow truncate main-t">${t.pickup} → ${t.destination}</div><span class="small muted">${fmt.date(t.date)}</span>${badge('trip', t.status)}</a>`)}</div></div></div>` : ''}
      </div><div class="stack gap-16">
        <div class="card"><div class="card-head"><h2>Employment</h2></div><div class="card-body"><dl class="props">
          <dt>Employee ID</dt><dd class="mono">${e.code}</dd><dt>Department${e.extra_department_names?.length ? 's' : ''}</dt><dd>${deptNames(e) || '—'}</dd><dt>Designation</dt><dd>${e.designation || '—'}</dd>
          <dt>Reports to</dt><dd>${e.manager_id ? h`<a href="/employees/${e.manager_id}">${e.manager_name}</a>` : '—'}</dd><dt>Joined</dt><dd>${fmt.date(e.joining_date)}</dd><dt>Type</dt><dd>${typeLabel(e.employment_type)}</dd>
          ${'salary' in e ? h`<dt>Salary</dt><dd>${fmt.money(e.salary, me.company.currency)} <span class="xs muted">/ month</span></dd>` : ''}
          <dt>Login</dt><dd>${e.user_id ? h`<span class="badge good">Has login</span>` : h`<span class="badge">No login</span>`}</dd>
        </dl>${e.notes ? h`<div class="mt-16"><div class="xs muted">Manager notes</div><div class="prose small mt-4">${e.notes}</div></div>` : ''}</div></div>
        <div data-docs></div>
      </div></div>`);
      const loadDocs = () => get('/attachments', { entity: 'employee', entity_id: id })
        .then(rows => { const box = $('[data-docs]', el); if (box) mount(box, attachmentsCard('employee', id, rows, { canAdd: !!e._canEdit, reload: loadDocs, title: 'Documents', hint: 'Contracts, IDs and other HR files — visible to this person and their managers.' })); })
        .catch(() => {});
      loadDocs();
    } else if (tab === 'tasks') mount(tb, taskList(d.tasks));
    else if (tab === 'projects') mount(tb, d.projects.length ? h`<div class="card"><div class="card-body flush"><div class="list">${d.projects.map(p => h`<a class="list-item" href="/projects/${p.id}" data-link><div class="grow" style="min-width:0"><div class="main-t truncate">${p.name}</div><div class="meta">${p.client_name || ''}</div></div><div style="width:120px" class="desktop-only">${progress(p.progress)}</div>${badge('project', p.status)}</a>`)}</div></div></div>` : empty('No projects', '', { small: true }));
    else if (tab === 'work') mount(tb, d.reports.length ? h`<div class="card"><div class="card-body flush"><div class="list">${d.reports.map(r => h`<a class="list-item" href="/reports/daily?open=${r.id}" data-link><span class="small nowrap" style="width:90px">${fmt.date(r.date)}</span><div class="grow truncate">${r.description}</div><span class="small muted desktop-only">${fmt.hours(r.hours)}</span>${badge('report', r.status)}</a>`)}</div></div></div>` : empty('No reports yet', '', { small: true, iconName: 'report' }));
    else if (tab === 'attendance') {
      const counts = {};
      d.attendance.forEach(a => { counts[a.status] = (counts[a.status] || 0) + 1; });
      mount(tb, h`<div class="kpis">${['present', 'late', 'half_day', 'on_leave'].map(s => h`<div class="card kpi"><div class="kpi-label">${STATUS.attendance[s][0]}</div><div class="kpi-value">${counts[s] || 0}</div><div class="kpi-foot">Last 60 days</div></div>`)}</div>
        <div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Status</th><th>Check-in</th><th>Check-out</th><th>Worked</th></tr></thead><tbody>${d.attendance.map(a => h`<tr><td>${fmt.dateLong(a.date)}</td><td>${badge('attendance', a.status)}</td><td class="tnum">${a.check_in || '—'}</td><td class="tnum">${a.check_out || '—'}</td><td class="tnum">${fmt.mins(a.minutes)}</td></tr>`)}</tbody></table></div></div>`);
    } else if (tab === 'performance') {
      mount(tb, h`<div class="notice info" style="margin-bottom:16px">${ic('info')}<span>Performance looks at delivery, quality and reliability over ${fmt.date(d.range.from)} – ${fmt.date(d.range.to)}. Hours logged are shown for workload context only and are not a quality score.</span></div>
        <div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>Metric</th><th>Value</th><th class="hide-sm">How it’s measured</th></tr></thead><tbody>
        ${d.metricDefinitions.map(x => h`<tr><td style="font-weight:550">${x.label}</td><td class="tnum">${m[x.key] === null || m[x.key] === undefined ? '—' : x.key.endsWith('rate') ? `${m[x.key]}%` : m[x.key]}</td><td class="hide-sm small muted">${x.definition}</td></tr>`)}
        <tr><td style="font-weight:550">Hours logged <span class="xs muted">(context)</span></td><td class="tnum">${fmt.hours(m.hours_logged)}</td><td class="hide-sm small muted">From daily reports. Not used to judge quality.</td></tr>
        </tbody></table></div></div>`);
    } else if (tab === 'activity') mount(tb, h`<div class="card"><div class="card-body">${historyList(d.history)}</div></div>`);
    $$('[data-tab]', el).forEach(b => b.onclick = () => { tab = b.dataset.tab; history.replaceState({}, '', `/employees/${id}?tab=${tab}`); render(); });
  }
  on(el, 'click', '[data-photo]', async () => { if (await changePhoto(d.employee, { own: id === me.employee?.id })) { invalidateLookup(); if (id === me.employee?.id) await refreshMe(); load(); } });
  on(el, 'click', '[data-edit]', async () => { if (await openEmployeeForm(d.employee, me)) { toast('Employee updated'); load(); } });
  on(el, 'click', '[data-deactivate]', async () => {
    if (!(await confirmDialog({ title: `Deactivate ${d.employee.full_name}?`, body: 'Their login is disabled and they’re signed out everywhere. Records and history are kept. You can reactivate later.', confirm: 'Deactivate', danger: true }))) return;
    try { await patch(`/employees/${id}`, { status: 'inactive' }); invalidateLookup(); toast('Employee deactivated'); load(); } catch (err) { toastError(err); }
  });
  on(el, 'click', '[data-reactivate]', async () => { try { await patch(`/employees/${id}`, { status: 'active' }); invalidateLookup(); toast('Employee reactivated. Re-enable their login in User Management if needed.'); load(); } catch (err) { toastError(err); } });
  void navigate;
  await load();
}
