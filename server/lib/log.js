// Structured single-line JSON logger.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };
const threshold = () => LEVELS[process.env.LOG_LEVEL || 'info'] ?? 20;

function write(level, msg, meta) {
  if (LEVELS[level] < threshold()) return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...(meta || {}) });
  (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(line + '\n');
}

export const log = {
  debug: (m, x) => write('debug', m, x),
  info: (m, x) => write('info', m, x),
  warn: (m, x) => write('warn', m, x),
  error: (m, x) => write('error', m, x)
};
