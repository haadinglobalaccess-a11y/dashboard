import { get, download } from '../api.js';
import { h, ic, mount, $, $$, fmt, errorState, skeleton, empty, toastError, todayIso, addDaysIso, esc } from '../ui.js';
import { barChart, hbars, SERIES } from '../charts.js';

function rangeBar(from, to) {
  const presets = [['7d', 'Last 7 days', 6], ['30d', 'Last 30 days', 29], ['90d', 'Last 90 days', 89]];
  return h`<div class="toolbar"><div class="seg">${presets.map(([k, l, n]) => h`<button data-preset="${n}" class="${from === addDaysIso(todayIso(), -n) && to === todayIso() ? 'on' : ''}">${l}</button>`)}<button data-preset="month" class="${from === todayIso().slice(0, 8) + '01' && to === todayIso() ? 'on' : ''}">This month</button></div>
    <label class="row gap-4 small muted">From <input class="input" type="date" value="${from}" data-from></label><label class="row gap-4 small muted">To <input class="input" type="date" value="${to}" max="${todayIso()}" data-to></label></div>`;
}
function bindRange(root, cb) {
  $$('[data-preset]', root).forEach(b => b.onclick = () => {
    const p = b.dataset.preset;
    cb(p === 'month' ? todayIso().slice(0, 8) + '01' : addDaysIso(todayIso(), -Number(p)), todayIso());
  });
  const f = $('[data-from]', root), t = $('[data-to]', root);
  const ch = () => { if (f.value && t.value) cb(f.value <= t.value ? f.value : t.value, f.value <= t.value ? t.value : f.value); };
  f.onchange = ch; t.onchange = ch;
}
const pctCell = (v) => (v === null || v === undefined ? h`<span class="muted">—</span>` : h`<span class="${v >= 85 ? '' : v >= 60 ? '' : 'overdue-text'}">${v}%</span>`);

