// Request pipeline: security headers → rate limit → session → CSRF → route handler.
import http from 'node:http';
import path from 'node:path';
import { ROOT } from './config.js';
import { Router, HttpError, sendJson, sendError, serveStatic, securityHeaders, clientIp, readJson } from './lib/http.js';
import { loadSession, assertCsrf, apiLimiter } from './lib/auth.js';
import { buildActor } from './lib/rbac.js';
import { log } from './lib/log.js';

import authModule from './modules/auth.js';
import usersModule from './modules/users.js';
import employeesModule from './modules/employees.js';
import departmentsModule from './modules/departments.js';
import clientsModule from './modules/clients.js';
import projectsModule from './modules/projects.js';
import tasksModule from './modules/tasks.js';
import workReportsModule from './modules/workReports.js';
import creativesModule from './modules/creatives.js';
import transportModule from './modules/transport.js';
import attendanceModule from './modules/attendance.js';
import leaveModule from './modules/leave.js';
import notificationsModule from './modules/notifications.js';
import analyticsModule from './modules/analytics.js';
import settingsModule from './modules/settings.js';
import filesModule from './modules/files.js';
import searchModule from './modules/search.js';
import personalModule from './modules/personal.js';
import { setupStatus } from './lib/bootstrap.js';

export function buildRouter() {
  const r = new Router();
  for (const m of [authModule, usersModule, employeesModule, departmentsModule, clientsModule, projectsModule, tasksModule,
    workReportsModule, creativesModule, transportModule, attendanceModule, leaveModule, notificationsModule,
    analyticsModule, settingsModule, filesModule, searchModule, personalModule]) m(r);
  r.get('/api/health', () => ({ ok: true, time: new Date().toISOString(), setup: setupStatus() }), { public: true });
  return r;
}

export function createServer() {
  const router = buildRouter();
  const statics = serveStatic(path.join(ROOT, 'public'));

  return http.createServer(async (req, res) => {
    const started = Date.now();
    const url = new URL(req.url, 'http://local');
    const pathname = url.pathname;
    securityHeaders(res);
    const ip = clientIp(req);

    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
      return statics(req, res, pathname);
    }

    try {
      if (!apiLimiter.hit(ip)) throw new HttpError(429, 'Too many requests. Please slow down.');
      const match = router.match(req.method, pathname);
      if (!match) throw new HttpError(404, 'Endpoint not found.');
      if (match.methodNotAllowed) throw new HttpError(405, 'Method not allowed.');
      const [handler, opts = {}] = match.handlers;

      const ctx = { req, res, ip, params: match.params, query: url.searchParams, body: () => readJson(req) };
      if (!opts.public) {
        const session = loadSession(req);
        if (!session) throw new HttpError(401, 'Please sign in.');
        if (req.method !== 'GET' && req.method !== 'HEAD') assertCsrf(req, session);
        ctx.session = session;
        ctx.actor = buildActor(session);
        if (session.must_change_password && !opts.allowPasswordChange) {
          throw new HttpError(428, 'You must change your password before continuing.');
        }
      }

      const out = await handler(ctx);
      if (res.writableEnded) return;
      if (out && out.__file) {
        res.writeHead(200, {
          'Content-Type': out.type,
          'Content-Disposition': `${out.inline ? 'inline' : 'attachment'}; filename="${String(out.name).replace(/[^\w.\- ]/g, '_')}"`,
          'Cache-Control': out.cache || 'private, no-store'
        });
        return res.end(out.buffer);
      }
      if (out === undefined) { res.writeHead(204); return res.end(); }
      sendJson(res, out?.__status || 200, out?.__status ? out.data : out);
    } catch (err) {
      sendError(res, err, req);
    } finally {
      if (pathname.startsWith('/api/')) log.debug('req', { m: req.method, p: pathname, s: res.statusCode, ms: Date.now() - started });
    }
  });
}
