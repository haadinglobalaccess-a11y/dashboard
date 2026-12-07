import { get, post, patch, download } from '../api.js';
import {
  h, ic, mount, $, $$, on, dataTable, formDrawer, promptDialog, lookup, opt, fmt, badge, person, toast, toastError, options, STATUS,
  errorState, skeleton, empty, todayIso, kpi, invalidateLookup
} from '../ui.js';
import { historyList } from './shared.js';
import { hbars } from '../charts.js';

export async function openTripForm(existing) {
  const [lk, me] = await Promise.all([lookup(), get('/auth/me')]);
  const manager = me.permissions.includes('transport.manage');
  const drivers = lk.assignable.filter(e => /driver/.test(e.department_slug || '')).concat(lk.assignable.filter(e => !/driver/.test(e.department_slug || '')));
  return formDrawer({
    title: existing ? 'Edit trip' : manager ? 'New trip' : 'Record a trip',
    subtitle: manager ? 'Assign a trip to a driver, or record one that already happened' : 'Fill what you know — you can finish the trip later',
    values: existing || { date: todayIso(), status: manager ? 'scheduled' : 'completed' },
    fields: [
      { name: 'pickup', label: 'Pickup location', required: true, placeholder: 'e.g. Office' },
      { name: 'destination', label: 'Destination', required: true, placeholder: 'e.g. Client office, Sahiwal' },
      { name: 'date', label: 'Date', type: 'date', required: true },
      ...(manager ? [{ name: 'driver_id', label: 'Driver', type: 'select', options: drivers.map(e => ({ value: e.id, label: e.name })), placeholder: 'Unassigned' }] : []),
      { name: 'vehicle_id', label: 'Vehicle', type: 'select', options: opt(lk.vehicles), placeholder: 'Select vehicle' },
      { name: 'purpose', label: 'Purpose', placeholder: 'e.g. Crew pickup for shoot' },
      { name: 'departure_time', label: 'Departure time', type: 'time' },
      { name: 'arrival_time', label: 'Arrival time', type: 'time' },
      { name: 'distance_km', label: 'Distance (km)', type: 'number', min: 0, step: '0.1' },
      { name: 'fuel_expense', label: `Fuel expense (${me.company.currency})`, type: 'number', min: 0 },
      { name: 'status', label: 'Status', type: 'select', options: options(STATUS.trip), required: true },
      { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 }
    ],
    submitLabel: existing ? 'Save' : manager ? 'Save trip' : 'Record trip',
    onSubmit: (v) => { invalidateLookup(); return existing ? patch(`/trips/${existing.id}`, v) : post('/trips', v); }
  });
}

export function completeTripDialog(id) {
  return promptDialog({
    title: 'Finish trip', text: 'Arrival time is set to now if you leave it empty.',
    fields: [{ name: 'distance_km', label: 'Distance (km)', type: 'number', min: 0, step: '0.1' }, { name: 'fuel_expense', label: 'Fuel expense', type: 'number', min: 0 }, { name: 'arrival_time', label: 'Arrival time', type: 'time' }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 }],
    confirm: 'Finish trip', onSubmit: (v) => post(`/trips/${id}/complete`, v)
  }).then(r => { if (r) toast('Trip completed'); return r; });
}

