import { get } from '../api.js';
import { h, ic, mount, $, kpi, kpiSkeleton, skeleton, errorState, fmt, badge, prio, progress, avatar, empty, person, countUp } from '../ui.js';
import { barChart, lineChart, donut, hbars, SERIES } from '../charts.js';

export const itemHref = (kind, id) => ({ task: `/tasks/${id}`, video: `/videos/${id}`, design: `/designs/${id}`, project: `/projects/${id}`, report: `/reports/daily?open=${id}`, leave: '/leave', creative: `/videos/${id}`, client: `/clients/${id}`, employee: `/employees/${id}`, trip: `/transport/trips/${id}`, work_report: `/reports/daily?open=${id}`, attendance: '/attendance' }[kind] || '#');
export const kindIcon = (k) => ({ task: 'tasks', video: 'video', design: 'palette', project: 'folder', report: 'report', leave: 'calendar', creative: 'video', client: 'briefcase', employee: 'users', trip: 'truck', work_report: 'report', attendance: 'clock', user: 'shield', settings: 'settings', vehicle: 'car' }[k] || 'activity');

const greet = () => { const hr = new Date().getHours(); return hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening'; };
const monthLabel = (m) => new Date(m + '-01T00:00:00').toLocaleDateString(undefined, { month: 'short' });
const dayLabel = (d) => new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short' });
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

// Small inline SVG pieces for the hero: a progress ring and a sparkline.
function ring(value, id) {
  const r = 22, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, value || 0));
  return h`<svg class="ring" viewBox="0 0 56 56" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fb923c"/><stop offset="1" stop-color="#ef4444"/></linearGradient></defs><circle cx="28" cy="28" r="${r}" class="ring-track"/><circle cx="28" cy="28" r="${r}" class="ring-val" stroke="url(#${id})" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - v / 100)).toFixed(1)}" style="--c:${c.toFixed(1)}"/><text x="28" y="32" text-anchor="middle">${Math.round(v)}%</text></svg>`;
}
function spark(values) {
  if (!values.length) return '';
  const W = 132, H = 34, max = Math.max(1, ...values), n = values.length;
  const pts = values.map((v, i) => [n === 1 ? W : (i / (n - 1)) * W, H - 3 - (v / max) * (H - 8)]);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const last = pts.at(-1);
  return h`<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="spk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ef4444" stop-opacity=".45"/><stop offset="1" stop-color="#ef4444" stop-opacity="0"/></linearGradient></defs><path d="${line} L${W} ${H} L0 ${H} Z" fill="url(#spk)"/><path d="${line}" class="spark-line"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3" class="spark-dot"/></svg>`;
}
const head = (icon, title, sub = '', action = '') => h`<div class="card-head"><div class="ch"><span class="ch-ico">${ic(icon)}</span><h2>${title}</h2>${sub ? h`<div class="sub">${sub}</div>` : ''}</div>${action}</div>`;
const section = (label, note = '') => h`<div class="dash-sec"><span>${label}</span>${note ? h`<em>${note}</em>` : ''}</div>`;
const shortDay = (d) => new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export default async function dashboard({ el, me, setCrumbs }) {
  setCrumbs([{ label: 'Dashboard' }]);
  const first = (me.employee?.full_name || '').split(' ')[0];
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: me.company.timezone || undefined });
  el.classList.add('page-dash');
  mount(el, h`
    <section class="hero"><div class="aurora" aria-hidden="true"><i></i><i></i><i></i></div>
      <div>
        <div class="hero-top"><div class="eyebrow">${today}</div><span class="live-chip"><i></i>Live · <span data-clock></span></span></div>
        <h1>${greet()}${first ? h`, <em>${first}</em>` : ''}</h1>
        <p>Live overview of ${me.company.name}${me.user.role === 'super_admin' ? '' : ' for the teams you manage'} — every campaign, edit and approval in one place. Updated <span data-updated>just now</span>.</p>
        <div class="hero-actions">
          ${me.permissions.includes('tasks.manage') ? h`<button class="btn primary" data-newtask>${ic('plus')} New task</button>` : ''}
          <a class="btn" href="/analytics">${ic('download')} Reports</a>
          <button class="btn" data-refresh>${ic('refresh')} Refresh</button>
        </div>
      </div>
      <div class="hero-stats" data-hero>${[1, 2, 3].map(() => h`<div class="hero-stat"><div class="skel" style="height:10px;width:60%;opacity:.3"></div><div class="skel" style="height:26px;width:50%;margin-top:10px;opacity:.3"></div></div>`)}</div>
    </section>
    <div data-body>${kpiSkeleton(6)}${skeleton(5)}</div>`);
  const body = $('[data-body]', el);
  let firstRender = true;
  const clockEl = $('[data-clock]', el);
  const tick = () => { clockEl.textContent = new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: me.company.timezone || undefined }); };
  tick();
  const clock = setInterval(tick, 1000);

  async function load() {
    let d;
    try { d = await get('/dashboard'); } catch (e) { mount(body, errorState(e)); body.querySelector('[data-retry]')?.addEventListener('click', load); return; }
    render(d);
    if (firstRender) { firstRender = false; el.classList.add('dash-enter'); countUp(el); setTimeout(() => el.classList.remove('dash-enter'), 1400); }
    $('[data-updated]', el).textContent = new Date(d.generatedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: me.company.timezone || undefined });
  }

  function render(d) {
    const k = d.kpis;
    const delta = k.monthlyOutputPrev ? Math.round(((k.monthlyOutput - k.monthlyOutputPrev) / k.monthlyOutputPrev) * 100) : null;
    const deptAvg = (() => { const r = d.departments.filter(x => x.on_time_rate !== null); return r.length ? Math.round(r.reduce((a, b) => a + b.on_time_rate, 0) / r.length) : null; })();
    const monthlyTotals = d.monthly.map(m => (m.tasks || 0) + (m.creatives || 0));
    mount($('[data-hero]', el), h`
      <a class="hero-stat" href="/performance" data-link><div class="l">${ic('trend')} Monthly output</div><div class="v"><span data-num="${k.monthlyOutput}">${k.monthlyOutput}</span></div><div class="f">${delta === null ? 'Tasks + creatives approved' : h`<span class="${delta >= 0 ? 'delta-up' : 'delta-down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}%</span> vs last month`}</div>${spark(monthlyTotals)}</a>
      <a class="hero-stat has-ring" href="/performance" data-link><div><div class="l">${ic('target')} On-time delivery</div><div class="v">${k.onTimeRate ?? '—'}${k.onTimeRate !== null ? h`<small>%</small>` : ''}</div><div class="f">Dept. avg ${deptAvg ?? '—'}${deptAvg !== null ? '%' : ''} · 30 days</div></div>${ring(k.onTimeRate ?? 0, 'rg-ontime')}</a>
      <a class="hero-stat has-ring" href="/attendance" data-link><div><div class="l">${ic('clock')} Present today</div><div class="v"><span data-num="${k.presentToday}">${k.presentToday}</span><small> / ${k.expectedToday}</small></div><div class="f">${d.attendanceToday.late || 0} late · ${d.attendanceToday.on_leave || 0} on leave</div></div>${ring(pct(k.presentToday, k.expectedToday), 'rg-present')}</a>`);
    mount(body, h`
      <div class="kpis kpis-6">
        ${kpi({ label: 'Pending approvals', value: k.pendingApprovals, iconName: 'hourglass', href: '#approvals', foot: h`${d.pending.creatives} creative · ${d.pending.tasks} task · ${d.pending.reports} report · ${d.pending.leave} leave` })}
        ${kpi({ label: 'Overdue tasks', value: k.overdueTasks, iconName: 'alert', href: '/tasks?status=overdue', alert: k.overdueTasks > 0, foot: 'Past deadline, not completed' })}
        ${kpi({ label: 'Active projects', value: k.activeProjects, iconName: 'folder', href: '/projects', tone: 'violet', meter: k.activeProjects ? 100 - pct(d.attention.length, k.activeProjects) : null, foot: h`${d.attention.length} need attention` })}
        ${kpi({ label: 'Tasks in progress', value: k.inProgressTasks, iconName: 'activity', href: '/tasks?status=in_progress', tone: 'blue', meter: pct(k.completedTasks, k.totalTasks), foot: h`${k.completedTasks} of ${k.totalTasks} completed` })}
        ${kpi({ label: 'Clients', value: k.totalClients, iconName: 'briefcase', href: '/clients', tone: 'orange', meter: pct(k.activeClients, k.totalClients), foot: h`${k.activeClients} active` })}
        ${kpi({ label: 'Team members', value: k.totalEmployees, iconName: 'users', href: '/employees', tone: 'green', meter: pct(k.activeEmployees, k.totalEmployees), foot: h`${k.activeEmployees} active` })}
      </div>

      ${section('Approvals & activity', 'What needs you right now')}
      <div class="grid g-main">
        <div class="card" id="approvals"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('hourglass')}</span><h2>Pending approvals</h2><div class="sub">Waiting on a decision, oldest first</div></div></div>
          <div class="card-body flush">${d.pendingList.length ? h`<div class="list">${d.pendingList.map(p => {
            const kind = p.kind === 'creative' ? p.sub : p.kind;
            return h`<a class="list-item" href="${itemHref(kind, p.id)}" data-link><span class="kind-ico ${kind}">${ic({ video: 'video', design: 'palette', task: 'tasks', report: 'report', leave: 'calendar' }[kind])}</span>
              <div class="grow" style="min-width:0"><div class="main-t truncate">${kind === 'report' ? `Daily report · ${fmt.date(p.title.slice(0, 10))}` : fmt.label(p.title)}${p.revision ? h` <span class="tag">v${p.revision}</span>` : ''}</div><div class="meta truncate">${fmt.label(kind)} · ${p.who || '—'} · ${fmt.ago(p.at)}</div></div>
              <span class="btn sm">Review</span></a>`;
          })}</div>` : empty('All caught up', 'Nothing is waiting for your approval.', { iconName: 'circleCheck', small: true })}</div></div>
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('chart')}</span><h2>Weekly work activity</h2><div class="sub">Last 7 days</div></div></div><div class="card-body" data-weekly></div></div>
      </div>

      ${section('Productivity', 'Output over time')}
      <div class="grid g-main">
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('trend')}</span><h2>Monthly productivity</h2><div class="sub">Tasks completed and creatives approved, last 6 months</div></div></div><div class="card-body" data-monthly></div></div>
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('target')}</span><h2>Task status</h2><div class="sub">All tasks in your scope</div></div></div><div class="card-body" data-status></div></div>
      </div>

      ${section('Teams & production', 'Departments, attendance, videos')}
      <div class="grid g-3">
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('building')}</span><h2>Department task completion</h2><div class="sub">Completed in last 30 days · on-time %</div></div></div><div class="card-body" data-depts></div></div>
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('clock')}</span><h2>Attendance overview</h2><div class="sub">Last 14 days</div></div></div><div class="card-body" data-att></div></div>
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('video')}</span><h2>Video approvals</h2><div class="sub">All videos in your scope</div></div><a class="btn sm ghost" href="/videos">Open</a></div><div class="card-body" data-video></div></div>
      </div>

      ${section('Deadlines & risks', 'What could slip')}
      <div class="grid g-3">
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('flag')}</span><h2>Projects needing attention</h2></div></div><div class="card-body flush">${d.attention.length ? h`<div class="list">${d.attention.map(p => h`<a class="list-item" href="/projects/${p.id}" data-link><div class="grow" style="min-width:0"><div class="main-t truncate">${p.name}</div><div class="meta">${p.reasons.join(' · ')}</div></div><div style="width:70px">${progress(p.progress, { tone: 'warn', label: false })}</div></a>`)}</div>` : empty('All on track', 'No projects are behind schedule.', { iconName: 'circleCheck', small: true })}</div></div>
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('calendar')}</span><h2>Upcoming deadlines</h2><div class="sub">Next 7 days</div></div></div><div class="card-body flush">${d.upcoming.length ? h`<div class="list">${d.upcoming.map(u => h`<a class="list-item" href="${itemHref(u.kind, u.id)}" data-link><span class="kind-ico ${u.kind}">${ic(kindIcon(u.kind))}</span><div class="grow" style="min-width:0"><div class="main-t truncate">${u.title}</div><div class="meta">${fmt.label(u.kind)}${u.priority ? h` · ${fmt.label(u.priority)}` : ''}</div></div><span class="small nowrap ${u.deadline === undefined ? '' : ''}">${fmt.due(u.deadline)}</span></a>`)}</div>` : empty('Nothing due', 'No deadlines in the next week.', { iconName: 'calendar', small: true })}</div></div>
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('alert')}</span><h2>Overdue tasks</h2></div><a class="btn sm ghost" href="/tasks?status=overdue">View all</a></div><div class="card-body flush">${d.overdueTasks.length ? h`<div class="list">${d.overdueTasks.map(t => h`<a class="list-item" href="/tasks/${t.id}" data-link><div class="grow" style="min-width:0"><div class="main-t truncate">${t.title}</div><div class="meta truncate">${t.assignees || 'Unassigned'}${t.project_name ? ` · ${t.project_name}` : ''}</div></div><span class="small overdue-text nowrap">${fmt.due(t.deadline)}</span></a>`)}</div>` : empty('No overdue tasks', 'Everything is on schedule.', { iconName: 'circleCheck', small: true })}</div></div>
      </div>

      ${section('Projects & people', 'Progress and team pulse')}
      <div class="grid g-3">
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('folder')}</span><h2>Project progress</h2></div><a class="btn sm ghost" href="/projects">All projects</a></div><div class="card-body">${d.projectProgress.length ? hbars(d.projectProgress.map(p => ({ label: p.name, value: p.progress, display: `${p.progress}%`, href: `/projects/${p.id}` })), { max: 100 }) : empty('No active projects', '', { small: true })}</div></div>
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('activity')}</span><h2>Recent activity</h2></div></div><div class="card-body">${d.activity.length ? h`<div class="timeline">${d.activity.map(a => h`<div class="tl-item"><div class="tl-dot ${a.action.includes('approved') || a.action.includes('completed') ? 'good' : a.action.includes('changes') || a.action.includes('revision') ? 'warn' : 'accent'}"></div><div class="tl-body"><a href="${itemHref(a.entity, a.entity_id)}" data-link style="color:var(--ink)"><b>${a.user_name || 'System'}</b> <span class="muted">${a.summary}</span></a><div class="tl-time">${fmt.ago(a.created_at)}</div></div></div>`)}</div>` : empty('No activity yet', '', { small: true })}</div></div>
        <div class="card"><div class="card-head"><div class="ch"><span class="ch-ico">${ic('users')}</span><h2>Employee activity</h2><div class="sub">Today</div></div></div><div class="card-body flush"><div class="list">${d.employeeActivity.map(e => h`<a class="list-item" href="/employees/${e.id}" data-link>${avatar(e.full_name, e.photo_url, 'sm')}<div class="grow" style="min-width:0"><div class="main-t truncate">${e.full_name}</div><div class="meta truncate">${e.att ? `In ${e.check_in}` : 'Not checked in'} · ${e.active_tasks} active · ${e.reports_today ? 'reported' : 'no report yet'}</div></div>${e.att ? badge('attendance', e.att) : h`<span class="xs muted">${e.last_active ? fmt.ago(e.last_active) : ''}</span>`}</a>`)}</div></div></div>
      </div>`);

    barChart($('[data-weekly]', body), { labels: d.weekly.map(w => w.date), short: dayLabel, series: [{ name: 'Tasks completed', values: d.weekly.map(w => w.tasks_completed) }, { name: 'Daily reports', values: d.weekly.map(w => w.reports) }, { name: 'Creative submissions', values: d.weekly.map(w => w.submissions) }] });
    lineChart($('[data-monthly]', body), { labels: d.monthly.map(m => m.month), short: monthLabel, series: [{ name: 'Tasks completed', values: d.monthly.map(m => m.tasks) }, { name: 'Creatives approved', values: d.monthly.map(m => m.creatives) }] });
    const st = Object.fromEntries(d.statusDist.map(s => [s.status, s.n]));
    donut($('[data-status]', body), { items: [
      { label: 'Not started', value: st.not_started || 0, color: 'var(--ink-4)' }, { label: 'In progress', value: st.in_progress || 0, color: SERIES[0] },
      { label: 'Under review', value: st.under_review || 0, color: 'var(--s3)' }, { label: 'On hold / blocked', value: (st.on_hold || 0) + (st.blocked || 0), color: 'var(--s4)' },
      { label: 'Completed', value: st.completed || 0, color: 'var(--s6)' }
    ], sub: 'tasks' });
    $('[data-depts]', body).innerHTML = String(d.departments.length ? hbars(d.departments.map(x => ({ label: x.name, value: x.completed, display: h`${x.completed} <span class="muted" style="font-weight:400">· ${x.on_time_rate ?? '—'}${x.on_time_rate !== null ? '%' : ''} on time${x.overdue ? h` · <span class="overdue-text">${x.overdue} overdue</span>` : ''}</span>` }))) : empty('No departments in scope', '', { small: true }));
    barChart($('[data-att]', body), { labels: d.attendanceTrend.map(a => a.date), short: shortDay, stacked: true, height: 200, series: [{ name: 'Present', values: d.attendanceTrend.map(a => a.present), color: 'var(--s6)' }, { name: 'Late', values: d.attendanceTrend.map(a => a.late), color: 'var(--s4)' }, { name: 'Half day', values: d.attendanceTrend.map(a => a.half_day), color: 'var(--s2)' }] });
    const v = d.videoStats;
    $('[data-video]', body).innerHTML = String(h`<div class="grid g-2" style="gap:10px">
      <div><div class="kpi-label">Awaiting approval</div><div class="kpi-value">${v.pending || 0}</div></div>
      <div><div class="kpi-label">Changes requested</div><div class="kpi-value">${v.changes || 0}</div></div>
      <div><div class="kpi-label">In production</div><div class="kpi-value">${v.in_production || 0}</div></div>
      <div><div class="kpi-label">Approved / delivered</div><div class="kpi-value">${v.approved || 0}<small> / ${v.delivered || 0}</small></div></div></div>
      <div class="mt-16"><div class="row between small"><span class="muted">First-pass approval rate</span><b>${v.first_pass_rate ?? '—'}${v.first_pass_rate !== null ? '%' : ''}</b></div><div class="mt-4">${progress(v.first_pass_rate || 0, { label: false, tone: 'good' })}</div><div class="xs muted mt-4">Share of approved videos accepted with no revisions.</div></div>`);
    void prio; void person;
  }

  $('[data-refresh]', el).onclick = load;
  $('[data-newtask]', el)?.addEventListener('click', async () => { const t = await (await import('./tasks.js')).openTaskForm(); if (t) window.__navigate(`/tasks/${t.id}`); });
  await load();
  const timer = setInterval(() => { if (!document.hidden) load(); }, 60000);
  return () => { clearInterval(timer); clearInterval(clock); };
}
