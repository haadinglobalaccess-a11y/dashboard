import { get, post, patch, download } from '../api.js';
import { h, ic, mount, $, dataTable, formDrawer, lookup, opt, fmt, badge, person, avatar, toast, toastError, openDrawer, promptDialog, todayIso, linkOut, empty, options, STATUS, on } from '../ui.js';

const fields = (lk, v = {}) => [
  { name: 'date', label: 'Date', type: 'date', required: true, max: todayIso() },
  { name: 'project_id', label: 'Project', type: 'select', options: opt(lk.projects), placeholder: 'No project' },
  { name: 'task_id', label: 'Task', type: 'select', options: opt(lk.tasks), placeholder: 'No specific task', full: true },
  { name: 'description', label: 'What did you work on?', type: 'textarea', required: true, rows: 5, placeholder: 'e.g. Edited the 30s teaser, applied client feedback on colour, exported vertical cut.' },
  { name: 'start_time', label: 'Start time', type: 'time' },
  { name: 'end_time', label: 'End time', type: 'time', hint: 'Hours are calculated automatically.' },
  { name: 'proof_url', label: 'Work proof / link', type: 'url', placeholder: 'https://drive.google.com/…', full: true },
  { name: 'challenges', label: 'Challenges or blockers', type: 'textarea', rows: 2 }
].map(f => (v.status === 'approved' ? { ...f, disabled: true } : f));

export async function openReportForm(existing) {
  const lk = await lookup();
  return formDrawer({
    title: existing ? (existing.status === 'revision_required' ? 'Correct & resubmit report' : 'Edit report') : 'Submit daily work report',
    subtitle: existing?.feedback ? `Manager feedback: ${existing.feedback}` : 'Takes about a minute. Your manager will review it.',
    fields: fields(lk, existing || {}),
    values: existing || { date: todayIso() },
    submitLabel: existing?.status === 'revision_required' ? 'Resubmit' : existing ? 'Save' : 'Submit report',
    onSubmit: (v) => existing ? patch(`/work-reports/${existing.id}`, v) : post('/work-reports', v)
  });
}

async function openDetail(id, reload) {
  let d;
  try { d = await get(`/work-reports/${id}`); } catch (e) { return toastError(e); }
  const r = d.report;
  const o = openDrawer(h`
    <div class="drawer-head"><div><h2>Daily report · ${fmt.dateLong(r.date)}</h2><div class="small muted">Submitted ${fmt.datetime(r.submitted_at)}</div></div><button class="icon-btn" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="drawer-body stack gap-16">
      <div class="row between">${person(r.employee_name, r.photo_url, { href: `/employees/${r.employee_id}`, sub: r.department_name })}${badge('report', r.status)}</div>
      <dl class="props">
        <dt>Project</dt><dd>${r.project_id ? h`<a href="/projects/${r.project_id}">${r.project_name}</a>` : '—'}</dd>
        <dt>Task</dt><dd>${r.task_id ? h`<a href="/tasks/${r.task_id}">${r.task_code} · ${r.task_title}</a>` : '—'}</dd>
        <dt>Time</dt><dd>${r.start_time || '—'} → ${r.end_time || '—'} <span class="muted">(${fmt.hours(r.hours)})</span></dd>
        <dt>Work proof</dt><dd>${linkOut(r.proof_url)}</dd>
      </dl>
      <div><div class="xs muted" style="margin-bottom:4px">Work description</div><div class="prose">${r.description}</div></div>
      ${r.challenges ? h`<div><div class="xs muted" style="margin-bottom:4px">Challenges</div><div class="prose">${r.challenges}</div></div>` : ''}
      ${r.feedback ? h`<div class="notice ${r.status === 'revision_required' ? 'warn' : 'good'}">${ic('message')}<span><b>${r.reviewer_name || 'Manager'}:</b> ${r.feedback}</span></div>` : ''}
    </div>
    ${r._canReview && r.status === 'pending' ? h`<div class="drawer-foot"><button class="btn" data-revise>${ic('edit')} Request corrections</button><button class="btn good solid" data-approve>${ic('check')} Approve</button></div>` : ''}
    ${r._canEdit ? h`<div class="drawer-foot"><button class="btn primary" data-edit>${ic('edit')} ${r.status === 'revision_required' ? 'Correct & resubmit' : 'Edit'}</button></div>` : ''}`, { title: 'Report' });
  const done = () => { o.close(); reload?.(); };
  $('[data-approve]', o.ov)?.addEventListener('click', async () => { try { await post(`/work-reports/${id}/review`, { decision: 'approved' }); toast('Report approved'); done(); } catch (e) { toastError(e); } });
  $('[data-revise]', o.ov)?.addEventListener('click', async () => {
    const v = await promptDialog({ title: 'Request corrections', text: 'Tell the employee exactly what to fix.', fields: [{ name: 'feedback', label: 'Feedback', type: 'textarea', required: true }], confirm: 'Send back',
      onSubmit: (vals) => post(`/work-reports/${id}/review`, { decision: 'revision_required', feedback: vals.feedback }) });
    if (v) { toast('Sent back for corrections'); done(); }
  });
  $('[data-edit]', o.ov)?.addEventListener('click', async () => { o.close(); if (await openReportForm(r)) { toast('Report saved'); reload?.(); } });
}

