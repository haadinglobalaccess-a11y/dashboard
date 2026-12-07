import { get, post } from '../api.js';
import { h, ic, mount, $, kpi, skeleton, errorState, fmt, badge, prio, empty, toast, toastError, promptDialog, on } from '../ui.js';
import { openReportForm } from './workReports.js';
import { openSubmitForm } from './creatives.js';
import { completeTripDialog } from './transport.js';
import { openLeaveForm } from './attendance.js';

// The server reports check-in times in the company time zone, so the live clock uses it too.
function nowInCompanyTz(tz) {
  const opts = { hour: '2-digit', minute: '2-digit', hour12: false };
  try { return new Date().toLocaleTimeString('en-GB', { ...opts, timeZone: tz || undefined }); }
  catch { return new Date().toLocaleTimeString('en-GB', opts); }
}

export default async function workspace({ el, me, setCrumbs, navigate }) {
  setCrumbs([{ label: 'My Workspace' }]);
  const first = (me.employee?.full_name || me.user.email).split(' ')[0];
  mount(el, h`<div class="page-head"><div><h1>My Workspace</h1><p class="desc">Hi ${first} — your day at a glance: attendance, assigned work, reports and approvals.</p></div>
    <div class="page-actions">${me.employee ? h`<button class="btn" data-leave>${ic('calendar')} Request leave</button><button class="btn primary" data-report>${ic('report')} Submit daily report</button>` : ''}</div></div>
    <div data-body>${skeleton(6)}</div>`);
  const body = $('[data-body]', el);

  async function load() {
    try {
      const [w, att] = await Promise.all([get('/workspace'), get('/attendance/me')]);
      render(w, att);
    } catch (e) { mount(body, errorState(e)); body.querySelector('[data-retry]')?.addEventListener('click', load); }
  }

  function attCard(a) {
    if (!a.linked) return h`<div class="notice">${ic('info')}<span>Your login isn’t linked to an employee record, so attendance isn’t tracked.</span></div>`;
    const r = a.record;
    const state = !r ? 'out' : r.check_out ? 'done' : 'in';
    return h`<div class="clock">
      <div><div class="xs muted">${fmt.dateLong(a.date)}</div><div class="time" data-clock>${a.now}</div></div>
      <div class="grow">
        ${state === 'out' ? h`<div class="small muted">Not checked in yet · work starts ${a.policy.work_start} (grace ${a.policy.late_grace_minutes} min)</div>` : ''}
        ${state === 'in' ? h`<div class="row wrap gap-4">${badge('attendance', r.status)}<span class="small muted">Checked in at <b>${r.check_in}</b></span></div>` : ''}
        ${state === 'done' ? h`<div class="row wrap gap-4">${badge('attendance', r.status)}<span class="small muted">${r.check_in} → ${r.check_out} · ${fmt.mins(r.minutes)}</span></div>` : ''}
        ${a.status === 'on_leave' && !r ? h`<div class="mt-4">${badge('attendance', 'on_leave')}</div>` : ''}
      </div>
      ${state === 'out' ? h`<button class="btn primary lg" data-checkin>${ic('login')} Check in</button>` : ''}
      ${state === 'in' ? h`<button class="btn lg" data-checkout>${ic('logout')} Check out</button>` : ''}
      ${state === 'done' ? h`<span class="badge good plain">${ic('check')} Day complete</span>` : ''}
    </div>
    <div class="xs muted mt-12">${ic('lock')} Only the times you check in and out are recorded — no location or device tracking.</div>`;
  }

  function render(w, a) {
    if (!w.linked) { mount(body, empty('No employee record linked', 'Ask your administrator to link your login to an employee profile.', { iconName: 'user' })); return; }
    const m = w.metrics;
    const pendingRev = w.reports.filter(r => r.status === 'revision_required');
    const changes = w.creatives.filter(c => c.approval_status === 'changes_requested');
    mount(body, h`
      <div class="grid g-main">
        <div class="card"><div class="card-head"><h2>Attendance</h2><a class="btn sm ghost" href="/attendance">History</a></div><div class="card-body" data-att>${attCard(a)}</div></div>
        <div class="card"><div class="card-head"><h2>Today</h2></div><div class="card-body stack gap-12">
          ${w.reportedToday ? h`<div class="notice good">${ic('circleCheck')}<span>Daily report submitted for today.</span></div>` : h`<div class="notice warn">${ic('report')}<span>You haven’t submitted today’s work report yet.</span></div>`}
          ${pendingRev.length ? h`<div class="notice bad">${ic('alert')}<span>${pendingRev.length} report${pendingRev.length > 1 ? 's need' : ' needs'} corrections from your manager.</span></div>` : ''}
          ${changes.length ? h`<div class="notice bad">${ic('alert')}<span>Revisions requested on ${changes.map(c => c.title).join(', ')}.</span></div>` : ''}
          <div class="row between small"><span class="muted">Annual leave remaining</span><b>${w.leave.remaining} of ${w.leave.allowance} days</b></div>
        </div></div>
      </div>

      <div class="kpis mt-16">
        ${kpi({ label: 'Open tasks', value: w.tasks.length, iconName: 'tasks', href: '/tasks?mine=1', foot: h`${w.tasks.filter(t => t.is_overdue).length} overdue` , alert: w.tasks.some(t => t.is_overdue) })}
        ${kpi({ label: 'Completed (30 days)', value: m.tasks_completed, iconName: 'circleCheck', foot: h`On time: ${fmt.pct(m.on_time_rate)}` })}
        ${kpi({ label: 'First-pass approvals', value: m.first_pass_rate ?? '—', suffix: m.first_pass_rate !== null ? '%' : '', iconName: 'target', foot: `${m.creatives_approved} creatives approved` })}
        ${kpi({ label: 'Attendance (30 days)', value: m.attendance_rate ?? '—', suffix: m.attendance_rate !== null ? '%' : '', iconName: 'clock', foot: `${m.days_late} late day${m.days_late === 1 ? '' : 's'}` })}
      </div>

      <div class="grid g-main">
        <div class="card"><div class="card-head"><div><h2>My tasks</h2><div class="sub">Open work assigned to you, by deadline</div></div><a class="btn sm ghost" href="/tasks?mine=1">All my tasks</a></div>
          <div class="card-body flush">${w.tasks.length ? h`<div class="list">${w.tasks.slice(0, 8).map(t => h`<a class="list-item" href="/tasks/${t.id}" data-link><span class="kind-ico task">${ic('tasks')}</span><div class="grow" style="min-width:0"><div class="main-t truncate">${t.title}</div><div class="meta truncate">${t.code}${t.project_name ? ` · ${t.project_name}` : ''}</div></div><span class="desktop-only">${prio(t.priority)}</span>${badge('task', t.status)}<span class="small nowrap ${t.is_overdue ? 'overdue-text' : 'muted'}" style="width:84px;text-align:right">${fmt.due(t.deadline)}</span></a>`)}</div>` : empty('No open tasks', 'Nice — you’re all caught up.', { iconName: 'circleCheck', small: true })}</div></div>
        <div class="card"><div class="card-head"><div><h2>Notifications</h2></div><a class="btn sm ghost" href="/notifications">All</a></div>
          <div class="card-body flush">${w.notifications.length ? h`<div class="list">${w.notifications.map(n => h`<a class="list-item" href="${n.link || '/notifications'}" data-link><div class="grow" style="min-width:0"><div class="main-t truncate" style="${n.read_at ? 'font-weight:450' : ''}">${n.title}</div><div class="meta">${fmt.ago(n.created_at)}</div></div>${n.read_at ? '' : h`<span class="badge accent plain">New</span>`}</a>`)}</div>` : empty('No notifications', '', { iconName: 'bell', small: true })}</div></div>
      </div>

      ${w.creatives.length ? h`<div class="card mt-16"><div class="card-head"><div><h2>My videos & designs</h2><div class="sub">Submit previews for approval in one step</div></div></div>
        <div class="card-body flush"><div class="list">${w.creatives.map(c => h`<div class="list-item"><span class="kind-ico ${c.kind}">${ic(c.kind === 'video' ? 'video' : 'palette')}</span>
          <a class="grow" style="min-width:0;color:inherit" href="/${c.kind === 'video' ? 'videos' : 'designs'}/${c.id}" data-link><div class="main-t truncate">${c.title} ${c.revision ? h`<span class="tag">v${c.revision}</span>` : ''}</div><div class="meta truncate">${c.code} · due ${fmt.due(c.deadline)}${c.approval_status === 'changes_requested' && c.feedback ? ` · “${c.feedback}”` : ''}</div></a>
          <span class="desktop-only">${badge(c.kind === 'video' ? 'production' : 'designProduction', c.production_status)}</span>
          ${['approved', 'delivered'].includes(c.production_status) || c.approval_status === 'pending' ? '' : h`<button class="btn sm primary" data-submit="${c.id}" data-kind="${c.kind}">${ic('upload')} Submit</button>`}</div>`)}</div></div></div>` : ''}

      ${w.trips.length ? h`<div class="card mt-16"><div class="card-head"><div><h2>My trips</h2><div class="sub">Tap to start or finish a trip</div></div><a class="btn sm ghost" href="/transport">All trips</a></div>
        <div class="card-body flush"><div class="list">${w.trips.map(t => h`<div class="list-item"><span class="kind-ico">${ic('truck')}</span><a class="grow" style="min-width:0;color:inherit" href="/transport/trips/${t.id}" data-link><div class="main-t truncate">${t.pickup} → ${t.destination}</div><div class="meta">${fmt.date(t.date)}${t.departure_time ? ` · ${t.departure_time}` : ''}${t.vehicle_name ? ` · ${t.vehicle_name}` : ''}</div></a>${badge('trip', t.status)}
          ${t.status === 'scheduled' ? h`<button class="btn sm" data-start="${t.id}">${ic('play')} Start</button>` : t.status === 'in_progress' ? h`<button class="btn sm primary" data-complete="${t.id}">${ic('flag')} Finish</button>` : ''}</div>`)}</div></div></div>` : ''}

      <div class="card mt-16"><div class="card-head"><div><h2>My recent reports</h2><div class="sub">Manager review status and feedback</div></div><a class="btn sm ghost" href="/reports/daily">All reports</a></div>
        <div class="card-body flush">${w.reports.length ? h`<div class="list">${w.reports.map(r => h`<a class="list-item" href="/reports/daily?open=${r.id}" data-link><span class="kind-ico report">${ic('report')}</span><div class="grow" style="min-width:0"><div class="main-t truncate">${fmt.dateLong(r.date)}</div><div class="meta truncate">${r.status === 'revision_required' && r.feedback ? `Feedback: ${r.feedback}` : r.description}</div></div><span class="small muted nowrap desktop-only">${fmt.hours(r.hours)}</span>${badge('report', r.status)}</a>`)}</div>` : empty('No reports yet', 'Submit your first daily report above.', { iconName: 'report', small: true })}</div></div>`);

    const clock = $('[data-clock]', body);
    if (clock) { const tick = setInterval(() => { if (!document.body.contains(clock)) return clearInterval(tick); clock.textContent = nowInCompanyTz(me.company.timezone); }, 15000); }
  }

  on(el, 'click', '[data-checkin], [data-checkout]', async (e, b) => {
    b.disabled = true;
    try {
      const out = b.matches('[data-checkout]');
      const r = await post(out ? '/attendance/check-out' : '/attendance/check-in', {});
      toast(out ? `Checked out at ${r.check_out}` : `Checked in at ${r.check_in}${r.status === 'late' ? ' (late)' : ''}`);
      load();
    } catch (err) { toastError(err); b.disabled = false; }
  });
  on(el, 'click', '[data-submit]', async (e, b) => { if (await openSubmitForm({ id: +b.dataset.submit, kind: b.dataset.kind })) load(); });
  on(el, 'click', '[data-start]', async (e, b) => { try { await post(`/trips/${b.dataset.start}/start`); toast('Trip started — drive safe'); load(); } catch (err) { toastError(err); } });
  on(el, 'click', '[data-complete]', async (e, b) => { if (await completeTripDialog(+b.dataset.complete)) load(); });
  $('[data-report]', el)?.addEventListener('click', async () => { if (await openReportForm()) { toast('Report submitted'); load(); } });
  $('[data-leave]', el)?.addEventListener('click', async () => { if (await openLeaveForm()) { toast('Leave request sent'); } });
  void promptDialog; void navigate;
  await load();
}