export async function performance({ el, setCrumbs }) {
  setCrumbs([{ label: 'Reports & Analytics', href: '/analytics' }, { label: 'Department Performance' }]);
  let from = addDaysIso(todayIso(), -29), to = todayIso();
  mount(el, h`<div class="page-head"><div><h1>Department Performance</h1><p class="desc">Delivery, quality and reliability by department and person. Hours logged are context only — they are never treated as a measure of quality.</p></div>
    <div class="page-actions"><button class="btn" data-x="department_performance">${ic('download')} Departments</button><button class="btn" data-x="employee_performance">${ic('download')} People</button></div></div>
    <div data-range></div><div data-body>${skeleton(5)}</div>`);
  async function load() {
    mount($('[data-range]', el), rangeBar(from, to));
    bindRange(el, (f, t) => { from = f; to = t; load(); });
    const body = $('[data-body]', el);
    try {
      const d = await get('/analytics/departments', { from, to });
      mount(body, h`
        <div class="grid g-2">
          <div class="card"><div class="card-head"><div><h2>Tasks completed by department</h2><div class="sub">${fmt.date(from)} – ${fmt.date(to)}</div></div></div><div class="card-body" data-c1></div></div>
          <div class="card"><div class="card-head"><div><h2>On-time delivery</h2><div class="sub">Share of completed tasks delivered by their deadline</div></div></div><div class="card-body">${hbars(d.departments.map(x => ({ label: x.department, value: x.on_time_rate ?? 0, display: x.on_time_rate === null ? '—' : `${x.on_time_rate}%` })), { max: 100, color: SERIES[2] })}</div></div>
        </div>
        <div class="card mt-16"><div class="card-head"><h2>Departments</h2></div><div class="table-wrap mt-8"><table class="table"><thead><tr><th>Department</th><th>Staff</th><th>Completed</th><th>On-time</th><th>Open</th><th>Overdue now</th><th class="hide-sm">Creatives approved</th><th class="hide-sm">Reports</th><th>Attendance</th></tr></thead><tbody>
          ${d.departments.map(x => h`<tr><td style="font-weight:550">${x.department}</td><td class="tnum">${x.headcount}</td><td class="tnum">${x.completed}</td><td class="tnum">${pctCell(x.on_time_rate)}</td><td class="tnum">${x.open}</td><td class="tnum ${x.overdue ? 'overdue-text' : ''}">${x.overdue}</td><td class="tnum hide-sm">${x.creatives}</td><td class="tnum hide-sm">${x.reports}</td><td class="tnum">${pctCell(x.attendance_rate)}</td></tr>`)}
        </tbody></table></div></div>
        <div class="card mt-16"><div class="card-head"><h2>People</h2></div><div class="table-wrap mt-8"><table class="table"><thead><tr><th>Employee</th><th class="hide-sm">Department</th><th>Completed</th><th>On-time</th><th>Overdue</th><th class="hide-sm">First-pass</th><th class="hide-sm">Report acceptance</th><th>Attendance</th><th class="hide-sm">Punctuality</th><th class="hide-sm">Hours <span class="xs">(context)</span></th></tr></thead><tbody>
          ${d.employees.map(x => h`<tr><td style="font-weight:550">${x.employee}</td><td class="hide-sm">${x.department}</td><td class="tnum">${x.tasks_completed}</td><td class="tnum">${pctCell(x.on_time_rate)}</td><td class="tnum ${x.open_overdue ? 'overdue-text' : ''}">${x.open_overdue}</td><td class="tnum hide-sm">${pctCell(x.first_pass_rate)}</td><td class="tnum hide-sm">${pctCell(x.report_approval_rate)}</td><td class="tnum">${pctCell(x.attendance_rate)}</td><td class="tnum hide-sm">${pctCell(x.punctuality_rate)}</td><td class="tnum hide-sm muted">${fmt.hours(x.hours_logged)}</td></tr>`)}
        </tbody></table></div></div>
        <div class="card mt-16"><div class="card-head"><h2>How these metrics are defined</h2></div><div class="card-body"><dl class="props" style="grid-template-columns:180px 1fr">${d.definitions.map(x => h`<dt>${x.label}</dt><dd class="small">${x.definition}</dd>`)}<dt>Hours logged</dt><dd class="small">Taken from daily reports for workload planning. Not a performance score — long hours don’t mean better work.</dd></dl></div></div>`);
      barChart($('[data-c1]', body), { labels: d.departments.map(x => x.department), short: (l) => l.split(/[ /]/)[0], series: [{ name: 'Tasks completed', values: d.departments.map(x => x.completed) }] });
    } catch (e) { mount(body, errorState(e)); }
  }
  $$('[data-x]', el).forEach(b => b.onclick = () => download(`/analytics/reports/${b.dataset.x}`, { format: 'xlsx', from, to }).catch(toastError));
  await load();
}

