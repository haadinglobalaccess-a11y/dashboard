# Opsdesk — Company Management & Operations Platform

One place for a small creative/service team (1–10 people) to run daily operations: employees, tasks, clients and projects, video production and design approvals, daily work reports, attendance and leave, driver trips, notifications, dashboards and exportable reports.

- **Real application** — Node.js server, SQLite database, server-side sessions, role-based permissions enforced on every API call, audit log, background jobs.
- **Zero runtime dependencies** — nothing to `npm install`. It runs on Node.js 22+ alone, which also means there is no third-party package supply chain to keep patched.
- **Responsive** — desktop, tablet and phone, with light and dark themes.

---

## 1. Quick start (Windows, macOS or Linux)

You need **Node.js 22.5 or newer** (download the LTS installer from nodejs.org — on Windows tick “Add to PATH”).

```bash
# 1. Unzip opsdesk.zip, then open a terminal in the folder
cd opsdesk

# 2. (Optional) explore with demo data
npm run seed

# 3. Start
npm start
```

Open **http://localhost:3000**.

On Windows you can do the same in *Command Prompt* or *PowerShell*: open the unzipped folder in File Explorer, type `cmd` in the address bar, press Enter, then run the commands above.

### Demo accounts (only after `npm run seed`)

Password for all: `Demo@12345`

| Role | Email |
|---|---|
| Super Admin | admin@northwind.test |
| Manager | manager@northwind.test |
| Department Manager (Video Editors) | sara@northwind.test |
| Video editors | omar@northwind.test, hina@northwind.test |
| Graphic designer | zain@northwind.test |
| Driver | ali@northwind.test |
| Social media / Marketing | mehwish@northwind.test, usman@northwind.test |

The sign-in page shows one-click demo buttons only while these demo accounts exist.

### Start for real (your own company)

```bash
npm run seed -- --reset      # ONLY if you loaded demo data and want to wipe it. Skip otherwise.
npm run create-admin         # asks for your name, email and password
npm start
```

`create-admin` also creates the six default departments (Management, Video Editors, Graphic Designers, Drivers, Social Media Managers, Marketing Team). Then, signed in as Super Admin:

1. **Settings** → company name, currency, time zone, work start time, weekend days, leave allowance, Drive folder link.
2. **Employees** → *Add employee* for each person.
3. **User Management** → *Create login* for each person who needs access, pick their role, and for Managers tick the departments they manage. A temporary password is shown once; they must change it at first sign-in.

---

## 2. Configuration

Copy `.env.example` to `.env` and edit. All values are optional; the most important for a live server:

| Variable | Why |
|---|---|
| `APP_URL` | Public address. If `https://…`, cookies are marked Secure automatically. |
| `PORT` | Defaults to 3000. |
| `TRUST_PROXY=true` | When behind Caddy/Nginx/Render/Railway, so rate limits and the audit log see real IPs. |
| `DATABASE_FILE`, `UPLOAD_DIR`, `BACKUP_DIR` | Where data lives (default: the `data/` folder). Put these on persistent storage. |
| `EMAIL_PROVIDER` | `none` (default), `console`, or `webhook`. See below. |

**Email.** In-app notifications always work. Email is off by default. `EMAIL_PROVIDER=console` prints emails (including password-reset links) to the server log — useful while setting up. `EMAIL_PROVIDER=webhook` sends `{to, from, subject, text}` as JSON to `EMAIL_WEBHOOK_URL`; point it at a free Make / Zapier / n8n flow or a Google Apps Script that sends via Gmail. Without email, a Super Admin resets passwords from **User Management → Reset password**.

---

## 3. Commands

| Command | What it does |
|---|---|
| `npm start` | Run the app |
| `npm run dev` | Run with auto-restart on code changes |
| `npm run migrate` | Apply database migrations (also runs automatically at start) |
| `npm run seed` | Load demo data into an empty database (`-- --reset` wipes first) |
| `npm run create-admin` | Create a Super Admin (prompts, or uses `ADMIN_NAME/ADMIN_EMAIL/ADMIN_PASSWORD`) |
| `npm run backup` | Write a consistent database snapshot to `data/backups/` |
| `npm test` | Unit + integration tests (starts a real server against a throwaway database) |
| `npm run check` | Syntax-check every file + project lint rules |

---

## 4. Roles & permissions

Permissions are enforced on the **server**. The UI hides what you can’t use, but hiding is never the protection.

| | Super Admin | Manager | Dept. Manager | Employee |
|---|---|---|---|---|
| Scope | Everything | Departments assigned to them | Their own department (+ any assigned) | Their own work |
| Executive dashboard, team analytics | ✓ | ✓ (scoped) | ✓ (scoped) | — (My Workspace) |
| Employees: add/edit/deactivate | ✓ | in scope | in scope | view directory (public card only) |
| Salary | ✓ | only if enabled in Settings | — | — |
| Clients: create/edit | ✓ | ✓ | view | clients they work on |
| Projects, tasks, videos, designs: create/assign | ✓ | in scope | in scope | — |
| Approve tasks, reports, videos, designs, leave | ✓ | in scope | in scope | — |
| Approve own work / own leave | never | never | never | never |
| Submit reports, update own tasks, submit previews, record trips, check in | ✓ | ✓ | ✓ | ✓ |
| Correct attendance (audited, reason required) | ✓ | in scope | in scope | — |
| Users, settings, audit log, backups | ✓ | — | — | — |

