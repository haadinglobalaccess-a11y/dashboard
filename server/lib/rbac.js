// Role-based access control. Every API handler gets an `actor` built here, and every
// query that lists or loads records is narrowed with the scope helpers below.
import { all, get, getSettings } from '../db.js';
import { forbidden } from './http.js';

export const ROLES = ['super_admin', 'manager', 'dept_manager', 'employee'];
export const ROLE_LABEL = { super_admin: 'Super Admin', manager: 'Manager', dept_manager: 'Department Manager', employee: 'Employee' };

const LEAD = ['super_admin', 'manager', 'dept_manager'];
const PERMISSIONS = {
  'users.manage': ['super_admin'],
  'settings.manage': ['super_admin'],
  'audit.view': ['super_admin'],
  'departments.manage': ['super_admin'],
  'employees.manage': LEAD,
  'clients.manage': ['super_admin', 'manager'],
  'clients.view': LEAD,
  'projects.manage': LEAD,
  'tasks.manage': LEAD,
  'reports.review': LEAD,
  'creatives.manage': LEAD,
  'creatives.review': LEAD,
  'transport.manage': LEAD,
  'attendance.manage': LEAD,
  'leave.review': LEAD,
  'analytics.team': LEAD,
  'vehicles.manage': LEAD
};

export function buildActor(user) {
  const emp = user.employee_id ? get('SELECT id, full_name, department_id, photo_url, designation FROM employees WHERE id = ?', user.employee_id) : null;
  let deptIds = [];
  if (user.role === 'super_admin') deptIds = all('SELECT id FROM departments').map(r => r.id);
  else if (user.role === 'manager') deptIds = all('SELECT department_id FROM user_departments WHERE user_id = ?', user.id).map(r => r.department_id);
  else if (user.role === 'dept_manager') {
    deptIds = all('SELECT department_id FROM user_departments WHERE user_id = ?', user.id).map(r => r.department_id);
    for (const d of emp ? employeeDeptIds(emp.id) : []) if (!deptIds.includes(d)) deptIds.push(d);
  }
  const actor = {
    id: user.id,
    email: user.email,
    role: user.role,
    employeeId: emp?.id ?? null,
    employee: emp,
    deptIds,
    isAdmin: user.role === 'super_admin',
    isLead: LEAD.includes(user.role),
    can(perm) { return (PERMISSIONS[perm] || []).includes(user.role); },
    require(perm) { if (!this.can(perm)) throw forbidden(); },
    canSeeSalary() {
      if (user.role === 'super_admin') return true;
      return user.role === 'manager' && getSettings().salary_visible_to_managers === 'true';
    }
  };
  return actor;
}

const marks = (n) => Array(n).fill('?').join(',') || 'NULL';

/** Every department an employee belongs to: their main one first, then any additional ones. */
export function employeeDeptIds(employeeId) {
  const e = get('SELECT department_id FROM employees WHERE id = ?', employeeId);
  const ids = e?.department_id ? [e.department_id] : [];
  for (const r of all('SELECT department_id FROM employee_departments WHERE employee_id = ? ORDER BY department_id', employeeId)) {
    if (!ids.includes(r.department_id)) ids.push(r.department_id);
  }
  return ids;
}

/** SQL condition: the employee-id column is someone in (main or additional) one of these departments. */
export function empInDepts(col, deptIds) {
  const m = marks(deptIds.length);
  return {
    sql: `(${col} IN (SELECT id FROM employees WHERE department_id IN (${m})) OR ${col} IN (SELECT employee_id FROM employee_departments WHERE department_id IN (${m})))`,
    params: [...deptIds, ...deptIds]
  };
}

/**
 * SQL condition limiting an employee-id column to people the actor may see in a
 * management capacity: everyone (admin), their departments (managers), or only themself.
 */
export function empScope(actor, col) {
  if (actor.isAdmin) return { sql: '1=1', params: [] };
  if (actor.isLead) {
    const inD = empInDepts(col, actor.deptIds);
    return { sql: `(${inD.sql} OR ${col} = ?)`, params: [...inD.params, actor.employeeId ?? -1] };
  }
  return { sql: `${col} = ?`, params: [actor.employeeId ?? -1] };
}

export function deptScope(actor, col) {
  if (actor.isAdmin) return { sql: '1=1', params: [] };
  if (actor.isLead) return { sql: `${col} IN (${marks(actor.deptIds.length)})`, params: [...actor.deptIds] };
  return { sql: '0=1', params: [] };
}

/** True when the actor manages this employee (or is admin). */
export function managesEmployee(actor, employeeId) {
  if (actor.isAdmin) return true;
  if (!actor.isLead || !employeeId) return false;
  return employeeDeptIds(employeeId).some(d => actor.deptIds.includes(d));
}

export function managesDepartment(actor, deptId) {
  if (actor.isAdmin) return true;
  return actor.isLead && deptId != null && actor.deptIds.includes(deptId);
}

/** Users who should be told about events concerning an employee: their managers + admins. */
export function managersOfEmployee(employeeId) {
  const e = get('SELECT department_id, manager_id FROM employees WHERE id = ?', employeeId);
  const ids = new Set(all("SELECT id FROM users WHERE role = 'super_admin' AND status = 'active'").map(r => r.id));
  for (const dept of e ? employeeDeptIds(employeeId) : []) {
    for (const r of all(`SELECT u.id FROM users u LEFT JOIN employees em ON em.id = u.employee_id
        WHERE u.status = 'active' AND (
          (u.role = 'manager' AND u.id IN (SELECT user_id FROM user_departments WHERE department_id = ?)) OR
          (u.role = 'dept_manager' AND (em.department_id = ? OR em.id IN (SELECT employee_id FROM employee_departments WHERE department_id = ?)
            OR u.id IN (SELECT user_id FROM user_departments WHERE department_id = ?))))`,
      dept, dept, dept, dept)) ids.add(r.id);
  }
  if (e?.manager_id) {
    const m = get("SELECT id FROM users WHERE employee_id = ? AND status = 'active'", e.manager_id);
    if (m) ids.add(m.id);
  }
  return [...ids];
}

export const userIdForEmployee = (employeeId) => get("SELECT id FROM users WHERE employee_id = ? AND status = 'active'", employeeId)?.id ?? null;