export async function reports({ el, setCrumbs, can, query }) {
  setCrumbs([{ label: 'Reports & Analytics' }]);
  const list = await get('/analytics/reports');
  let type = query.get('type') || list[0]?.key, from = addDaysIso(todayIso(), -29), to = todayIso();
  const icons = { daily_work: 'report', weekly_work: 'report', monthly_work: 'report', employee_performance: 'users', department_performance: 'chart', task_completion: 'circleCheck', overdue_tasks: 'alert', video_production: 'video', video_approvals: 'hourglass', graphic_design: 'palette', attendance: 'clock', driver_trips: 'truck', project_progress: 'folder' };
  mount(el, h`<div class="page-head"><div><h1>Reports & Analytics</h1><p class="desc">Every report is built live from your records and limited to what your role can see. Export to Excel or CSV.</p></div>
    <div class="page-actions">${can('analytics.team') ? h`<a class="btn" href="/performance">${ic('trend')} Department performance</a>` : ''}</div></div>
    <div class="grid" style="grid-template-columns:250px minmax(0,1fr)" data-grid>
      <div class="card" style="align-self:start"><div class="card-body flush"><div class="list" data-list>${list.map(r => h`<a class="list-item" href="#" data-type="${r.key}" style="${r.key === type ? 'background:var(--accent-soft);color:var(--accent-ink)' : ''}">${ic(icons[r.key] || 'report')}<span class="small" style="font-weight:550">${r.title}</span></a>`)}</div></div></div>
      <div><div data-range></div><div data-out>${skeleton(4)}</div></div>
    </div>`);
  if (window.matchMedia('(max-width: 900px)').matches) $('[data-grid]', el).style.gridTemplateColumns = 'minmax(0,1fr)';
  async function load() {
    $$('[data-type]', el).forEach(a => { const on = a.dataset.type === type; a.style.background = on ? 'var(--accent-soft)' : ''; a.style.color = on ? 'var(--accent-ink)' : ''; });
    history.replaceState({}, '', `/analytics?type=${type}`);
    mount($('[data-range]', el), h`${rangeBar(from, to)}`);
    bindRange(el, (f, t) => { from = f; to = t; load(); });
    const out = $('[data-out]', el);
    out.style.opacity = '.6';
    try {
      const r = await get(`/analytics/reports/${type}`, { from, to });
      out.style.opacity = '';
      mount(out, h`<div class="card"><div class="card-head" style="padding-bottom:12px"><div><h2>${r.title}</h2><div class="sub">${fmt.date(r.from)} – ${fmt.date(r.to)} · ${r.rows.length} row${r.rows.length === 1 ? '' : 's'}</div></div>
        <div class="row"><button class="btn sm" data-fmt="csv">${ic('download')} CSV</button><button class="btn sm primary" data-fmt="xlsx">${ic('download')} Excel</button></div></div>
        ${r.rows.length ? h`<div class="table-wrap" style="max-height:62vh"><table class="table"><thead><tr>${r.columns.map(c => h`<th>${c.label}</th>`)}</tr></thead><tbody>
          ${r.rows.slice(0, 500).map(row => h`<tr>${r.columns.map(c => {
            const v = row[c.key];
            if (v === null || v === undefined || v === '') return h`<td class="muted">—</td>`;
            if (typeof v === 'string' && /^https?:\/\//.test(v)) return h`<td><a href="${v}" target="_blank" rel="noopener noreferrer">Link</a></td>`;
            if (typeof v === 'number') return h`<td class="tnum">${c.label.includes('%') ? `${v}%` : fmt.num(v)}</td>`;
            return h`<td class="${c.key === 'description' ? '' : 'nowrap'}" style="${c.key === 'description' ? 'min-width:260px' : ''}">${/_/.test(v) && !/ /.test(v) ? fmt.label(v) : v}</td>`;
          })}</tr>`)}</tbody></table></div>${r.rows.length > 500 ? h`<div class="table-foot">Showing first 500 rows — export for the full report.</div>` : ''}` : empty('No records in this period', 'Try a wider date range.', { iconName: 'calendar' })}</div>
        ${r.notes ? h`<div class="card mt-16"><div class="card-head"><h2>Metric definitions</h2></div><div class="card-body"><dl class="props" style="grid-template-columns:180px 1fr">${r.notes.map(n => h`<dt>${n.label}</dt><dd class="small">${n.definition}</dd>`)}</dl></div></div>` : ''}`);
      $$('[data-fmt]', out).forEach(b => b.onclick = () => download(`/analytics/reports/${type}`, { format: b.dataset.fmt, from, to }).catch(toastError));
    } catch (e) { out.style.opacity = ''; mount(out, errorState(e)); }
  }
  $('[data-list]', el).addEventListener('click', (e) => { const a = e.target.closest('[data-type]'); if (!a) return; e.preventDefault(); type = a.dataset.type; load(); });
  void esc;
  await load();
}