export async function list({ el, me, can, setCrumbs, navigate, query }) {
  setCrumbs([{ label: 'Drivers & Transport' }]);
  const lk = await lookup();
  const manage = can('transport.manage');
  let tab = query.get('tab') || (manage ? 'trips' : 'mine');
  mount(el, h`
    <div class="page-head"><div><h1>Drivers & Transport</h1><p class="desc">${manage ? 'Assign trips, track driver activity, vehicles and fuel spend.' : 'Record your trips in a few taps. Start and finish them from here or from My Workspace.'}</p></div>
      <div class="page-actions">${manage ? h`<button class="btn" data-export>${ic('download')} Export</button>` : ''}<button class="btn primary ${manage ? '' : 'lg'}" data-new>${ic('plus')} ${manage ? 'New trip' : 'Record a trip'}</button></div></div>
    <div class="tabs">${me.employee ? h`<button data-tab="mine">My trips</button>` : ''}${manage ? h`<button data-tab="trips">All trips</button><button data-tab="monthly">Monthly driver report</button>` : ''}<button data-tab="vehicles">Vehicles</button></div>
    <div data-body></div>`);
  const body = $('[data-body]', el);
  let table;

  function tripsTable(mine) {
    const cols = [
      { label: 'Trip', cls: 'title-cell', render: (t) => h`<div class="truncate">${t.pickup} → ${t.destination}</div><div class="sub truncate">${t.code}${t.purpose ? ` · ${t.purpose}` : ''}</div>` },
      { label: 'Date', sort: 'date', render: (t) => h`<span class="nowrap">${fmt.date(t.date)}</span><div class="xs muted">${t.departure_time || ''}${t.arrival_time ? ` → ${t.arrival_time}` : ''}</div>` },
      ...(mine ? [] : [{ label: 'Driver', sort: 'driver', render: (t) => person(t.driver_name, t.driver_photo) }]),
      { label: 'Vehicle', hideSm: true, render: (t) => t.vehicle_name ? h`${t.vehicle_name}<div class="xs muted">${t.vehicle_plate}</div>` : h`<span class="muted">—</span>` },
      { label: 'Distance', sort: 'distance', cls: 'tnum', hideSm: true, render: (t) => t.distance_km !== null ? `${t.distance_km} km` : '—' },
      { label: 'Fuel', sort: 'fuel', cls: 'tnum', hideSm: true, render: (t) => fmt.money(t.fuel_expense, me.company.currency) },
      { label: 'Status', sort: 'status', render: (t) => badge('trip', t.status) },
      { label: '', cls: 'right', render: (t) => (t.driver_id === me.employee?.id || manage) ? (t.status === 'scheduled' ? h`<button class="btn sm" data-start="${t.id}">${ic('play')} Start</button>` : t.status === 'in_progress' ? h`<button class="btn sm primary" data-complete="${t.id}">${ic('flag')} Finish</button>` : '') : '' }
    ];
    table = dataTable(body, {
      endpoint: '/trips', query: mine ? { mine: 1 } : {}, noun: 'trip', searchPlaceholder: 'Search places, purpose…', defaultSort: 'date', defaultDir: 'desc',
      filters: [{ name: 'status', label: 'Status', options: options(STATUS.trip) }, ...(mine ? [] : [{ name: 'driver_id', label: 'Driver', options: opt(lk.assignable) }]), { name: 'vehicle_id', label: 'Vehicle', options: opt(lk.vehicles) }, { name: 'from', label: 'From', type: 'date' }, { name: 'to', label: 'To', type: 'date' }],
      columns: cols, rowHref: (t) => `/transport/trips/${t.id}`,
      emptyTitle: mine ? 'No trips yet' : 'No trips recorded', emptyText: 'Record a trip with the button above.',
      onLoad: (d) => { const s = $('[data-count]', body); if (s && d.totals) s.textContent = `${d.totals.trips} trips · ${Math.round(d.totals.km)} km · ${fmt.money(d.totals.fuel, me.company.currency)} fuel`; }
    });
  }

  async function monthly(month = todayIso().slice(0, 7)) {
    mount(body, h`<div class="toolbar"><label class="row gap-4 small muted">Month <input class="input" type="month" value="${month}" data-month></label><button class="btn sm" data-xmonth>${ic('download')} Excel</button></div><div data-m>${skeleton(3)}</div>`);
    $('[data-month]', body).onchange = (e) => monthly(e.target.value || todayIso().slice(0, 7));
    $('[data-xmonth]', body).onclick = () => { const [y, m] = month.split('-').map(Number); const last = new Date(y, m, 0).getDate(); download('/analytics/reports/driver_trips', { format: 'xlsx', from: `${month}-01`, to: `${month}-${last}` }).catch(toastError); };
    try {
      const s = await get('/trips/summary', { month });
      const tot = s.drivers.reduce((a, d) => ({ trips: a.trips + d.trips, km: a.km + d.km, fuel: a.fuel + d.fuel }), { trips: 0, km: 0, fuel: 0 });
      mount($('[data-m]', body), h`<div class="kpis">${kpi({ label: 'Trips', value: tot.trips, iconName: 'truck' })}${kpi({ label: 'Distance', value: Math.round(tot.km), suffix: 'km', iconName: 'mapPin' })}${kpi({ label: 'Fuel spend', value: fmt.money(tot.fuel, me.company.currency), iconName: 'fuel' })}${kpi({ label: 'Avg. fuel / km', value: tot.km ? fmt.money(tot.fuel / tot.km, '') : '—', iconName: 'car', suffix: tot.km ? me.company.currency : '' })}</div>
        <div class="grid g-2"><div class="card"><div class="card-head"><h2>By driver</h2></div><div class="card-body">${s.drivers.length ? h`<table class="table"><thead><tr><th>Driver</th><th>Trips</th><th>Completed</th><th>km</th><th>Fuel</th></tr></thead><tbody>${s.drivers.map(d => h`<tr><td>${person(d.full_name, d.photo_url, { href: `/employees/${d.id}` })}</td><td class="tnum">${d.trips}</td><td class="tnum">${d.completed}</td><td class="tnum">${Math.round(d.km)}</td><td class="tnum">${fmt.money(d.fuel, me.company.currency)}</td></tr>`)}</tbody></table>` : empty('No trips this month', '', { small: true })}</div></div>
        <div class="card"><div class="card-head"><h2>Distance by vehicle</h2></div><div class="card-body">${s.vehicles.length ? hbars(s.vehicles.map(v => ({ label: `${v.name} (${v.plate})`, value: Math.round(v.km), display: `${Math.round(v.km)} km · ${v.trips} trips` }))) : empty('No vehicle usage', '', { small: true })}</div></div></div>`);
    } catch (e) { mount($('[data-m]', body), errorState(e)); }
  }

  async function vehicles() {
    mount(body, skeleton(3));
    try {
      const vs = await get('/vehicles');
      mount(body, h`<div class="toolbar">${can('vehicles.manage') ? h`<button class="btn" data-newveh>${ic('plus')} Add vehicle</button>` : ''}</div>
        ${vs.length ? h`<div class="grid g-3">${vs.map(v => h`<div class="card"><div class="card-body stack gap-12"><div class="row between"><div class="row"><span class="kind-ico">${ic('car')}</span><div><div style="font-weight:600">${v.name}</div><div class="xs muted mono">${v.plate}</div></div></div>${badge('vehicle', v.status)}</div>
          <dl class="props" style="grid-template-columns:110px 1fr"><dt>Type</dt><dd>${v.type || '—'}</dd><dt>Trips</dt><dd>${v.trip_count}</dd><dt>Distance</dt><dd>${Math.round(v.total_km)} km</dd><dt>Last trip</dt><dd>${fmt.date(v.last_trip)}</dd></dl>
          ${v.notes ? h`<div class="xs muted">${v.notes}</div>` : ''}${can('vehicles.manage') ? h`<button class="btn sm" data-editveh="${v.id}">${ic('edit')} Edit</button>` : ''}</div></div>`)}</div>` : empty('No vehicles yet', 'Add company vehicles to track their usage.', { iconName: 'car' })}`);
      const form = (v) => formDrawer({ title: v ? 'Edit vehicle' : 'Add vehicle', values: v || { status: 'active' }, fields: [
        { name: 'name', label: 'Name', required: true, placeholder: 'e.g. Toyota Hiace' }, { name: 'plate', label: 'Registration / plate', required: true },
        { name: 'type', label: 'Type', placeholder: 'Van, Car, Bike…' }, { name: 'status', label: 'Status', type: 'select', options: options(STATUS.vehicle), required: true }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 }],
      onSubmit: (x) => { invalidateLookup(); return v ? patch(`/vehicles/${v.id}`, x) : post('/vehicles', x); } });
      $('[data-newveh]', body)?.addEventListener('click', async () => { if (await form()) { toast('Vehicle added'); vehicles(); } });
      $$('[data-editveh]', body).forEach(b => b.onclick = async () => { if (await form(vs.find(v => v.id === +b.dataset.editveh))) { toast('Vehicle updated'); vehicles(); } });
    } catch (e) { mount(body, errorState(e)); }
  }

  function show() {
    $$('[data-tab]', el).forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    if (tab === 'mine') tripsTable(true);
    else if (tab === 'trips') tripsTable(false);
    else if (tab === 'monthly') monthly();
    else vehicles();
  }
  $$('[data-tab]', el).forEach(b => b.onclick = () => { tab = b.dataset.tab; show(); });
  on(el, 'click', '[data-start]', async (e, b) => { try { await post(`/trips/${b.dataset.start}/start`); toast('Trip started'); table?.reload(); } catch (err) { toastError(err); } });
  on(el, 'click', '[data-complete]', async (e, b) => { if (await completeTripDialog(+b.dataset.complete)) table?.reload(); });
  $('[data-new]', el).onclick = async () => { const t = await openTripForm(); if (t) { toast('Trip saved'); navigate(`/transport/trips/${t.id}`); } };
  $('[data-export]', el)?.addEventListener('click', () => download('/analytics/reports/driver_trips', { format: 'xlsx', from: table?.state.filters.from, to: table?.state.filters.to }).catch(toastError));
  show();
}

