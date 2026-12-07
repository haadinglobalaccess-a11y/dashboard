// Command-line tasks: migrate | seed | create-admin | backup
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { openDb, migrate, get, insert, nextCode, tx } from './db.js';
import { hashPassword, passwordProblem } from './lib/auth.js';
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
  const problem = passwordProblem(password);
  if (problem) { console.error(problem); process.exit(1); }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { console.error('Invalid email.'); process.exit(1); }
  if (get('SELECT id FROM users WHERE email = ?', email)) { console.error('A user with this email already exists.'); process.exit(1); }
  tx(() => {
    let dept = get("SELECT id FROM departments WHERE slug = 'management'");
    if (!dept) {
      const defaults = [['Management / Administration', 'management'], ['Video Editors', 'video-editors'], ['Graphic Designers', 'graphic-designers'], ['Drivers', 'drivers'], ['Social Media Managers', 'social-media'], ['Marketing Team', 'marketing']];
      for (const [n, s] of defaults) if (!get('SELECT id FROM departments WHERE slug = ?', s)) insert('departments', { name: n, slug: s });
      dept = get("SELECT id FROM departments WHERE slug = 'management'");
    }
    const empId = insert('employees', { code: nextCode('EMP'), full_name: name || email.split('@')[0], email, department_id: dept.id, designation: 'Owner / Administrator', joining_date: new Date().toISOString().slice(0, 10) });
    insert('users', { email, password_hash: hashPassword(password), role: 'super_admin', employee_id: empId, must_change_password: 0 });
  });
  console.log(`Super Admin ${email} created. Start the app with: npm start`);
}

switch (cmd) {
  case 'migrate': console.log('Migrations up to date:', migrate().join(', ') || '(nothing new)'); break;
  case 'seed': seed({ reset: process.argv.includes('--reset') }); break;
  case 'create-admin': await createAdmin(); break;
  case 'backup': console.log('Backup written:', createBackup()); break;
  default: console.log('Usage: node server/cli.js <migrate|seed [--reset]|create-admin|backup>');
}
