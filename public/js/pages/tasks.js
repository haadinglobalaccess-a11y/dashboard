import { get, post, patch, del } from '../api.js';
import {
  h, ic, mount, $, $$, on, dataTable, formDrawer, lookup, opt, empOptions, fmt, badge, prio, avatars, person, toast, toastError,
  confirmDialog, options, avatar, STATUS, PRIORITY, empty, errorState, skeleton, progress, todayIso, addDaysIso, linkOut, invalidateLookup, popMenu
} from '../ui.js';
import { attachmentsCard, historyList } from './shared.js';

const prioOpts = Object.entries(PRIORITY).map(([value, label]) => ({ value, label }));

export async function openTaskForm(existing, preset = {}) {
  const lk = await lookup();
  const v = existing ? { ...existing, assignee_ids: existing.assignees.map(a => a.id) } : { priority: 'medium', status: 'not_started', start_date: todayIso(), ...preset };
  return formDrawer({
    title: existing ? 'Edit task' : 'New task', subtitle: existing ? existing.code : 'Assign work to one or more people',
    values: v,
    fields: [
      { name: 'title', label: 'Title', required: true, full: true, placeholder: 'e.g. Meta Ads creatives for client launch' },
      { name: 'description', label: 'Description', type: 'textarea', rows: 4, placeholder: 'What needs to be done, links, acceptance notes…' },
      { name: 'assignee_ids', label: 'Assign to', type: 'multi', options: empOptions(lk.assignable.map(e => ({ ...e, department: lk.departments.find(d => d.id === e.department_id)?.name }))) },
      { name: 'project_id', label: 'Project', type: 'select', options: opt(lk.projects), placeholder: 'No project' },
      { name: 'client_id', label: 'Client', type: 'select', options: opt(lk.clients), placeholder: 'Same as project' },
      { name: 'priority', label: 'Priority', type: 'select', options: prioOpts, required: true },
      { name: 'status', label: 'Status', type: 'select', options: options(STATUS.task), required: true },
      { name: 'start_date', label: 'Start date', type: 'date' },
      { name: 'deadline', label: 'Deadline', type: 'date' },
      { name: 'department_id', label: 'Department', type: 'select', options: opt(lk.departments), placeholder: 'From project / assignee' },
      ...(existing ? [{ name: 'progress', label: 'Progress %', type: 'number', min: 0, max: 100 }] : [])
    ],
    submitLabel: existing ? 'Save changes' : 'Create task',
    onSubmit: (vals) => { invalidateLookup(); return existing ? patch(`/tasks/${existing.id}`, vals) : post('/tasks', vals); }
  });
}

const deadlineCell = (t) => t.deadline ? h`<span class="nowrap ${t.is_overdue ? 'overdue-text' : ''}">${t.is_overdue ? ic('alert') : ''} ${fmt.due(t.deadline)}</span>` : h`<span class="muted">—</span>`;
const statusCell = (t) => h`${badge('task', t.status)}${t.is_overdue ? h` <span class="badge bad">Overdue</span>` : ''}`;

