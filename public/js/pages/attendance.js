import { get, post, put, download } from '../api.js';
import {
  h, ic, mount, $, $$, on, dataTable, formDrawer, promptDialog, lookup, opt, fmt, badge, person, toast, toastError, options, STATUS,
  errorState, skeleton, empty, todayIso, kpi, confirmDialog
} from '../ui.js';

const LEAVE_TYPES = [['annual', 'Annual'], ['sick', 'Sick'], ['casual', 'Casual'], ['unpaid', 'Unpaid'], ['other', 'Other']].map(([value, label]) => ({ value, label }));
const ATT_SHORT = { present: 'P', late: 'L', half_day: 'H', absent: 'A', on_leave: 'V', weekend: '·', future: '', not_checked_in: '–' };

export function openLeaveForm() {
  return formDrawer({
    title: 'Request leave', subtitle: 'Your manager is notified and can approve or reject it.',
    values: { type: 'annual', start_date: todayIso(), end_date: todayIso() },
    fields: [
      { name: 'type', label: 'Leave type', type: 'select', options: LEAVE_TYPES, required: true },
      { name: 'half_day', label: 'Half day', type: 'checkbox', hint: 'Only for a single day.' },
      { name: 'start_date', label: 'From', type: 'date', required: true },
      { name: 'end_date', label: 'To', type: 'date', required: true },
      { name: 'reason', label: 'Reason', type: 'textarea', rows: 3 }
    ],
    submitLabel: 'Send request',
    onSubmit: (v) => post('/leave', v)
  });
}

async function correctDialog(row, date, reload) {
  const r = await promptDialog({
    title: `Correct attendance — ${row.full_name}`, text: `${fmt.dateLong(date)}. Every correction is recorded in the audit log with your name.`,
    fields: [
      { name: 'status', label: 'Status', type: 'select', options: options(STATUS.attendance).filter(o => o.value !== 'not_checked_in'), required: true, value: ['not_checked_in'].includes(row.status) ? 'present' : row.status },
      { name: 'check_in', label: 'Check-in', type: 'time', value: row.check_in || '' },
      { name: 'check_out', label: 'Check-out', type: 'time', value: row.check_out || '' },
      { name: 'note', label: 'Reason for correction', required: true, placeholder: 'e.g. Forgot to check in, confirmed with manager' }
    ],
    confirm: 'Save correction',
    onSubmit: (v) => put('/attendance/manual', { ...v, employee_id: row.employee_id, date })
  });
  if (r) { toast('Attendance corrected'); reload(); }
}