Records outside your scope return *404 Not found* (so they can’t even be confirmed to exist).

---

## 5. How the main workflows run

**Tasks** — Manager creates and assigns (one or many people) → assignee *Starts working* → *Submits for review* (managers notified) → manager *Approves & completes* or *Requests changes*. Overdue is detected automatically; the background job alerts assignees and managers once per task. List, Board (drag between columns), Calendar, My Tasks and Department Tasks views.

**Daily reports** — Employee submits date, project/task, description, start/end (hours computed), proof link, challenges → manager *Approves* or *Requests corrections* with feedback → employee corrects and resubmits. *Team overview* shows who hasn’t reported today.

**Video & design approvals** — Two separate fields: **production status** (Not started → Editing → Internal review → Submitted for approval → Revision required → Approved → Delivered) and **approval status** (Not submitted / Pending / Approved / Changes requested). Every submission is a numbered revision with its preview link, note, decision, reviewer and feedback. Nobody can approve their own work. Drive, YouTube, Vimeo, MP4 and image previews display inline.

**Transport** — Managers assign trips; drivers record their own, and *Start* / *Finish* with one tap (distance, fuel). Vehicles, trip history and a monthly driver report with Excel export.

**Attendance** — Self check-in/out (duplicates blocked), automatic *Late* (after start + grace) and *Half day* (under threshold), weekends and approved leave applied automatically, manager corrections with a required reason recorded in the audit log. **No GPS, IP-location or biometric data is collected.**

### Performance metrics — defined, not implied

| Metric | Definition |
|---|---|
| Tasks completed | Assigned tasks marked Completed in the period |
| On-time delivery | % of those completed on or before their deadline |
| Open overdue | Assigned, not completed, past deadline — right now |
| First-pass approval | % of approved videos/designs approved on their first submission |
| Report acceptance | % of reviewed daily reports approved (not sent back) |
| Attendance | Present + Late + Half-day ÷ scheduled working days (weekends and approved leave excluded) |
| Punctuality | % of attended days not marked Late |

**Hours logged are shown for workload context only and are never used as a quality score.**

---

## 6. Security

- Passwords hashed with **scrypt** (salted); policy: ≥10 chars with letters and numbers. Never stored or logged in plain text.
- **Server-side sessions** (random 256-bit token; only its SHA-256 is stored), HttpOnly + SameSite cookie, Secure on HTTPS, configurable expiry, list/revoke devices.
- **CSRF** token required on every state-changing request.
- **Rate limiting** per IP (sign-in and API) and **account lockout** after 8 failed sign-ins.
- **Authorisation on every endpoint** with row-level scoping (department / assignee), plus field-level filtering (salary, manager notes).
- **Input validation** on every write (types, lengths, enums, dates, https-only links); all SQL is parameterised.
- **Files**: type allow-list, size limit, magic-byte sniffing, random storage names, access re-checked on every download.
- **Headers**: strict Content-Security-Policy (no inline scripts), `X-Frame-Options: DENY`, `nosniff`, HSTS on HTTPS.
- **Audit log** of sign-ins, failed sign-ins, every create/update/approval/correction, settings changes and backups.
- Spreadsheet-formula injection is neutralised in CSV exports.

---

## 7. Backups

- A consistent snapshot is taken automatically **once a day** while the app runs (last 14 kept in `data/backups/`). Super Admins can also *Back up now* and download backups in **Settings**.
- **Copy backups off the machine.** A backup on the same disk doesn’t survive the disk. Easiest: put `BACKUP_DIR` inside a folder synced by Google Drive for desktop / OneDrive, or download one weekly from Settings.
- Uploaded files live in `data/uploads/` — include that folder in your copies.
- **Restore**: stop the app, replace `data/opsdesk.db` with a backup file (rename it to `opsdesk.db`; delete any `opsdesk.db-wal`/`-shm` files), start again.

---

## 8. Deployment

The whole system is one Node process plus one database file, so hosting is cheap. It needs a machine with a **persistent disk**.

> **Not suitable for Vercel/Netlify-style serverless hosting** — those platforms don’t keep files between requests, so the database would be lost.

**Option A — an always-on office PC or mini-PC (free).** Run `npm start`; colleagues use `http://<pc-ip>:3000` on the office network. For access from outside, use a tunnel such as Cloudflare Tunnel (free) which also gives you HTTPS.

**Option B — a small VPS (≈ US$4–6/month; 1 GB RAM is plenty).** On Ubuntu:

