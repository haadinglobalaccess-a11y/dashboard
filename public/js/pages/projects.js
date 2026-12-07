import { get, post, patch, del } from '../api.js';
import {
  h, ic, mount, $, $$, on, dataTable, formDrawer, lookup, opt, fmt, badge, prio, person, avatars, toast, toastError, confirmDialog,
  options, STATUS, PRIORITY, errorState, skeleton, linkOut, empty, invalidateLookup, progress, todayIso, popMenu, safeUrl
} from '../ui.js';
import { attachmentsCard, historyList } from './shared.js';
import { openTaskForm } from './tasks.js';
import { openCreativeForm } from './creatives.js';

const prioOpts = Object.entries(PRIORITY).map(([value, label]) => ({ value, label }));

export async function openProjectForm(existing, preset = {}) {
  const lk = await lookup();
  const me = await get('/auth/me');
  const depts = lk.departments.filter(d => me.user.role === 'super_admin' || me.deptIds.includes(d.id));
  return formDrawer({
    title: existing ? 'Edit project' : 'New project', subtitle: existing?.code || 'Group tasks, videos and designs for a client',
    values: existing ? { ...existing, member_ids: existing.members.map(m => m.id) } : { priority: 'medium', status: 'active', progress_mode: 'auto', start_date: todayIso(), ...preset },
    fields: [
      { name: 'name', label: 'Project name', required: true, full: true },
      { name: 'client_id', label: 'Client', type: 'select', options: opt(lk.clients), placeholder: 'Internal project' },
      { name: 'department_id', label: 'Department', type: 'select', options: opt(depts), required: true },
      { name: 'manager_id', label: 'Project manager', type: 'select', options: opt(lk.employees), placeholder: 'None' },
      { name: 'priority', label: 'Priority', type: 'select', options: prioOpts, required: true },
      { name: 'start_date', label: 'Start date', type: 'date' },
      { name: 'deadline', label: 'Deadline', type: 'date' },
      { name: 'status', label: 'Status', type: 'select', options: options(STATUS.project), required: true },
      { name: 'progress_mode', label: 'Progress', type: 'select', options: [{ value: 'auto', label: 'Automatic (from tasks & creatives)' }, { value: 'manual', label: 'Set manually' }], required: true },
      ...(existing ? [{ name: 'progress', label: 'Manual progress %', type: 'number', min: 0, max: 100, hint: 'Used only when progress is set manually.' }] : []),
      { name: 'drive_url', label: 'Google Drive folder', type: 'url', full: true, placeholder: 'https://drive.google.com/drive/folders/…', hint: 'Suggested subfolders: Raw Files, Working Files, Internal Review, Submitted for Approval, Revisions, Final Approved.' },
      { name: 'member_ids', label: 'Assigned employees', type: 'multi', options: lk.employees.map(e => ({ value: e.id, label: e.name, group: e.department })) },
      { name: 'description', label: 'Description', type: 'textarea', rows: 4 }
    ],
    submitLabel: existing ? 'Save changes' : 'Create project',
    onSubmit: (v) => { invalidateLookup(); return existing ? patch(`/projects/${existing.id}`, v) : post('/projects', v); }
  });
}

export async function list({ el, can, setCrumbs, navigate }) {
  setCrumbs([{ label: 'Projects' }]);
  const lk = await lookup();
  const manage = can('projects.manage');
  mount(el, h`<div class="page-head"><div><h1>Projects</h1><p class="desc">Client projects with linked tasks, videos and designs. Progress updates automatically as work is completed.</p></div>
    <div class="page-actions">${manage ? h`<button class="btn primary" data-new>${ic('plus')} New project</button>` : ''}</div></div><div data-table></div>`);
  dataTable($('[data-table]', el), {
    endpoint: '/projects', noun: 'project', searchPlaceholder: 'Search projects or clients…', initialFilters: { active: '1' },
    filters: [
      { name: 'active', label: 'Show', options: [{ value: '1', label: 'Open projects' }] },
      { name: 'status', label: 'Status', options: options(STATUS.project) },
      { name: 'client_id', label: 'Client', options: opt(lk.clients) },
      { name: 'department_id', label: 'Department', options: opt(lk.departments) },
      { name: 'priority', label: 'Priority', options: prioOpts }
    ],
    columns: [
      { label: 'Project', sort: 'name', cls: 'title-cell', render: (p) => h`<div class="truncate">${p.name}</div><div class="sub truncate">${p.code} · ${p.client_name || 'Internal'}</div>` },
      { label: 'Department', hideSm: true, render: (p) => p.department_name || '—' },
      { label: 'Manager', hideSm: true, render: (p) => p.manager_name || h`<span class="muted">—</span>` },
      { label: 'Priority', sort: 'priority', hideSm: true, render: (p) => prio(p.priority) },
      { label: 'Progress', sort: 'progress', render: (p) => h`<div style="width:130px">${progress(p.progress)}</div>` },
      { label: 'Status', sort: 'status', render: (p) => h`${badge('project', p.status)}${p.overdue_count ? h` <span class="badge bad">${p.overdue_count} overdue</span>` : ''}` },
      { label: 'Deadline', sort: 'deadline', render: (p) => p.deadline ? h`<span class="nowrap ${p.deadline < todayIso() && !['completed', 'cancelled'].includes(p.status) ? 'overdue-text' : ''}">${fmt.date(p.deadline)}</span>` : '—' }
    ],
    rowHref: (p) => `/projects/${p.id}`, emptyTitle: 'No projects yet', emptyText: manage ? 'Create a project for a client.' : 'You’ll see projects you’re part of here.'
  });
  $('[data-new]', el)?.addEventListener('click', async () => { const p = await openProjectForm(); if (p) { toast('Project created'); navigate(`/projects/${p.id}`); } });
}

