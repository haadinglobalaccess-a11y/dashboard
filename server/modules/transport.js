import { all, get, insert, update, nextCode, today, nowTime } from '../db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { validate, pageParams, sortClause } from '../lib/validate.js';
import { audit, diff, history } from '../lib/audit.js';
import { empScope, managesEmployee, managersOfEmployee, userIdForEmployee } from '../lib/rbac.js';
import { notify } from '../lib/notify.js';

export const TRIP_STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled'];

const tripSchema = {
  date: { type: 'date', required: true },
  driver_id: { type: 'id', label: 'Driver' },
  vehicle_id: { type: 'id', label: 'Vehicle' },
  pickup: { type: 'string', required: true, max: 200, label: 'Pickup location' },
  destination: { type: 'string', required: true, max: 200 },
  purpose: { type: 'string', max: 300, label: 'Trip purpose' },
  departure_time: { type: 'time', label: 'Departure time' },
  arrival_time: { type: 'time', label: 'Arrival time' },
  distance_km: { type: 'number', min: 0, max: 5000, label: 'Distance (km)' },
  fuel_expense: { type: 'number', min: 0, max: 1e7, label: 'Fuel expense' },
  status: { type: 'enum', values: TRIP_STATUSES },
  notes: { type: 'text', max: 2000 }
};
const vehicleSchema = {
  name: { type: 'string', required: true, max: 100 },
  plate: { type: 'string', required: true, max: 30, label: 'Registration / plate' },
  type: { type: 'string', max: 50 },
  status: { type: 'enum', values: ['active', 'maintenance', 'retired'] },
  notes: { type: 'text', max: 2000 }
};

const SELECT = `SELECT t.*, e.full_name AS driver_name, e.photo_url AS driver_photo, v.name AS vehicle_name, v.plate AS vehicle_plate
  FROM trips t LEFT JOIN employees e ON e.id = t.driver_id LEFT JOIN vehicles v ON v.id = t.vehicle_id`;

function loadTrip(ctx, id) {
  const sc = empScope(ctx.actor, 't.driver_id');
  const t = get(`${SELECT} WHERE t.id = ? AND (${sc.sql} OR t.created_by = ?)`, id, ...sc.params, ctx.actor.id);
  if (!t) throw notFound('Trip not found.');
  t._canManage = ctx.actor.can('transport.manage') && (ctx.actor.isAdmin || !t.driver_id || managesEmployee(ctx.actor, t.driver_id) || t.created_by === ctx.actor.id);
  t._isDriver = t.driver_id === ctx.actor.employeeId;
  return t;
}

