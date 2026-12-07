import { get, post, patch } from '../api.js';
import { h, ic, mount, $, on, dataTable, formDrawer, lookup, opt, fmt, badge, prio, person, toast, options, STATUS, errorState, skeleton, empty, invalidateLookup, progress } from '../ui.js';
import { historyList } from './shared.js';
import { openProjectForm } from './projects.js';

export async function openClientForm(existing) {
  const lk = await lookup();
  return formDrawer({
    title: existing ? 'Edit client' : 'New client', subtitle: existing?.code || 'Add a client company',
    values: existing || { status: 'active' },
    fields: [
      { name: 'company_name', label: 'Company name', required: true, full: true },
      { name: 'contact_person', label: 'Contact person' },
      { name: 'business_type', label: 'Business type', placeholder: 'e.g. Restaurant, E-commerce' },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'phone', label: 'Phone', type: 'tel' },
      { name: 'manager_id', label: 'Assigned manager', type: 'select', options: opt(lk.employees), placeholder: 'None' },
      { name: 'status', label: 'Client status', type: 'select', options: options(STATUS.client), required: true },
      { name: 'notes', label: 'Notes', type: 'textarea', rows: 4, hint: 'Internal — not shared with employees outside management.' }
    ],
    submitLabel: existing ? 'Save changes' : 'Add client',
    onSubmit: (v) => { invalidateLookup(); return existing ? patch(`/clients/${existing.id}`, v) : post('/clients', v); }
  });
}

export async function list({ el, can, setCrumbs, navigate }) {
  setCrumbs([{ label: 'Clients' }]);
  const lk = await lookup();
  const manage = can('clients.manage');
  mount(el, h`<div class="page-head"><div><h1>Clients</h1><p class="desc">${can('clients.view') ? 'Every client relationship, its projects and production work.' : 'Clients you’re currently working for.'}</p></div>
    <div class="page-actions">${manage ? h`<button class="btn primary" data-new>${ic('plus')} New client</button>` : ''}</div></div><div data-table></div>`);
  dataTable($('[data-table]', el), {
    endpoint: '/clients', noun: 'client', searchPlaceholder: 'Search clients…', defaultSort: 'name',
    filters: [{ name: 'status', label: 'Status', options: options(STATUS.client) }, ...(can('clients.view') ? [{ name: 'manager_id', label: 'Manager', options: opt(lk.employees) }] : [])],
    columns: [
      { label: 'Company', sort: 'name', cls: 'title-cell', render: (c) => h`<div class="row gap-12"><span class="kind-ico">${ic('building')}</span><div style="min-width:0"><div class="truncate">${c.company_name}</div><div class="sub">${c.code}${c.business_type ? ` · ${c.business_type}` : ''}</div></div></div>` },
      { label: 'Contact', render: (c) => h`<div class="small">${c.contact_person || '—'}</div><div class="xs muted truncate" style="max-width:200px">${c.email || ''}</div>` },
      { label: 'Phone', hideSm: true, render: (c) => c.phone || '—' },
      { label: 'Manager', hideSm: true, render: (c) => c.manager_name || h`<span class="muted">—</span>` },
      { label: 'Active projects', cls: 'tnum', render: (c) => c.active_projects },
      { label: 'Status', sort: 'status', render: (c) => badge('client', c.status) }
    ],
    rowHref: (c) => `/clients/${c.id}`, emptyTitle: 'No clients yet', emptyText: manage ? 'Add your first client.' : ''
  });
  $('[data-new]', el)?.addEventListener('click', async () => { const c = await openClientForm(); if (c) { toast('Client added'); navigate(`/clients/${c.id}`); } });
}