function timeline(p) {
  if (!p.start_date || !p.deadline) return h`<p class="muted small">Add a start date and deadline to see the timeline.</p>`;
  const start = Date.parse(p.start_date), end = Date.parse(p.deadline), now = Date.parse(todayIso());
  const span = Math.max(1, end - start);
  const elapsed = Math.max(0, Math.min(100, Math.round(((now - start) / span) * 100)));
  const daysLeft = Math.round((end - now) / 864e5);
  const behind = elapsed - p.progress >= 25 && !['completed', 'cancelled'].includes(p.status);
  return h`<div class="small row between"><span>${fmt.date(p.start_date)}</span><span class="${daysLeft < 0 && p.status !== 'completed' ? 'overdue-text' : 'muted'}">${p.status === 'completed' ? 'Completed' : daysLeft < 0 ? `${-daysLeft} days past deadline` : `${daysLeft} days left`}</span><span>${fmt.date(p.deadline)}</span></div>
    <div style="position:relative;margin-top:10px">
      <div class="progress" style="height:10px"><span style="width:${p.progress}%"></span></div>
      <div style="position:absolute;top:-4px;left:calc(${elapsed}% - 1px);width:2px;height:18px;background:var(--ink)" title="Today"></div>
    </div>
    <div class="xs muted mt-8">Bar = work done (${p.progress}%) · marker = time elapsed (${elapsed}%)${behind ? h` · <span class="overdue-text">behind schedule</span>` : ''}</div>`;
}

