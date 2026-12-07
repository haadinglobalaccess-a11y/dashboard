// Command-line tasks: migrate | seed | create-admin | backup
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { openDb, migrate } from './db.js';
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

switch (cmd) {
  case 'migrate': console.log('Migrations up to date:', migrate().join(', ') || '(nothing new)'); break;
  case 'seed': seed({ reset: process.argv.includes('--reset') }); break;
  case 'create-admin': await createAdmin(); break;
  case 'backup': console.log('Backup written:', createBackup()); break;
  default: console.log('Usage: node server/cli.js <migrate|seed [--reset]|create-admin|backup>');
}