export async function detail({ el, params, setCrumbs, can }) {
  const id = +params.id;
  setCrumbs([{ label: 'Clients', href: '/clients' }, { label: 'Loading…' }]);
  mount(el, skeleton(5));
  let d;
  const load = async () => {
    try { d = await get(`/clients/${id}`); render(); }
    catch (e) { mount(el, errorState(e)); el.querySelector('[data-retry]')?.addEventListener('click', load); }
  };
  function render() {
    const c = d.client;
    setCrumbs([{ label: 'Clients', href: '/clients' }, { label: c.company_name }]);
    const active = d.projects.filter(p => !['completed', 'cancelled'].includes(p.status));
    mount(el, h`
      <div class="card" style="margin-bottom:16px"><div class="card-body row wrap gap-16">
        <span class="kind-ico" style="width:56px;height:56px;border-radius:14px">${ic('building')}</span>
        <div class="grow" style="min-width:200px"><div class="row wrap"><h1>${c.company_name}</h1>${badge('client', c.status)}</div><div class="muted mt-4">${c.code}${c.business_type ? ` · ${c.business_type}` : ''}</div>
          <div class="row wrap gap-16 mt-8 small">${c.contact_person ? h`<span class="row gap-4">${ic('user')}${c.contact_person}</span>` : ''}${c.email ? h`<a class="row gap-4" href="mailto:${c.email}">${ic('mail')}${c.email}</a>` : ''}${c.phone ? h`<a class="row gap-4" href="tel:${c.phone}">${ic('phone')}${c.phone}</a>` : ''}</div></div>
        <div class="page-actions">${can('projects.manage') ? h`<button class="btn" data-newproj>${ic('plus')} New project</button>` : ''}${c._canEdit ? h`<button class="btn" data-edit>${ic('edit')} Edit</button>` : ''}</div>
      </div></div>
      <div class="kpis">
        <div class="card kpi"><div class="kpi-label">Active projects</div><div class="kpi-value">${active.length}</div></div>
        <div class="card kpi"><div class="kpi-label">Open tasks</div><div class="kpi-value">${d.tasks.filter(t => t.status !== 'completed').length}</div></div>
        <div class="card kpi"><div class="kpi-label">Videos & designs</div><div class="kpi-value">${d.creatives.length}</div></div>
        <div class="card kpi"><div class="kpi-label">Delivered</div><div class="kpi-value">${d.creatives.filter(x => x.production_status === 'delivered').length}</div></div>
      </div>
      <div class="grid g-side">
        <div class="stack gap-16">
          <div class="card"><div class="card-head"><h2>Projects</h2></div><div class="card-body flush">${d.projects.length ? h`<div class="list">${d.projects.map(p => h`<a class="list-item" href="/projects/${p.id}" data-link><span class="kind-ico project">${ic('folder')}</span><div class="grow" style="min-width:0"><div class="main-t truncate">${p.name}</div><div class="meta">${p.code} · due ${fmt.date(p.deadline)}</div></div><div style="width:120px" class="desktop-only">${progress(p.progress)}</div>${badge('project', p.status)}</a>`)}</div>` : empty('No projects yet', '', { small: true })}</div></div>
          <div class="card"><div class="card-head"><h2>Videos & designs</h2></div><div class="card-body flush">${d.creatives.length ? h`<div class="list">${d.creatives.map(x => h`<a class="list-item" href="/${x.kind}s/${x.id}" data-link><span class="kind-ico ${x.kind}">${ic(x.kind === 'video' ? 'video' : 'palette')}</span><div class="grow" style="min-width:0"><div class="main-t truncate">${x.title}</div><div class="meta">${x.code} · due ${fmt.date(x.deadline)}</div></div>${badge('approval', x.approval_status)}</a>`)}</div>` : empty('Nothing yet', '', { small: true })}</div></div>
          ${d.tasks.length ? h`<div class="card"><div class="card-head"><h2>Tasks</h2></div><div class="card-body flush"><div class="list">${d.tasks.map(t => h`<a class="list-item" href="/tasks/${t.id}" data-link><div class="grow truncate main-t">${t.title}</div><span class="desktop-only">${prio(t.priority)}</span>${badge('task', t.status)}</a>`)}</div></div></div>` : ''}
        </div>
        <div class="stack gap-16">
          <div class="card"><div class="card-head"><h2>Account</h2></div><div class="card-body"><dl class="props">
            <dt>Client ID</dt><dd class="mono">${c.code}</dd><dt>Manager</dt><dd>${c.manager_id ? person(c.manager_name, null, { href: `/employees/${c.manager_id}` }) : '—'}</dd>
            <dt>Since</dt><dd>${fmt.date(c.created_at)}</dd></dl>
            ${c.notes ? h`<div class="mt-16"><div class="xs muted">Notes</div><div class="prose small mt-4">${c.notes}</div></div>` : ''}</div></div>
          ${d.history.length ? h`<div class="card"><div class="card-head"><h2>Activity</h2></div><div class="card-body">${historyList(d.history)}</div></div>` : ''}
        </div>
      </div>`);
  }
  on(el, 'click', '[data-edit]', async () => { if (await openClientForm(d.client)) { toast('Client updated'); load(); } });
  on(el, 'click', '[data-newproj]', async () => { if (await openProjectForm(null, { client_id: id })) { toast('Project created'); load(); } });
  await load();
}