export async function detail({ el, params, setCrumbs, navigate, can }) {
  const id = +params.id;
  setCrumbs([{ label: 'Projects', href: '/projects' }, { label: 'Loading…' }]);
  mount(el, skeleton(6));
  let d, tab = 'tasks';
  const load = async () => {
    try { d = await get(`/projects/${id}`); render(); }
    catch (e) { mount(el, errorState(e)); el.querySelector('[data-retry]')?.addEventListener('click', load); }
  };
  function render() {
    const p = d.project;
    setCrumbs([{ label: 'Projects', href: '/projects' }, { label: p.name }]);
    const videos = d.creatives.filter(c => c.kind === 'video'), designs = d.creatives.filter(c => c.kind === 'design');
    mount(el, h`
      <div class="detail-head"><div style="min-width:0"><div class="code">${p.code}${p.client_id ? h` · <a href="/clients/${p.client_id}">${p.client_name}</a>` : ' · Internal'}</div><h1 class="mt-4">${p.name}</h1>
        <div class="row wrap mt-8">${badge('project', p.status)}${prio(p.priority)}<span class="small muted">${p.department_name || ''}</span></div></div>
        <div class="page-actions">${p.drive_url ? h`<a class="btn" href="${safeUrl(p.drive_url)}" target="_blank" rel="noopener noreferrer">${ic('drive')} Drive folder</a>` : ''}
          ${can('tasks.manage') ? h`<button class="btn" data-add>${ic('plus')} Add</button>` : ''}${p._canEdit ? h`<button class="btn" data-edit>${ic('edit')} Edit</button>` : ''}</div></div>
      <div class="grid g-side">
        <div class="stack gap-16">
          <div class="card"><div class="card-head"><h2>Progress & timeline</h2><span class="small muted">${p.progress_mode === 'auto' ? 'Automatic' : 'Manual'}</span></div><div class="card-body">${timeline(p)}</div></div>
          <div>
            <div class="tabs">${[['tasks', 'Tasks', d.tasks.length], ['videos', 'Videos', videos.length], ['designs', 'Designs', designs.length], ['files', 'Files', d.attachments.length], ['activity', 'Activity']].map(([k, l, n]) => h`<button data-tab="${k}" class="${tab === k ? 'on' : ''}">${l}${n !== undefined ? h`<span class="n">${n}</span>` : ''}</button>`)}</div>
            <div data-tb></div>
          </div>
        </div>
        <div class="stack gap-16">
          <div class="card"><div class="card-head"><h2>Details</h2></div><div class="card-body"><dl class="props">
            <dt>Client</dt><dd>${p.client_id ? h`<a href="/clients/${p.client_id}">${p.client_name}</a>` : 'Internal'}</dd>
            <dt>Project manager</dt><dd>${p.manager_id ? person(p.manager_name, null, { href: `/employees/${p.manager_id}` }) : '—'}</dd>
            <dt>Department</dt><dd>${p.department_name || '—'}</dd><dt>Start</dt><dd>${fmt.date(p.start_date)}</dd><dt>Deadline</dt><dd>${fmt.date(p.deadline)}</dd>
            <dt>Drive</dt><dd>${linkOut(p.drive_url, 'Project folder')}</dd>
          </dl></div></div>
          <div class="card"><div class="card-head"><h2>Team <span class="muted" style="font-weight:400">${p.members.length}</span></h2></div><div class="card-body stack gap-12">${p.members.length ? p.members.map(m => person(m.full_name, m.photo_url, { href: `/employees/${m.id}`, sub: m.designation })) : h`<p class="muted small">No one assigned yet.</p>`}</div></div>
          ${p.description ? h`<div class="card"><div class="card-head"><h2>Description</h2></div><div class="card-body"><div class="prose small">${p.description}</div></div></div>` : ''}
        </div>
      </div>`);
    const tb = $('[data-tb]', el);
    const cList = (rows, kind) => rows.length ? h`<div class="card"><div class="card-body flush"><div class="list">${rows.map(c => h`<a class="list-item" href="/${kind}s/${c.id}" data-link><span class="kind-ico ${kind}">${ic(kind === 'video' ? 'video' : 'palette')}</span><div class="grow" style="min-width:0"><div class="main-t truncate">${c.title}${c.revision ? h` <span class="tag">v${c.revision}</span>` : ''}</div><div class="meta">${c.code} · ${c.assignee_name || 'Unassigned'}</div></div><span class="desktop-only">${badge(kind === 'video' ? 'production' : 'designProduction', c.production_status)}</span>${badge('approval', c.approval_status)}</a>`)}</div></div></div>` : empty(`No ${kind}s linked`, '', { small: true, iconName: kind === 'video' ? 'video' : 'palette' });
    if (tab === 'tasks') mount(tb, d.tasks.length ? h`<div class="card"><div class="card-body flush"><div class="list">${d.tasks.map(t => h`<a class="list-item" href="/tasks/${t.id}" data-link><span class="kind-ico task">${ic('tasks')}</span><div class="grow" style="min-width:0"><div class="main-t truncate">${t.title}</div><div class="meta truncate">${t.code} · ${t.assignees || 'Unassigned'}</div></div><span class="desktop-only">${prio(t.priority)}</span>${badge('task', t.status)}<span class="small nowrap ${t.deadline && t.deadline < todayIso() && t.status !== 'completed' ? 'overdue-text' : 'muted'}" style="width:84px;text-align:right">${fmt.due(t.deadline)}</span></a>`)}</div></div></div>` : empty('No tasks yet', 'Add tasks to break this project down.', { small: true, iconName: 'tasks' }));
    if (tab === 'videos') mount(tb, cList(videos, 'video'));
    if (tab === 'designs') mount(tb, cList(designs, 'design'));
    if (tab === 'files') mount(tb, attachmentsCard('project', id, d.attachments, { canAdd: true, reload: load }));
    if (tab === 'activity') mount(tb, h`<div class="card"><div class="card-body">${historyList(d.history)}</div></div>`);
    $$('[data-tab]', el).forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); });
  }
  on(el, 'click', '[data-edit]', async () => { if (await openProjectForm(d.project)) { toast('Project updated'); load(); } });
  on(el, 'click', '[data-add]', (e, b) => popMenu(b, [
    { label: 'Task', icon: 'tasks', onClick: async () => { if (await openTaskForm(null, { project_id: id, client_id: d.project.client_id })) { toast('Task added'); load(); } } },
    ...(can('creatives.manage') ? [
      { label: 'Video', icon: 'video', onClick: async () => { if (await openCreativeForm('video', null, { project_id: id, client_id: d.project.client_id })) { toast('Video added'); load(); } } },
      { label: 'Design', icon: 'palette', onClick: async () => { if (await openCreativeForm('design', null, { project_id: id, client_id: d.project.client_id })) { toast('Design added'); load(); } } }
    ] : [])
  ]));
  void navigate; void del; void confirmDialog; void avatars; void toastError;
  await load();
}
