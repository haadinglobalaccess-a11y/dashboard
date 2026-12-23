// Command-line tasks: migrate | seed | create-admin | backup
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import fs from 'node:fs';
import { openDb, migrate, get, all, run, insert, tx, today, nextCode } from './db.js';
import { hashPassword, passwordProblem } from './lib/auth.js';
import { createSuperAdmin } from './lib/bootstrap.js';
import { createBackup } from './modules/settings.js';
import { seed } from './seed.js';

const cmd = process.argv[2];
openDb();

async function createAdmin() {
  let { ADMIN_EMAIL: email, ADMIN_PASSWORD: password, ADMIN_NAME: name } = process.env;
  if (!email || !password) {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    name = name || (await rl.question('Full name: ')).trim();
    email = email || (await rl.question('Email: ')).trim().toLowerCase();
    password = password || (await rl.question('Password (min 10 chars, letters + numbers): ')).trim();
    rl.close();
  }
  const err = createSuperAdmin({ name, email, password });
  if (err) { console.error(err); process.exit(1); }
  console.log(`Super Admin ${email} created. Start the app with: npm start`);
}

// Bulk-create team logins from a CSV: name,email,department,designation,role
// Everyone gets the same starting password and must change it at first sign-in.
function createTeam() {
  const file = process.argv[3];
  const pi = process.argv.indexOf('--password');
  const password = pi > 0 ? process.argv[pi + 1] : process.env.TEAM_PASSWORD;
  if (!file || !password) { console.error('Usage: node server/cli.js create-team <team.csv> --password <shared password>'); process.exit(1); }
  const problem = passwordProblem(password);
  if (problem) { console.error(problem); process.exit(1); }
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  if (/^name\s*,/i.test(lines[0] || '')) lines.shift();
  const hash = hashPassword(password);
  const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  let created = 0;
  const managers = [];
  for (const line of lines) {
    const [name, rawEmail, deptName, designation, rawRole] = line.split(',').map(s => (s || '').trim());
    const email = (rawEmail || '').toLowerCase();
    const role = rawRole || 'employee';
    if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.log(`SKIP  bad line: ${line}`); continue; }
    if (!['manager', 'dept_manager', 'employee'].includes(role)) { console.log(`SKIP  ${email}: role must be employee, dept_manager or manager (admins are not created here)`); continue; }
    if (get('SELECT id FROM users WHERE email = ?', email)) { console.log(`SKIP  ${email}: already has a login`); continue; }
    tx(() => {
      let dept = deptName ? get('SELECT id FROM departments WHERE name = ? COLLATE NOCASE', deptName) : null;
      if (deptName && !dept) dept = { id: insert('departments', { name: deptName, slug: slugify(deptName) }) };
      const empId = insert('employees', { code: nextCode('EMP'), full_name: name, email, department_id: dept?.id ?? null, designation: designation || null, joining_date: today(), status: 'active' });
      const uid = insert('users', { email, password_hash: hash, role, employee_id: empId, must_change_password: 1 });
      if (role === 'manager') managers.push(uid);
      if (role === 'dept_manager' && dept) run('INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (?, ?)', uid, dept.id);
    });
    created++;
    console.log(`OK    ${email}  (${role}${deptName ? ', ' + deptName : ''})`);
  }
  // Managers oversee every department, including ones created by this run.
  for (const uid of managers) for (const d of all('SELECT id FROM departments')) run('INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (?, ?)', uid, d.id);
  console.log(`\n${created} account(s) created. Starting password for all: ${password}  (each person must change it at first sign-in)`);
}

switch (cmd) {
  case 'create-team': createTeam(); break;
  case 'migrate': console.log('Migrations up to date:', migrate().join(', ') || '(nothing new)'); break;
  case 'seed': seed({ reset: process.argv.includes('--reset') }); break;
  case 'create-admin': await createAdmin(); break;
  case 'backup': console.log('Backup written:', createBackup()); break;
  default: console.log('Usage: node server/cli.js <migrate|seed [--reset]|create-admin|create-team <file.csv> --password <pw>|backup>');
}