export async function detail({ el, params, me, setCrumbs }) {
  const id = +params.id;
  setCrumbs([{ label: 'Drivers & Transport', href: '/transport' }, { label: 'Loading…' }]);
  mount(el, skeleton(4));
  let d;
  const load = async () => {
    try { d = await get(`/trips/${id}`); render(); }
    catch (e) { mount(el, errorState(e)); el.querySelector('[data-retry]')?.addEventListener('click', load); }
  };
  function render() {
    const t = d.trip;
    setCrumbs([{ label: 'Drivers & Transport', href: '/transport' }, { label: t.code }]);
    const canAct = t._isDriver || t._canManage;
    mount(el, h`
      <div class="detail-head"><div><div class="code">${t.code}</div><h1 class="mt-4">${t.pickup} → ${t.destination}</h1><div class="row wrap mt-8">${badge('trip', t.status)}<span class="small muted">${fmt.dateLong(t.date)}</span></div></div>
        <div class="page-actions">${canAct && t.status === 'scheduled' ? h`<button class="btn primary lg" data-start>${ic('play')} Start trip</button>` : ''}${canAct && t.status === 'in_progress' ? h`<button class="btn primary lg" data-complete>${ic('flag')} Finish trip</button>` : ''}${canAct && (t._canManage || t.status !== 'completed') ? h`<button class="btn" data-edit>${ic('edit')} Edit</button>` : ''}</div></div>
      <div class="grid g-side">
        <div class="stack gap-16">
          <div class="card"><div class="card-body"><div class="grid g-4" style="gap:12px">
            <div><div class="kpi-label">${ic('clock')} Departure</div><div class="kpi-value" style="font-size:20px">${t.departure_time || '—'}</div></div>
            <div><div class="kpi-label">${ic('flag')} Arrival</div><div class="kpi-value" style="font-size:20px">${t.arrival_time || '—'}</div></div>
            <div><div class="kpi-label">${ic('mapPin')} Distance</div><div class="kpi-value" style="font-size:20px">${t.distance_km ?? '—'}<small> km</small></div></div>
            <div><div class="kpi-label">${ic('fuel')} Fuel</div><div class="kpi-value" style="font-size:20px">${fmt.money(t.fuel_expense, me.company.currency)}</div></div>
          </div></div></div>
          <div class="card"><div class="card-head"><h2>Details</h2></div><div class="card-body"><dl class="props">
            <dt>Driver</dt><dd>${t.driver_id ? person(t.driver_name, t.driver_photo, { href: `/employees/${t.driver_id}` }) : h`<span class="muted">Unassigned</span>`}</dd>
            <dt>Vehicle</dt><dd>${t.vehicle_name ? `${t.vehicle_name} (${t.vehicle_plate})` : '—'}</dd><dt>Pickup</dt><dd>${t.pickup}</dd><dt>Destination</dt><dd>${t.destination}</dd>
            <dt>Purpose</dt><dd>${t.purpose || '—'}</dd><dt>Notes</dt><dd>${t.notes ? h`<span class="prose">${t.notes}</span>` : '—'}</dd>
          </dl></div></div>
        </div>
        <div class="card"><div class="card-head"><h2>Activity</h2></div><div class="card-body">${historyList(d.history)}</div></div>
      </div>`);
  }
  on(el, 'click', '[data-start]', async () => { try { await post(`/trips/${id}/start`); toast('Trip started'); load(); } catch (e) { toastError(e); } });
  on(el, 'click', '[data-complete]', async () => { if (await completeTripDialog(id)) load(); });
  on(el, 'click', '[data-edit]', async () => { if (await openTripForm(d.trip)) { toast('Trip updated'); load(); } });
  await load();
}