export async function attendance({ el, me, can, setCrumbs }) {
  setCrumbs([{ label: 'Attendance' }]);
  const lk = await lookup();
  const manage = can('attendance.manage');
  let tab = manage ? 'daily' : 'mine';
  mount(el, h`
    <div class="page-head"><div><h1>Attendance</h1><p class="desc">Check-in/out records, late arrivals, half days and leave. Corrections by managers are audited. No GPS or biometric tracking is used.</p></div>
      <div class="page-actions">${manage ? h`<button class="btn" data-export>${ic('download')} Monthly report</button>` : ''}<a class="btn" href="/leave">${ic('calendar')} Leave</a></div></div>
    <div class="tabs">${manage ? h`<button data-tab="daily">Daily</button><button data-tab="monthly">Monthly</button>` : ''}${me.employee ? h`<button data-tab="mine">My attendance</button>` : ''}</div>
    <div data-body></div>`);
  const body = $('[data-body]', el);

  async function daily(date = todayIso(), dept = '') {
    mount(body, h`<div class="toolbar"><label class="row gap-4 small muted">Date <input class="input" type="date" value="${date}" max="${todayIso()}" data-date></label>
      <select class="select" data-dept><option value="">Department: All</option>${opt(lk.departments).map(o => h`<option value="${o.value}" ${String(o.value) === String(dept) ? 'selected' : ''}>${o.label}</option>`)}</select></div><div data-d>${skeleton(5)}</div>`);
    $('[data-date]', body).onchange = (e) => daily(e.target.value || todayIso(), dept);
    $('[data-dept]', body).onchange = (e) => daily(date, e.target.value);
    try {
      const d = await get('/attendance/daily', { date, department_id: dept });
      const s = d.summary;
      mount($('[data-d]', body), h`<div class="kpis">
        ${kpi({ label: 'Present', value: (s.present || 0) + (s.late || 0) + (s.half_day || 0), iconName: 'circleCheck', foot: `of ${d.rows.length} people` })}
        ${kpi({ label: 'Late', value: s.late || 0, iconName: 'clock' })}${kpi({ label: 'Half day', value: s.half_day || 0, iconName: 'hourglass' })}
        ${kpi({ label: 'On leave', value: s.on_leave || 0, iconName: 'calendar' })}${kpi({ label: date === todayIso() ? 'Not checked in' : 'Absent', value: (s.absent || 0) + (s.not_checked_in || 0), iconName: 'alert', alert: (s.absent || 0) > 0 })}</div>
        <div class="card"><div class="table-wrap"><table class="table"><thead><tr><th>Employee</th><th class="hide-sm">Department</th><th>Status</th><th>Check-in</th><th>Check-out</th><th class="hide-sm">Worked</th><th class="hide-sm">Source</th><th></th></tr></thead><tbody>
          ${d.rows.map((r, i) => h`<tr><td>${person(r.full_name, r.photo_url, { href: `/employees/${r.employee_id}`, sub: r.designation })}</td><td class="hide-sm">${r.department_name}</td><td>${badge('attendance', r.status)}</td><td class="tnum">${r.check_in || '—'}</td><td class="tnum">${r.check_out || '—'}</td><td class="tnum hide-sm">${fmt.mins(r.minutes)}</td>
            <td class="hide-sm">${r.source === 'manual' ? h`<span class="badge warn plain" title="${r.note || ''}">Corrected</span>` : r.id ? h`<span class="xs muted">Self</span>` : ''}</td>
            <td class="right">${r._canEdit ? h`<button class="btn sm ghost" data-fix="${i}">${ic('edit')} Correct</button>` : ''}</td></tr>`)}
        </tbody></table></div></div>`);
      on($('[data-d]', body), 'click', '[data-fix]', (e, b) => correctDialog(d.rows[+b.dataset.fix], date, () => daily(date, dept)));
    } catch (e) { mount($('[data-d]', body), errorState(e)); }
  }

  async function monthly(month = todayIso().slice(0, 7), empId = '') {
    mount(body, h`<div class="toolbar"><label class="row gap-4 small muted">Month <input class="input" type="month" value="${month}" data-month></label>${manage ? h`<select class="select" data-emp><option value="">Employee: All</option>${opt(lk.assignable).map(o => h`<option value="${o.value}" ${String(o.value) === String(empId) ? 'selected' : ''}>${o.label}</option>`)}</select>` : ''}
      <div class="legend" style="margin-left:auto">${['present', 'late', 'half_day', 'absent', 'on_leave'].map(s => h`<span><span class="att-cell ${s}" style="width:16px;height:16px">${ATT_SHORT[s]}</span>${STATUS.attendance[s][0]}</span>`)}</div></div><div data-mm>${skeleton(4)}</div>`);
    $('[data-month]', body).onchange = (e) => monthly(e.target.value || todayIso().slice(0, 7), empId);
    $('[data-emp]', body)?.addEventListener('change', (e) => monthly(month, e.target.value));
    try {
      const d = await get('/attendance/monthly', { month, employee_id: empId || (manage ? '' : me.employee?.id) });
      mount($('[data-mm]', body), d.employees.length ? h`<div class="card"><div class="card-body att-grid"><table><thead><tr><th class="name">Employee</th>${d.days.map(x => h`<th title="${fmt.dateLong(x)}">${+x.slice(8)}<div class="xs" style="font-weight:400">${new Date(x + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'narrow' })}</div></th>`)}<th>P</th><th>L</th><th>A</th><th>V</th><th>Hrs</th></tr></thead><tbody>
        ${d.employees.map(e => h`<tr><td class="name">${person(e.full_name, e.photo_url, { href: `/employees/${e.id}` })}</td>${e.cells.map(c => h`<td><span class="att-cell ${c.status}" title="${fmt.dateLong(c.date)} · ${STATUS.attendance[c.status]?.[0] || c.status}${c.check_in ? ` · ${c.check_in}–${c.check_out || '…'}` : ''}">${ATT_SHORT[c.status] ?? ''}</span></td>`)}
          <td class="tnum small">${(e.counts.present || 0) + (e.counts.half_day || 0)}</td><td class="tnum small">${e.counts.late || 0}</td><td class="tnum small">${e.counts.absent || 0}</td><td class="tnum small">${e.counts.on_leave || 0}</td><td class="tnum small">${e.hours}</td></tr>`)}
      </tbody></table></div></div>` : empty('No employees in scope', '', { small: true }));
    } catch (e) { mount($('[data-mm]', body), errorState(e)); }
  }

  async function mine() {
    mount(body, skeleton(3));
    try {
      const a = await get('/attendance/me');
      if (!a.linked) return mount(body, empty('Not linked to an employee', '', { iconName: 'user' }));
      const r = a.record;
      const counts = {};
      a.recent.forEach(x => { counts[x.status] = (counts[x.status] || 0) + 1; });
      mount(body, h`<div class="grid g-main"><div class="card"><div class="card-head"><h2>Today</h2></div><div class="card-body"><div class="clock"><div><div class="xs muted">${fmt.dateLong(a.date)}</div><div class="time">${a.now}</div></div>
          <div class="grow">${r ? h`${badge('attendance', r.status)} <span class="small muted">In ${r.check_in}${r.check_out ? ` · Out ${r.check_out} · ${fmt.mins(r.minutes)}` : ''}</span>` : h`<span class="small muted">Not checked in · work starts ${a.policy.work_start}</span>`}</div>
          ${!r ? h`<button class="btn primary lg" data-in>${ic('login')} Check in</button>` : !r.check_out ? h`<button class="btn lg" data-out>${ic('logout')} Check out</button>` : ''}</div>
          <div class="xs muted mt-12">Late after ${a.policy.work_start} + ${a.policy.late_grace_minutes} min · Half day if under ${a.policy.half_day_hours} h worked</div></div></div>
        <div class="card"><div class="card-head"><h2>Last 30 days</h2></div><div class="card-body"><dl class="props">${['present', 'late', 'half_day'].map(s => h`<dt>${STATUS.attendance[s][0]}</dt><dd>${counts[s] || 0}</dd>`)}</dl></div></div></div>
        <div class="card mt-16"><div class="table-wrap"><table class="table"><thead><tr><th>Date</th><th>Status</th><th>Check-in</th><th>Check-out</th><th>Worked</th><th class="hide-sm">Note</th></tr></thead><tbody>${a.recent.map(x => h`<tr><td>${fmt.dateLong(x.date)}</td><td>${badge('attendance', x.status)}</td><td class="tnum">${x.check_in || '—'}</td><td class="tnum">${x.check_out || '—'}</td><td class="tnum">${fmt.mins(x.minutes)}</td><td class="hide-sm small muted">${x.source === 'manual' ? `Corrected: ${x.note || ''}` : x.note || ''}</td></tr>`)}</tbody></table></div></div>`);
      $('[data-in]', body)?.addEventListener('click', async () => { try { const x = await post('/attendance/check-in', {}); toast(`Checked in at ${x.check_in}`); mine(); } catch (e) { toastError(e); } });
      $('[data-out]', body)?.addEventListener('click', async () => { try { const x = await post('/attendance/check-out', {}); toast(`Checked out at ${x.check_out}`); mine(); } catch (e) { toastError(e); } });
    } catch (e) { mount(body, errorState(e)); }
  }

  function show() {
    $$('[data-tab]', el).forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    if (tab === 'daily') daily(); else if (tab === 'monthly') monthly(); else mine();
  }
  $$('[data-tab]', el).forEach(b => b.onclick = () => { tab = b.dataset.tab; show(); });
  $('[data-export]', el)?.addEventListener('click', () => {
    const m = $('[data-month]', body)?.value || todayIso().slice(0, 7);
    const [y, mo] = m.split('-').map(Number);
    download('/analytics/reports/attendance', { format: 'xlsx', from: `${m}-01`, to: `${m}-${new Date(y, mo, 0).getDate()}` }).catch(toastError);
  });
  show();
}