export default function (r) {
  r.get('/api/vehicles', () => all(`SELECT v.*, (SELECT COUNT(*) FROM trips t WHERE t.vehicle_id = v.id) AS trip_count,
      (SELECT COALESCE(SUM(distance_km),0) FROM trips t WHERE t.vehicle_id = v.id AND t.status = 'completed') AS total_km,
      (SELECT MAX(date) FROM trips t WHERE t.vehicle_id = v.id) AS last_trip FROM vehicles v ORDER BY v.status, v.name`));

  r.post('/api/vehicles', async (ctx) => {
    ctx.actor.require('vehicles.manage');
    const data = validate(vehicleSchema, await ctx.body());
    if (get('SELECT id FROM vehicles WHERE plate = ?', data.plate)) throw bad('A vehicle with this plate exists.');
    const id = insert('vehicles', { ...data, status: data.status || 'active' });
    audit(ctx, 'vehicle.created', 'vehicle', id, `Added vehicle ${data.name} (${data.plate})`);
    return get('SELECT * FROM vehicles WHERE id = ?', id);
  });

  r.patch('/api/vehicles/:id', async (ctx) => {
    ctx.actor.require('vehicles.manage');
    const id = +ctx.params.id;
    const before = get('SELECT * FROM vehicles WHERE id = ?', id);
    if (!before) throw notFound();
    const data = validate(vehicleSchema, await ctx.body(), { partial: true });
    if (data.plate && get('SELECT id FROM vehicles WHERE plate = ? AND id != ?', data.plate, id)) throw bad('A vehicle with this plate exists.', { plate: 'A vehicle with this plate exists.' });
    update('vehicles', id, data, { touch: false });
    audit(ctx, 'vehicle.updated', 'vehicle', id, `Updated vehicle ${before.name}`, diff(before, data));
    return get('SELECT * FROM vehicles WHERE id = ?', id);
  });

  r.get('/api/trips', (ctx) => {
    const q = ctx.query;
    const { size, offset, page } = pageParams(q);
    const sc = q.get('mine') === '1' ? { sql: 't.driver_id = ?', params: [ctx.actor.employeeId ?? -1] } : empScope(ctx.actor, 't.driver_id');
    const where = [`(${sc.sql}${ctx.actor.isLead && q.get('mine') !== '1' ? ' OR t.driver_id IS NULL' : ''})`], params = [...sc.params];
    if (q.get('q')) { where.push('(t.pickup LIKE ? OR t.destination LIKE ? OR t.purpose LIKE ? OR t.code LIKE ?)'); const s = `%${q.get('q')}%`; params.push(s, s, s, s); }
    if (q.get('status')) { where.push('t.status = ?'); params.push(q.get('status')); }
    for (const f of ['driver_id', 'vehicle_id']) if (q.get(f)) { where.push(`t.${f} = ?`); params.push(+q.get(f)); }
    if (q.get('from')) { where.push('t.date >= ?'); params.push(q.get('from')); }
    if (q.get('to')) { where.push('t.date <= ?'); params.push(q.get('to')); }
    const w = where.join(' AND ');
    const total = get(`SELECT COUNT(*) AS n FROM trips t WHERE ${w}`, ...params).n;
    const order = sortClause(q, { date: 't.date', driver: 'e.full_name', distance: 't.distance_km', fuel: 't.fuel_expense', status: 't.status' }, 't.date DESC, t.departure_time DESC');
    const rows = all(`${SELECT} WHERE ${w} ${order} LIMIT ? OFFSET ?`, ...params, size, offset);
    const totals = get(`SELECT COUNT(*) AS trips, COALESCE(SUM(distance_km),0) AS km, COALESCE(SUM(fuel_expense),0) AS fuel FROM trips t WHERE ${w}`, ...params);
    return { rows, total, page, pageSize: size, totals };
  });

  r.get('/api/trips/summary', (ctx) => {
    const month = /^\d{4}-\d{2}$/.test(ctx.query.get('month') || '') ? ctx.query.get('month') : today().slice(0, 7);
    const sc = empScope(ctx.actor, 't.driver_id');
    const drivers = all(`SELECT e.id, e.full_name, e.photo_url, COUNT(t.id) AS trips, SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) AS completed,
        COALESCE(SUM(t.distance_km),0) AS km, COALESCE(SUM(t.fuel_expense),0) AS fuel
        FROM trips t JOIN employees e ON e.id = t.driver_id WHERE substr(t.date,1,7) = ? AND ${sc.sql} GROUP BY e.id ORDER BY trips DESC`, month, ...sc.params);
    const vehicles = all(`SELECT v.id, v.name, v.plate, COUNT(t.id) AS trips, COALESCE(SUM(t.distance_km),0) AS km, COALESCE(SUM(t.fuel_expense),0) AS fuel
        FROM trips t JOIN vehicles v ON v.id = t.vehicle_id WHERE substr(t.date,1,7) = ? AND ${sc.sql} GROUP BY v.id ORDER BY km DESC`, month, ...sc.params);
    return { month, drivers, vehicles };
  });

  r.get('/api/trips/:id', (ctx) => {
    const t = loadTrip(ctx, +ctx.params.id);
    return { trip: t, history: history('trip', t.id) };
  });

  r.post('/api/trips', async (ctx) => {
    const data = validate(tripSchema, await ctx.body());
    const manager = ctx.actor.can('transport.manage');
    if (!manager) {
      // A driver records their own trip.
      if (!ctx.actor.employeeId) throw forbidden();
      data.driver_id = ctx.actor.employeeId;
    } else if (data.driver_id && !managesEmployee(ctx.actor, data.driver_id) && data.driver_id !== ctx.actor.employeeId) {
      throw forbidden('You can only assign trips to drivers in departments you manage.');
    }
    if (data.vehicle_id && !get("SELECT id FROM vehicles WHERE id = ? AND status != 'retired'", data.vehicle_id)) throw bad('Vehicle not available.');
    const status = data.status || (data.arrival_time ? 'completed' : 'scheduled');
    const id = insert('trips', { ...data, status, code: nextCode('TRP'), created_by: ctx.actor.id });
    audit(ctx, manager && data.driver_id !== ctx.actor.employeeId ? 'trip.assigned' : 'trip.recorded', 'trip', id, `${data.pickup} → ${data.destination}`);
    if (data.driver_id && data.driver_id !== ctx.actor.employeeId) {
      notify([userIdForEmployee(data.driver_id)], { type: 'task.assigned', title: `New trip on ${data.date}`, body: `${data.pickup} → ${data.destination}${data.departure_time ? ' at ' + data.departure_time : ''}`, link: `/transport/trips/${id}`, dedupe: `trip:${id}:assigned:${data.driver_id}`, excludeUserId: ctx.actor.id });
    } else if (!manager) {
      notify(managersOfEmployee(ctx.actor.employeeId), { type: 'work.submitted', title: `${ctx.actor.employee?.full_name} recorded a trip`, body: `${data.pickup} → ${data.destination}`, link: `/transport/trips/${id}`, dedupe: `trip:${id}:recorded`, excludeUserId: ctx.actor.id });
    }
    return loadTrip(ctx, id);
  });

  r.patch('/api/trips/:id', async (ctx) => {
    const t = loadTrip(ctx, +ctx.params.id);
    if (!t._canManage && !t._isDriver) throw forbidden();
    const data = validate(tripSchema, await ctx.body(), { partial: true });
    if (!t._canManage) {
      if (('driver_id' in data && data.driver_id !== t.driver_id) || ('date' in data && data.date !== t.date)) throw forbidden('Ask your manager to change the driver or date.');
      delete data.driver_id;
      if (t.status === 'completed' && t.created_by !== ctx.actor.id) throw forbidden('Completed trips are locked.');
    } else if (data.driver_id && data.driver_id !== t.driver_id && !managesEmployee(ctx.actor, data.driver_id)) throw forbidden();
    update('trips', t.id, data);
    audit(ctx, 'trip.updated', 'trip', t.id, data.status && data.status !== t.status ? `Status → ${data.status.replace('_', ' ')}` : 'Updated trip', diff(t, data));
    if (data.driver_id && data.driver_id !== t.driver_id) notify([userIdForEmployee(data.driver_id)], { type: 'task.assigned', title: `New trip on ${data.date || t.date}`, link: `/transport/trips/${t.id}`, dedupe: `trip:${t.id}:assigned:${data.driver_id}` });
    return loadTrip(ctx, t.id);
  });

  // One-tap actions for drivers on mobile
  r.post('/api/trips/:id/start', (ctx) => {
    const t = loadTrip(ctx, +ctx.params.id);
    if (!t._isDriver && !t._canManage) throw forbidden();
    if (t.status !== 'scheduled') throw bad('Only scheduled trips can be started.');
    update('trips', t.id, { status: 'in_progress', departure_time: t.departure_time && t.date === today() && t.departure_time <= nowTime() ? t.departure_time : nowTime() });
    audit(ctx, 'trip.started', 'trip', t.id, 'Trip started');
    return loadTrip(ctx, t.id);
  });

  r.post('/api/trips/:id/complete', async (ctx) => {
    const t = loadTrip(ctx, +ctx.params.id);
    if (!t._isDriver && !t._canManage) throw forbidden();
    if (!['scheduled', 'in_progress'].includes(t.status)) throw bad('This trip is already closed.');
    const data = validate({ distance_km: tripSchema.distance_km, fuel_expense: tripSchema.fuel_expense, arrival_time: tripSchema.arrival_time, notes: tripSchema.notes }, await ctx.body());
    update('trips', t.id, { status: 'completed', arrival_time: data.arrival_time || nowTime(), departure_time: t.departure_time || nowTime(), distance_km: data.distance_km ?? t.distance_km, fuel_expense: data.fuel_expense ?? t.fuel_expense, notes: data.notes ?? t.notes });
    audit(ctx, 'trip.completed', 'trip', t.id, 'Trip completed', data);
    return loadTrip(ctx, t.id);
  });
}