```bash
# install Node 22 (nodesource or nvm), then:
sudo useradd -r -m opsdesk && sudo -u opsdesk -i
# upload/unzip the project to /home/opsdesk/opsdesk, then:
cd opsdesk && cp .env.example .env    # set APP_URL=https://ops.yourcompany.com and TRUST_PROXY=true
npm run create-admin
exit
sudo cp deploy/opsdesk.service /etc/systemd/system/ && sudo systemctl enable --now opsdesk
# HTTPS with Caddy (automatic certificates):
sudo apt install caddy && sudo cp deploy/Caddyfile /etc/caddy/Caddyfile   # edit the domain
sudo systemctl reload caddy
```

**Option C — Docker / a PaaS with a volume** (Railway, Render, Fly.io). A `Dockerfile` is included; mount a persistent volume at `/app/data` and set `APP_URL`, `TRUST_PROXY=true`.

```bash
docker build -t opsdesk .
docker run -d -p 3000:3000 -v opsdesk-data:/app/data -e APP_URL=https://ops.example.com -e TRUST_PROXY=true --name opsdesk opsdesk
docker exec -it opsdesk node --disable-warning=ExperimentalWarning server/cli.js create-admin
```

Frontend and backend deploy together — the server serves the web app from `public/`, so there is nothing separate to build or host.

---

## 9. Project structure

```
server/
  index.js            start-up          app.js        request pipeline
  config.js           env/.env          db.js         SQLite, migrations, helpers
  jobs.js             reminders, overdue alerts, daily backup
  cli.js / seed.js    migrate | seed | create-admin | backup
  migrations/         SQL schema (versioned)
  lib/                http, auth, rbac, validate, audit, notify, export (CSV/XLSX), metrics, log
  modules/            auth, users, employees, departments, clients, projects, tasks, workReports,
                      creatives (video + design), transport, attendance, leave, notifications,
                      analytics (dashboard/reports), settings, files, search
public/
  index.html, css/app.css (design system), js/main.js (router + app shell)
  js/ui.js (escaping templates, tables, forms, dialogs), js/charts.js (SVG charts), js/pages/*
tests/                node:test unit + integration suites
docs/API.md           every endpoint     docs/GOOGLE_DRIVE.md   Drive setup
deploy/               systemd unit, Caddyfile
```

---

## 10. Technology choices (and how this differs from the original brief)

The brief suggested React + Vite + Tailwind + Express + Prisma + PostgreSQL. This build was made in an environment **without access to the npm registry**, so it uses only what Node.js ships with:

| Brief | This build | Why it’s still a sound choice |
|---|---|---|
| PostgreSQL + Prisma | SQLite (`node:sqlite`) with versioned SQL migrations and parameterised queries | For ≤10 users SQLite is faster and simpler: no database server, backups are one file. Schema is plain SQL that ports to Postgres. |
| Express | Small built-in router (`server/lib/http.js`) | Same REST shape; no dependency tree. |
| React + TS + Tailwind | Vanilla ES modules with an auto-escaping template helper, custom design system | No build step; ~zero load time; every page is a working, tested screen. |
| Recharts | Hand-built SVG charts with tooltips and a table view | Accessible, themeable, no dependency. |
| TypeScript checks / ESLint | `npm run check`: syntax check of every file + project lint rules (no eval, no inline handlers, no unsafe `innerHTML`, no SQL string interpolation) | Honest substitute; **TypeScript type-checking was not run** because the code is JavaScript. |

`node:sqlite` is marked *experimental* by Node.js (stable API in practice; the warning is silenced in the npm scripts). If you later want PostgreSQL, the query layer is isolated in `server/db.js` and the SQL is standard.

---

## 11. Testing — what was actually run

| Check | Result |
|---|---|
| `npm test` — 44 unit + integration tests against a live server (sign-in, lockout, CSRF, password reset, forced password change, every role restriction, salary visibility, file access, task / report / video / design / trip / attendance / leave workflows, notification de-duplication, dashboard numbers vs. database, all 13 reports in JSON, CSV and XLSX, settings, backups) | 44 / 44 pass |
| `npm run check` — syntax of all 62 files + lint rules | pass |
| Browser: every page opened as Super Admin, Manager, Dept. Manager, editor and driver, in light and dark, desktop and 390-px mobile | no console errors |
| Browser workflows (`tests/e2e/`): create task via drawer, validation errors, search, Excel download, Kanban drag, employee report + task review, editor submits video → reviewer approves, driver records a trip on mobile | all pass |
| Fresh install: `create-admin` on an empty database, then every page | works, empty states shown |
| TypeScript type-check | not applicable (JavaScript codebase) — not run |

## 12. Known limitations

- Google Drive is integrated through links, not the Drive API (see `docs/GOOGLE_DRIVE.md`).
- Email needs a webhook to a mail service; there is no built-in SMTP client.
- Rate-limit counters are in memory (reset on restart) — fine for a single server.
- Designed for one server instance (SQLite). Fine for tens of users; move to PostgreSQL for large multi-server setups.

Icons follow the Lucide style (ISC licence).
