import { config } from './config.js';
import { openDb, get } from './db.js';
import { createServer } from './app.js';
import { startJobs } from './jobs.js';
import { log } from './lib/log.js';

openDb();
const server = createServer();
server.listen(config.port, config.host, () => {
  log.info(`HaadinGlobal Operations running at ${config.appUrl}`, { env: config.env, db: config.dbFile });
  if (!get('SELECT id FROM users LIMIT 1')) {
    log.warn('No users yet. Create the first Super Admin with:  npm run create-admin   (or load demo data with: npm run seed)');
  }
});
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    log.error(`Port ${config.port} is already in use. Stop the other program (or another copy of this app) using it, or set PORT=… in .env to use a different port.`);
  } else if (err.code === 'EACCES') {
    log.error(`No permission to use port ${config.port}. Pick a port above 1024 with PORT=… in .env.`);
  } else {
    log.error('Server failed to start', { err: err.stack || String(err) });
  }
  process.exit(1);
});
startJobs();

// A stray async error must not take the whole office offline: log it and keep serving.
process.on('unhandledRejection', (err) => log.error('Unhandled promise rejection', { err: err?.stack || String(err) }));

const shutdown = () => { log.info('Shutting down'); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