export default async function reportsPage({ el, me, can, setCrumbs, query }) {
  setCrumbs([{ label: 'Daily Reports' }]);
  const lead = can('reports.review');
  const lk = await lookup();
  let tab = query.get('tab') || (lead ? 'team' : 'mine');
  mount(el, h`
    <div class="page-head"><div><h1>Daily Work Reports</h1><p class="desc">${lead ? 'Review what your team did each day, approve reports or send them back with feedback.' : 'Log what you worked on each day. Your manager reviews every report.'}</p></div>
      <div class="page-actions">${lead ? h`<button class="btn" data-export>${ic('download')} Export</button>` : ''}${me.employee ? h`<button class="btn primary" data-new>${ic('plus')} Submit report</button>` : ''}</div></div>
    ${lead ? h`<div class="tabs" role="tablist"><button data-tab="team" class="${tab === 'team' ? 'on' : ''}">Team overview</button><button data-tab="pending" class="${tab === 'pending' ? 'on' : ''}">Pending review <span class="n" data-pendingn></span></button><button data-tab="all" class="${tab === 'all' ? 'on' : ''}">All reports</button>${me.employee ? h`<button data-tab="mine" class="${tab === 'mine' ? 'on' : ''}">My reports</button>` : ''}</div>` : ''}
    <div data-view></div>`);
  const view = $('[data-view]', el);
  let table;

  const columns = (showEmp) => [
    { label: 'Date', sort: 'date', render: (r) => h`<span class="nowrap">${fmt.date(r.date)}</span>` },
    ...(showEmp ? [{ label: 'Employee', sort: 'employee', render: (r) => person(r.employee_name, r.photo_url, { sub: r.department_name }) }] : []),
    { label: 'Work', cls: 'title-cell', render: (r) => h`<div class="truncate" style="max-width:420px">${r.description}</div><div class="sub truncate">${r.project_name || 'No project'}${r.task_title ? ` · ${r.task_title}` : ''}</div>` },
    { label: 'Hours', sort: 'hours', cls: 'tnum', hideSm: true, render: (r) => fmt.hours(r.hours) },
    { label: 'Proof', hideSm: true, render: (r) => r.proof_url ? linkOut(r.proof_url, 'Open') : h`<span class="muted">—</span>` },
    { label: 'Status', sort: 'status', render: (r) => badge('report', r.status) }
  ];

  async function show() {
    el.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    if (tab === 'team') return showOverview();
    const isMine = tab === 'mine';
    table = dataTable(view, {
      endpoint: '/work-reports', query: isMine ? { mine: 1 } : tab === 'pending' ? { status: 'pending' } : {},
      noun: 'report', defaultSort: 'date', defaultDir: 'desc',
      searchPlaceholder: 'Search reports…',
      filters: [
        ...(!isMine && tab !== 'pending' ? [{ name: 'status', label: 'Status', options: options(STATUS.report) }] : []),
        ...(!isMine ? [{ name: 'employee_id', label: 'Employee', options: opt(lk.assignable) }, { name: 'department_id', label: 'Department', options: opt(lk.departments) }] : []),
        { name: 'from', label: 'From', type: 'date' }, { name: 'to', label: 'To', type: 'date' }
      ],
      columns: columns(!isMine),
      onRow: (r) => openDetail(r.id, () => table.reload()),
      emptyTitle: isMine ? 'No reports yet' : 'No reports', emptyText: isMine ? 'Submit your first daily report.' : '',
      bulk: tab === 'pending' ? [{ label: 'Approve selected', run: async (ids) => { try { const r = await post('/work-reports/bulk-approve', { ids }); toast(`${r.approved} report${r.approved === 1 ? '' : 's'} approved`); } catch (e) { toastError(e); return false; } } }] : null,
      onLoad: () => refreshPending()
    });
  }

  async function refreshPending() {
    if (!lead) return;
    try { const o = await get('/work-reports/overview'); const n = $('[data-pendingn]', el); if (n) n.textContent = o.pendingAll || ''; } catch { /* ignore */ }
  }

  async function showOverview(date = todayIso()) {
    mount(view, h`<div class="toolbar"><label class="row gap-4 small muted">Date <input class="input" type="date" value="${date}" max="${todayIso()}" data-date></label><span class="filter-count" data-sum></span></div><div data-ov><div class="skel" style="height:240px"></div></div>`);
    $('[data-date]', view).onchange = (e) => showOverview(e.target.value || todayIso());
    try {
      const o = await get('/work-reports/overview', { date });
      const n = $('[data-pendingn]', el); if (n) n.textContent = o.pendingAll || '';
      const submitted = o.people.filter(p => p.reports).length;
      $('[data-sum]', view).textContent = `${submitted} of ${o.people.length} submitted`;
      const missing = o.people.filter(p => !p.reports && !['on_leave', 'weekend'].includes(p.attendance));
      mount($('[data-ov]', view), h`
        <div class="kpis">${[['Submitted', submitted], ['Missing', missing.length], ['Pending review', o.status.find(s => s.status === 'pending')?.n || 0], ['Approved', o.status.find(s => s.status === 'approved')?.n || 0]].map(([l, v]) => h`<div class="card kpi"><div class="kpi-label">${l}</div><div class="kpi-value">${v}</div></div>`)}</div>
        <div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>Employee</th><th class="hide-sm">Department</th><th>Attendance</th><th>Reports</th><th class="hide-sm">Hours</th><th></th></tr></thead><tbody>
          ${o.people.map(p => h`<tr><td>${person(p.full_name, p.photo_url, { href: `/employees/${p.id}`, sub: p.designation })}</td><td class="hide-sm">${p.department_name}</td><td>${p.attendance ? badge('attendance', p.attendance) : h`<span class="muted small">No record</span>`}</td>
            <td>${p.reports ? h`<span class="badge good">${p.reports} submitted</span>` : h`<span class="badge ${['on_leave', 'weekend'].includes(p.attendance) ? '' : 'warn'}">Not submitted</span>`}</td><td class="hide-sm tnum">${fmt.hours(p.hours)}</td>
            <td class="right">${p.reports ? h`<button class="btn sm ghost" data-viewemp="${p.id}">View</button>` : ''}</td></tr>`)}
        </tbody></table></div></div>`);
    } catch (e) { toastError(e); }
  }
  on(el, 'click', '[data-viewemp]', async (e, b) => {
    const date = $('[data-date]', view)?.value || todayIso();
    try {
      const r = await get('/work-reports', { employee_id: b.dataset.viewemp, from: date, to: date, pageSize: 5 });
      if (r.rows[0]) openDetail(r.rows[0].id, () => showOverview(date));
      else toast('No report found for that day', 'info');
    } catch (err) { toastError(err); }
  });

  el.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; show(); }));
  $('[data-new]', el)?.addEventListener('click', async () => { if (await openReportForm()) { toast('Report submitted'); tab === 'team' ? showOverview() : table?.reload(); } });
  $('[data-export]', el)?.addEventListener('click', () => download('/analytics/reports/daily_work', { format: 'xlsx', from: table?.state.filters.from, to: table?.state.filters.to }).catch(toastError));
  await show();
  if (query.get('open')) openDetail(+query.get('open'), () => (tab === 'team' ? showOverview() : table?.reload()));
  void avatar; void empty;
}