export async function leave({ el, me, can, setCrumbs }) {
  setCrumbs([{ label: 'Attendance', href: '/attendance' }, { label: 'Leave' }]);
  const review = can('leave.review');
  let tab = review ? 'team' : 'mine';
  mount(el, h`<div class="page-head"><div><h1>Leave management</h1><p class="desc">Request time off and track approvals. Approved leave is excluded from attendance calculations.</p></div>
    <div class="page-actions">${me.employee ? h`<button class="btn primary" data-new>${ic('plus')} Request leave</button>` : ''}</div></div>
    <div data-bal></div>
    <div class="tabs">${review ? h`<button data-tab="team">Team requests</button>` : ''}${me.employee ? h`<button data-tab="mine">My requests</button>` : ''}<button data-tab="upcoming">Upcoming leave</button></div><div data-body></div>`);
  let table;
  function show() {
    $$('[data-tab]', el).forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    table = dataTable($('[data-body]', el), {
      endpoint: '/leave', query: tab === 'mine' ? { mine: 1 } : tab === 'upcoming' ? { upcoming: 1 } : {}, noun: 'request', search: false,
      filters: tab === 'upcoming' ? [] : [{ name: 'status', label: 'Status', options: options(STATUS.leave) }],
      columns: [
        ...(tab !== 'mine' ? [{ label: 'Employee', render: (l) => person(l.employee_name, l.photo_url, { href: `/employees/${l.employee_id}`, sub: l.department_name }) }] : []),
        { label: 'Type', render: (l) => h`${fmt.label(l.type)}${l.half_day ? h` <span class="tag">Half day</span>` : ''}` },
        { label: 'Dates', render: (l) => h`<span class="nowrap">${fmt.date(l.start_date)}${l.end_date !== l.start_date ? ` – ${fmt.date(l.end_date)}` : ''}</span>` },
        { label: 'Days', cls: 'tnum', render: (l) => l.days },
        { label: 'Reason', hideSm: true, render: (l) => h`<span class="small truncate" style="display:block;max-width:240px">${l.reason || '—'}</span>${l.review_note ? h`<span class="xs muted">${l.reviewer_name}: ${l.review_note}</span>` : ''}` },
        { label: 'Status', render: (l) => badge('leave', l.status) },
        { label: '', cls: 'right nowrap', render: (l) => l._canReview ? h`<button class="btn sm" data-reject="${l.id}">Reject</button> <button class="btn sm good solid" data-approve="${l.id}">Approve</button>` : l._canCancel ? h`<button class="btn sm ghost" data-cancel="${l.id}">Cancel</button>` : '' }
      ],
      emptyTitle: 'No leave requests', onLoad: (d) => {
        if (d.balance) mount($('[data-bal]', el), h`<div class="kpis">${kpi({ label: 'Annual allowance', value: d.balance.allowance, suffix: 'days', iconName: 'calendar' })}${kpi({ label: 'Used this year', value: d.balance.used, suffix: 'days', iconName: 'circleCheck' })}${kpi({ label: 'Pending', value: d.balance.pending, suffix: 'days', iconName: 'hourglass' })}${kpi({ label: 'Remaining', value: d.balance.remaining, suffix: 'days', iconName: 'leave' })}</div>`);
      }
    });
  }
  $$('[data-tab]', el).forEach(b => b.onclick = () => { tab = b.dataset.tab; show(); });
  on(el, 'click', '[data-approve], [data-reject]', async (e, b) => {
    const approve = b.matches('[data-approve]');
    const id = b.dataset.approve || b.dataset.reject;
    const r = await promptDialog({ title: approve ? 'Approve leave?' : 'Reject leave?', fields: [{ name: 'note', label: 'Note to employee (optional)', type: 'textarea', rows: 2 }], confirm: approve ? 'Approve' : 'Reject', danger: !approve,
      onSubmit: (v) => post(`/leave/${id}/review`, { decision: approve ? 'approved' : 'rejected', note: v.note }) });
    if (r) { toast(approve ? 'Leave approved' : 'Leave rejected'); table.reload(); }
  });
  on(el, 'click', '[data-cancel]', async (e, b) => {
    if (!(await confirmDialog({ title: 'Cancel this request?', confirm: 'Cancel request' }))) return;
    try { await post(`/leave/${b.dataset.cancel}/cancel`); toast('Request cancelled'); table.reload(); } catch (err) { toastError(err); }
  });
  $('[data-new]', el)?.addEventListener('click', async () => { if (await openLeaveForm()) { toast('Leave request sent'); table.reload(); } });
  show();
}