export async function list({ el, me, can, setCrumbs, query, navigate }) {
  setCrumbs([{ label: 'Tasks' }]);
  const lk = await lookup();
  const manage = can('tasks.manage');
  let view = query.get('view') || 'list';
  let scope = query.get('mine') === '1' || !me.permissions.includes('tasks.manage') ? 'mine' : 'all';
  const initialStatus = query.get('status') || '';
  mount(el, h`
    <div class="page-head"><div><h1>Tasks</h1><p class="desc">Assign, track and review work across every department. Overdue tasks are flagged automatically.</p></div>
      <div class="page-actions"><div class="seg" role="tablist" aria-label="View">${[['list', 'list', 'List'], ['board', 'kanban', 'Board'], ['calendar', 'calendar', 'Calendar']].map(([k, i, l]) => h`<button data-view="${k}" class="${view === k ? 'on' : ''}">${ic(i)}<span class="desktop-only">${l}</span></button>`)}</div>
      ${manage ? h`<button class="btn primary" data-new>${ic('plus')} New task</button>` : ''}</div></div>
    <div class="tabs">${manage ? h`<button data-scope="all" class="${scope === 'all' ? 'on' : ''}">All tasks</button>` : ''}<button data-scope="mine" class="${scope === 'mine' ? 'on' : ''}">My tasks</button>${manage ? h`<button data-scope="dept" class="${scope === 'dept' ? 'on' : ''}">Department tasks</button>` : ''}</div>
    <div data-body></div>`);
  const body = $('[data-body]', el);
  let table;

  const baseQuery = () => (scope === 'mine' ? { mine: 1 } : {});
  const filters = () => [
    { name: 'status', label: 'Status', options: [{ value: 'open', label: 'Open (not completed)' }, { value: 'overdue', label: 'Overdue' }, ...options(STATUS.task)] },
    { name: 'priority', label: 'Priority', options: prioOpts },
    ...(scope === 'dept' || scope === 'all' ? [{ name: 'department_id', label: 'Department', options: opt(lk.departments.filter(d => me.user.role === 'super_admin' || me.deptIds.includes(d.id))) }] : []),
    ...(scope !== 'mine' ? [{ name: 'assignee_id', label: 'Assignee', options: opt(lk.assignable) }] : []),
    { name: 'project_id', label: 'Project', options: opt(lk.projects) }
  ];

  function renderList() {
    table = dataTable(body, {
      endpoint: '/tasks', query: baseQuery(), noun: 'task',
      initialFilters: { status: initialStatus, ...(scope === 'dept' && me.deptIds.length ? { department_id: me.employee?.department_id && me.deptIds.includes(me.employee.department_id) ? me.employee.department_id : me.deptIds[0] } : {}) },
      searchPlaceholder: 'Search tasks…', filters: filters(),
      columns: [
        { label: 'Task', sort: 'title', cls: 'title-cell', render: (t) => h`<div class="truncate">${t.title}</div><div class="sub truncate">${t.code}${t.project_name ? ` · ${t.project_name}` : ''}${t.comment_count ? h` · ${ic('message')} ${t.comment_count}` : ''}</div>` },
        { label: 'Assignees', render: (t) => t.assignees.length ? h`<span class="row gap-4">${avatars(t.assignees)}<span class="small muted desktop-only truncate" style="max-width:140px">${t.assignees.map(a => a.full_name.split(' ')[0]).join(', ')}</span></span>` : h`<span class="muted small">Unassigned</span>` },
        { label: 'Priority', sort: 'priority', hideSm: true, render: (t) => prio(t.priority) },
        { label: 'Status', sort: 'status', render: statusCell },
        { label: 'Deadline', sort: 'deadline', render: deadlineCell },
        { label: 'Progress', hideSm: true, render: (t) => h`<div style="width:110px">${progress(t.progress)}</div>` }
      ],
      rowHref: (t) => `/tasks/${t.id}`,
      emptyTitle: scope === 'mine' ? 'No tasks assigned to you' : 'No tasks yet', emptyText: manage ? 'Create a task and assign it to your team.' : '',
      bulk: manage ? [
        { label: 'Mark completed', run: (ids) => bulk(ids, { status: 'completed' }) },
        { label: 'Set status…', run: (ids) => new Promise(res => { popMenu($('[data-bulk]', body), options(STATUS.task).map(o => ({ label: o.label, onClick: async () => res(await bulk(ids, { status: o.value })) }))); }) },
        { label: 'Delete', danger: true, run: async (ids) => (await confirmDialog({ title: `Delete ${ids.length} task(s)?`, body: 'This cannot be undone.', confirm: 'Delete', danger: true })) ? bulk(ids, { action: 'delete' }) : false }
      ] : null
    });
  }
  async function bulk(ids, body2) {
    try { const r = await post('/tasks/bulk', { ids, action: body2.action || 'update', ...body2 }); toast(`${r.changed} task(s) updated`); return true; }
    catch (e) { toastError(e); return false; }
  }

  async function renderBoard() {
    mount(body, h`<div class="toolbar"><select class="select" data-bfilter="priority"><option value="">Priority: All</option>${prioOpts.map(o => h`<option value="${o.value}">${o.label}</option>`)}</select>
      ${scope !== 'mine' ? h`<select class="select" data-bfilter="assignee_id"><option value="">Assignee: All</option>${opt(lk.assignable).map(o => h`<option value="${o.value}">${o.label}</option>`)}</select>` : ''}
      <select class="select" data-bfilter="project_id"><option value="">Project: All</option>${opt(lk.projects).map(o => h`<option value="${o.value}">${o.label}</option>`)}</select><span class="filter-count">Drag cards between columns to change status</span></div><div data-board>${skeleton(4)}</div>`);
    const f = {};
    const load = async () => {
      const box = $('[data-board]', body);
      try {
        const d = await get('/tasks', { ...baseQuery(), ...f, pageSize: 200, ...(scope === 'dept' && me.deptIds.length ? { department_id: me.employee?.department_id || me.deptIds[0] } : {}) });
        const cols = ['not_started', 'in_progress', 'under_review', 'on_hold', 'blocked', 'completed'];
        mount(box, h`<div class="kanban">${cols.map(c => {
          const items = d.rows.filter(t => t.status === c);
          return h`<div class="kcol" data-col="${c}"><div class="kcol-head">${badge('task', c)}<span class="n">${items.length}</span></div>
            ${items.map(t => h`<div class="kcard" draggable="${me.permissions.includes('tasks.manage') || t.assignees.some(a => a.id === me.employee?.id) ? 'true' : 'false'}" data-id="${t.id}" tabindex="0">
              <div class="t">${t.title}</div>
              <div class="xs muted truncate">${t.code}${t.project_name ? ` · ${t.project_name}` : ''}</div>
              <div class="f">${prio(t.priority)}${deadlineCell(t)}</div>
              ${t.assignees.length ? h`<div class="f">${avatars(t.assignees)}${t.comment_count ? h`<span class="row gap-4">${ic('message')}${t.comment_count}</span>` : ''}</div>` : ''}
            </div>`)}
            ${!items.length ? h`<div class="xs muted" style="text-align:center;padding:16px 0">No tasks</div>` : ''}</div>`;
        })}</div>`);
      } catch (e) { mount(box, errorState(e)); box.querySelector('[data-retry]')?.addEventListener('click', load); }
    };
    bindDnD($('[data-board]', body), load); // once per board: the box element persists across reloads
    $$('[data-bfilter]', body).forEach(s => s.onchange = () => { f[s.dataset.bfilter] = s.value; load(); });
    await load();
  }

  function bindDnD(box, reload) {
    let dragId = null;
    on(box, 'click', '.kcard', (e, c) => navigate(`/tasks/${c.dataset.id}`));
    on(box, 'keydown', '.kcard', (e, c) => { if (e.key === 'Enter') navigate(`/tasks/${c.dataset.id}`); });
    box.addEventListener('dragstart', (e) => { const c = e.target.closest('.kcard'); if (!c) return; dragId = c.dataset.id; c.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
    box.addEventListener('dragend', (e) => { e.target.closest('.kcard')?.classList.remove('dragging'); $$('.kcol', box).forEach(k => k.classList.remove('drop')); });
    box.addEventListener('dragover', (e) => { const col = e.target.closest('.kcol'); if (!col || !dragId) return; e.preventDefault(); $$('.kcol', box).forEach(k => k.classList.toggle('drop', k === col)); });
    box.addEventListener('drop', async (e) => {
      const col = e.target.closest('.kcol');
      if (!col || !dragId) return;
      e.preventDefault();
      const id = dragId; dragId = null;
      $$('.kcol', box).forEach(k => k.classList.remove('drop'));
      if ($(`.kcard[data-id="${id}"]`, box)?.closest('.kcol') === col) return; // dropped where it already was
      try { await patch(`/tasks/${id}`, { status: col.dataset.col }); toast(`Moved to ${STATUS.task[col.dataset.col][0]}`); }
      catch (err) { toastError(err); }
      reload();
    });
  }

  async function renderCalendar(month = todayIso().slice(0, 7)) {
    const first = new Date(month + '-01T00:00:00');
    const start = addDaysIso(month + '-01', -((first.getDay() + 6) % 7));
    const days = Array.from({ length: 42 }, (_, i) => addDaysIso(start, i));
    mount(body, h`<div class="card"><div class="card-head" style="padding-bottom:12px"><div class="row"><button class="btn sm" data-m="-1" aria-label="Previous month">${ic('chevronLeft')}</button><h2 style="min-width:150px;text-align:center">${first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2><button class="btn sm" data-m="1" aria-label="Next month">${ic('chevronRight')}</button><button class="btn sm ghost" data-m="0">Today</button></div><div class="legend"><span><i style="background:var(--accent)"></i>Open</span><span><i style="background:var(--bad)"></i>Overdue</span><span><i style="background:var(--good)"></i>Completed</span></div></div>
      <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => h`<div class="cal-dow">${d}</div>`)}${days.map(d => h`<div class="cal-day ${d.slice(0, 7) !== month ? 'out' : ''} ${d === todayIso() ? 'today' : ''}" data-day="${d}"><span class="d">${+d.slice(8)}</span></div>`)}</div></div>`);
    $$('[data-m]', body).forEach(b => b.onclick = () => {
      const n = +b.dataset.m;
      if (!n) return renderCalendar(todayIso().slice(0, 7));
      const d = new Date(month + '-01T00:00:00'); d.setMonth(d.getMonth() + n);
      renderCalendar(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    });
    try {
      const d = await get('/tasks', { ...baseQuery(), from: days[0], to: days[41], pageSize: 200 });
      for (const t of d.rows) {
        const cell = $(`[data-day="${t.deadline}"]`, body);
        if (cell) cell.insertAdjacentHTML('beforeend', String(h`<a class="cal-ev ${t.status === 'completed' ? 'done' : t.is_overdue ? 'late' : ''}" href="/tasks/${t.id}" title="${t.title}">${t.title}</a>`));
      }
    } catch (e) { toastError(e); }
    // Phones: days show coloured bars; tapping a day lists its tasks below the grid.
    const cal = $('.cal', body);
    if (!cal) return;
    cal.insertAdjacentHTML('afterend', '<div class="cal-agenda" data-agenda></div>');
    const agenda = $('[data-agenda]', body);
    const pick = (cell) => {
      $$('.cal-day.picked', cal).forEach(c => c.classList.remove('picked'));
      cell.classList.add('picked');
      const evs = $$('.cal-ev', cell);
      const label = new Date(cell.dataset.day + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
      mount(agenda, h`<div class="cal-agenda-head">${label}<span>${evs.length} task${evs.length === 1 ? '' : 's'}</span></div>${evs.length
        ? h`<div class="list">${evs.map(a => h`<a class="list-item" href="${a.getAttribute('href')}" data-link><span class="cal-dot ${a.classList.contains('done') ? 'done' : a.classList.contains('late') ? 'late' : ''}"></span><div class="grow main-t">${a.textContent}</div>${ic('chevronRight')}</a>`)}</div>`
        : h`<div class="small muted" style="padding:6px 2px 4px">Nothing due on this day.</div>`}`);
    };
    cal.addEventListener('click', (e) => {
      if (!matchMedia('(max-width: 760px)').matches) return;
      const cell = e.target.closest('.cal-day'); if (!cell) return;
      e.preventDefault(); pick(cell);
    });
    pick($(`[data-day="${todayIso()}"]`, cal) || $$('.cal-day', cal).find(c => !c.classList.contains('out') && $('.cal-ev', c)) || $(`[data-day="${month}-01"]`, cal));
  }

  function render() {
    $$('[data-view]', el).forEach(b => b.classList.toggle('on', b.dataset.view === view));
    $$('[data-scope]', el).forEach(b => b.classList.toggle('on', b.dataset.scope === scope));
    history.replaceState({}, '', `/tasks?view=${view}${scope === 'mine' ? '&mine=1' : ''}`);
    if (view === 'board') return renderBoard();
    if (view === 'calendar') return renderCalendar();
    return renderList();
  }
  $$('[data-view]', el).forEach(b => b.onclick = () => { view = b.dataset.view; render(); });
  $$('[data-scope]', el).forEach(b => b.onclick = () => { scope = b.dataset.scope; render(); });
  $('[data-new]', el)?.addEventListener('click', async () => { const t = await openTaskForm(); if (t) { toast('Task created'); navigate(`/tasks/${t.id}`); } });
  render();
}

export async function detail({ el, params, me, setCrumbs, navigate }) {
  const id = +params.id;
  setCrumbs([{ label: 'Tasks', href: '/tasks' }, { label: 'Loading…' }]);
  mount(el, skeleton(6));
  let d;
  const load = async () => {
    try { d = await get(`/tasks/${id}`); render(); }
    catch (e) { mount(el, errorState(e)); el.querySelector('[data-retry]')?.addEventListener('click', load); }
  };
  function render() {
    const t = d.task;
    setCrumbs([{ label: 'Tasks', href: '/tasks' }, { label: t.code }]);
    const isAssignee = t._isAssignee, manage = t._canManage;
    const nextActions = [];
    if (isAssignee && !manage) {
      if (t.status === 'not_started' || t.status === 'on_hold' || t.status === 'blocked') nextActions.push(h`<button class="btn primary" data-status="in_progress">${ic('play')} Start working</button>`);
      if (t.status === 'in_progress') nextActions.push(h`<button class="btn primary" data-status="under_review">${ic('send')} Submit for review</button>`, h`<button class="btn" data-status="blocked">${ic('alert')} Mark blocked</button>`);
      if (t.status === 'under_review') nextActions.push(h`<span class="badge violet">Waiting for manager review</span>`);
    }
    if (manage) {
      if (t.status === 'under_review') nextActions.push(h`<button class="btn" data-status="in_progress">${ic('refresh')} Request changes</button>`, h`<button class="btn good solid" data-status="completed">${ic('check')} Approve & complete</button>`);
      else if (t.status !== 'completed') nextActions.push(h`<button class="btn good solid" data-status="completed">${ic('check')} Mark completed</button>`);
      else nextActions.push(h`<button class="btn" data-status="in_progress">${ic('refresh')} Reopen</button>`);
    }
    mount(el, h`
      <div class="detail-head"><div style="min-width:0"><div class="code">${t.code}${t.project_name ? h` · <a href="/projects/${t.project_id}">${t.project_name}</a>` : ''}</div><h1 class="mt-4">${t.title}</h1>
        <div class="row wrap mt-8">${statusCell(t)}${prio(t.priority)}<span class="small muted">Due ${t.deadline ? fmt.dateLong(t.deadline) : '—'}</span></div></div>
        <div class="page-actions">${nextActions}${manage ? h`<button class="btn" data-edit>${ic('edit')} Edit</button><button class="icon-btn" data-more aria-label="More">${ic('more')}</button>` : ''}</div></div>
      ${t.is_overdue ? h`<div class="notice bad" style="margin-bottom:16px">${ic('alert')}<span>This task is past its deadline (${fmt.date(t.deadline)}).</span></div>` : ''}
      <div class="grid g-side">
        <div class="stack gap-16">
          <div class="card"><div class="card-head"><h2>Description</h2></div><div class="card-body">${t.description ? h`<div class="prose">${t.description}</div>` : h`<span class="muted">No description.</span>`}</div></div>
          ${attachmentsCard('task', id, d.attachments, { canAdd: manage || isAssignee, reload: load })}
          <div class="card"><div class="card-head"><h2>Comments <span class="muted" style="font-weight:400">${d.comments.length}</span></h2></div><div class="card-body">
            ${d.comments.length ? d.comments.map(c => h`<div class="comment">${avatar(c.author || c.email, c.photo_url, 'sm')}<div class="bubble"><div class="row"><b class="small">${c.author || c.email}</b><span class="xs muted">${fmt.ago(c.created_at)}</span></div><div class="prose small">${c.body}</div></div></div>`) : h`<p class="muted small">No comments yet. Ask a question or share an update.</p>`}
            <form class="row mt-12" data-comment style="align-items:flex-end"><textarea class="input grow" name="body" rows="2" placeholder="Write a comment…" required style="min-height:40px"></textarea><button class="btn primary" type="submit">${ic('send')}</button></form>
          </div></div>
        </div>
        <div class="stack gap-16">
          <div class="card"><div class="card-head"><h2>Details</h2></div><div class="card-body"><dl class="props">
            <dt>Assignees</dt><dd class="stack gap-4">${t.assignees.length ? t.assignees.map(a => person(a.full_name, a.photo_url, { href: `/employees/${a.id}` })) : h`<span class="muted">Unassigned</span>`}</dd>
            <dt>Progress</dt><dd>${(isAssignee || manage) && t.status !== 'completed' ? h`<input type="range" min="0" max="100" step="10" value="${t.progress}" data-progress style="width:100%;accent-color:var(--accent)" aria-label="Progress"><span class="xs muted" data-progval>${t.progress}%</span>` : progress(t.progress)}</dd>
            <dt>Client</dt><dd>${t.client_id ? h`<a href="/clients/${t.client_id}">${t.client_name}</a>` : '—'}</dd>
            <dt>Department</dt><dd>${t.department_name || '—'}</dd>
            <dt>Start date</dt><dd>${fmt.date(t.start_date)}</dd>
            <dt>Deadline</dt><dd>${fmt.date(t.deadline)}</dd>
            <dt>Completed</dt><dd>${t.completed_at ? fmt.datetime(t.completed_at) : '—'}</dd>
            <dt>Created</dt><dd>${fmt.datetime(t.created_at)}</dd>
          </dl></div></div>
          <div class="card"><div class="card-head"><h2>Activity</h2></div><div class="card-body">${historyList(d.history)}</div></div>
        </div>
      </div>`);
  }
  on(el, 'click', '[data-status]', async (e, b) => {
    b.disabled = true;
    try { await patch(`/tasks/${id}`, { status: b.dataset.status }); toast(`Status: ${STATUS.task[b.dataset.status][0]}`); load(); }
    catch (err) { toastError(err); b.disabled = false; }
  });
  on(el, 'input', '[data-progress]', (e, r) => { $('[data-progval]', el).textContent = r.value + '%'; });
  on(el, 'change', '[data-progress]', async (e, r) => { try { await patch(`/tasks/${id}`, { progress: +r.value }); toast('Progress updated'); } catch (err) { toastError(err); } });
  on(el, 'click', '[data-edit]', async () => { if (await openTaskForm(d.task)) { toast('Task updated'); load(); } });
  on(el, 'click', '[data-more]', (e, b) => popMenu(b, [
    { label: 'Duplicate task', icon: 'plus', onClick: async () => { const n = await openTaskForm(null, { ...d.task, title: d.task.title + ' (copy)', assignee_ids: d.task.assignees.map(a => a.id), status: 'not_started' }); if (n) navigate(`/tasks/${n.id}`); } },
    { label: 'Delete task', icon: 'trash', onClick: async () => { if (await confirmDialog({ title: 'Delete this task?', body: 'Comments and history for this task will be removed.', confirm: 'Delete', danger: true })) { try { await del(`/tasks/${id}`); toast('Task deleted'); navigate('/tasks'); } catch (err) { toastError(err); } } } }
  ]));
  on(el, 'submit', '[data-comment]', async (e, f) => {
    e.preventDefault();
    const body = f.body.value.trim();
    if (!body) return;
    try { await post(`/tasks/${id}/comments`, { body }); load(); } catch (err) { toastError(err); }
  });
  await load();
  void empty; void linkOut; void me;
}
