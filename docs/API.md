# Opsdesk REST API

Base URL: `/api`. All requests and responses are JSON unless noted.

## Conventions

- **Authentication** — session cookie `opsdesk_sid` (HttpOnly, SameSite=Lax, Secure on HTTPS). Sign in with `POST /api/auth/login`.
- **CSRF** — every non-GET request must send `X-CSRF-Token: <csrf>` (the value comes from `GET /api/auth/me`).
- **Authorisation** — enforced on the server for every request. Lists are automatically narrowed to what the signed-in role may see; records outside your scope return `404`, forbidden actions return `403`.
- **Errors** — `{ "error": "Human readable message", "details": { "field": "message" } }`.
  `400` validation · `401` not signed in · `403` not allowed / bad CSRF · `404` not found or not visible · `413` too large · `423` account locked · `428` must change password · `429` rate limited.
- **Lists** — accept `page`, `pageSize` (max 200), `q` (search), `sort`, `dir=asc|desc`, plus filters. They return `{ rows, total, page, pageSize }`.
- **Dates** `YYYY-MM-DD`, **times** `HH:MM` (24h, company time zone from Settings).

Roles: `super_admin`, `manager` (departments assigned in User Management), `dept_manager` (own department + any assigned), `employee`.
“Lead” below means any of the first three.

## Auth & account

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | /auth/config | public | `{ demo, company }` — shows demo hints on the sign-in page |
| POST | /auth/login | public | `{ email, password }`. Rate-limited per IP; locks the account 15 min after 8 failures |
| POST | /auth/logout | signed in | |
| GET | /auth/me | signed in | user, role, permissions, employee record (no salary), company settings, `csrf`, unread count |
| POST | /auth/forgot | public | `{ email }` — same response whether or not the account exists |
| POST | /auth/reset | public | `{ token, password }` — single-use, 1-hour token; signs out all sessions |
| POST | /auth/change-password | signed in | `{ current, password }` — signs out other devices |
| PATCH | /auth/profile | signed in | `{ phone, photo_url, theme }` |
| GET | /auth/sessions | signed in | your active sessions |
| DELETE | /auth/sessions/:id | signed in | sign out one device |
| POST | /auth/sessions/revoke-others | signed in | |

## Users, audit, departments, settings

| Method | Path | Who |
|---|---|---|
| GET/POST | /users | Super Admin — create returns a one-time `temporaryPassword` |
| GET/PATCH | /users/:id | Super Admin — `{ email, role, status, employee_id, department_ids }` |
| POST | /users/:id/reset-password | Super Admin |
| POST | /users/:id/revoke-sessions | Super Admin |
| GET | /audit | Super Admin — filters `entity`, `action`, `q` |
| GET | /departments | everyone |
| POST/PATCH/DELETE | /departments(/:id) | Super Admin |
| GET/PATCH | /settings | Super Admin |
| POST | /settings/backup | Super Admin — consistent SQLite snapshot (`VACUUM INTO`) |
| GET | /settings/backup/:name | Super Admin — download a backup |

## People & clients

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | /employees | everyone | Directory. Non-managers get public fields only; `salary` only for authorised roles |
| GET | /employees/:id | everyone | Full profile, metrics, tasks, attendance, history for self/managers; public card otherwise |
| POST | /employees | Lead | Only into departments you manage |
| PATCH | /employees/:id | Lead | `status: "inactive"` deactivates and disables the login |
| GET | /clients, /clients/:id | everyone | Employees only see clients they work on; notes hidden from employees |
| POST/PATCH | /clients(/:id) | Super Admin, Manager | |
| DELETE | /clients/:id | Super Admin | Archives (status `former`) |

## Projects & tasks

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | /projects | scoped | filters `status, priority, client_id, department_id, manager_id, active=1` |
| GET | /projects/:id | scoped | project, members, tasks, creatives, attachments, history |
| POST/PATCH/DELETE | /projects(/:id) | Lead (own departments) | `member_ids[]`; `progress_mode: auto|manual`; delete = cancel |
| GET | /tasks | scoped | filters `status` (incl. `open`, `overdue`), `priority, project_id, client_id, department_id, assignee_id, mine=1, from, to` |
| GET | /tasks/:id | scoped | task, comments, attachments, history |
| POST | /tasks | Lead | `assignee_ids[]` must be people you manage |
| PATCH | /tasks/:id | Lead or assignee | Assignees may only change `status` (not `completed`) and `progress` |
| DELETE | /tasks/:id | Lead | |
| POST | /tasks/bulk | Lead | `{ ids[], action: update|delete, status?, priority? }` |
| POST | /tasks/:id/comments | anyone who can see the task | `{ body }` |

Task statuses: `not_started, in_progress, under_review, completed, on_hold, blocked`. **Overdue** is computed (`deadline < today` and not completed) and returned as `is_overdue`; `status=overdue` filters for it.

## Daily work reports

| Method | Path | Who |
|---|---|---|
| GET | /work-reports | scoped (`mine=1`, `date, from, to, status, employee_id, department_id, project_id`) |
| GET | /work-reports/overview?date= | Lead — who submitted / missing on a day |
| GET | /work-reports/:id | owner / their managers |
| POST | /work-reports | any employee (for themselves). Hours are computed from start/end |
| PATCH | /work-reports/:id | owner, unless approved. Editing a `revision_required` report resubmits it |
| POST | /work-reports/:id/review | Lead, not own — `{ decision: approved|revision_required, feedback }` |
| POST | /work-reports/bulk-approve | Lead — `{ ids[] }` |

## Video production & graphic design (`/creatives`, `kind=video|design`)

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | /creatives?kind= | scoped | filters `production_status, approval_status, assignee_id, client_id, project_id, category, mine=1, overdue=1` |
| GET | /creatives/:id | scoped | item + full submission (revision) history + attachments + activity |
| POST | /creatives | Lead | `{ kind, title, assignee_id, deadline, raw_url, source_url, reviewer_id, … }` |
| PATCH | /creatives/:id | Lead, or assignee for `raw_url, source_url` and working stages |
| POST | /creatives/:id/submit | assignee | `{ preview_url, note }` → revision +1, production `submitted_for_approval`, approval `pending` |
| POST | /creatives/:id/review | reviewer/manager, never the assignee | `{ decision: approved|changes_requested, feedback }` |
| POST | /creatives/:id/deliver | Lead | only after approval — `{ final_url, delivery_date }` |
| DELETE | /creatives/:id | Lead | |

`production_status` (where the work is): `not_started → editing → internal_review → submitted_for_approval → revision_required → approved → delivered`.
`approval_status` (decision on the latest submission): `not_submitted | pending | approved | changes_requested`.

## Transport

| Method | Path | Who |
|---|---|---|
| GET | /vehicles | everyone |
| POST/PATCH | /vehicles(/:id) | Lead |
| GET | /trips | scoped (`mine=1, status, driver_id, vehicle_id, from, to`) — includes totals |
| GET | /trips/summary?month=YYYY-MM | scoped — per driver and per vehicle |
| GET | /trips/:id | driver / managers |
| POST | /trips | Lead (assign to a driver) or driver (records own trip — `driver_id` is forced to self) |
| PATCH | /trips/:id | Lead or driver (driver can’t change driver/date) |
| POST | /trips/:id/start | driver/Lead |
| POST | /trips/:id/complete | driver/Lead — `{ distance_km, fuel_expense, arrival_time, notes }` |

## Attendance & leave

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | /attendance/me | signed in | today’s record, policy, last 30 days |
| POST | /attendance/check-in | employee | once per day (unique constraint) |
| POST | /attendance/check-out | employee | once, after check-in |
| GET | /attendance/daily?date=&department_id= | scoped | derived status: present/late/half_day/absent/on_leave/weekend/not_checked_in |
| GET | /attendance/monthly?month=&employee_id= | scoped | calendar grid + counts |
| PUT | /attendance/manual | Lead | `{ employee_id, date, status, check_in, check_out, note }` — `note` (reason) required; always audited |
| GET | /attendance/:id/history | owner / managers | |
| GET | /leave | scoped (`mine=1, status, upcoming=1`) — includes your balance |
| POST | /leave | employee | `{ type, start_date, end_date, half_day, reason }` — overlap rejected; weekends excluded from day count |
| POST | /leave/:id/review | Lead, not own | `{ decision: approved|rejected, note }` |
| POST | /leave/:id/cancel | owner, while pending | |

No location, IP-geolocation or biometric data is collected.

## Notifications

| Method | Path |
|---|---|
| GET | /notifications (`unread=1`, `type=`) |
| GET | /notifications/count |
| POST | /notifications/:id/read |
| POST | /notifications/read-all |

Notifications are created for: task assigned, deadline approaching, task overdue, work submitted, approval requested, approved, revision requested, project updated, comment added. Each has a de-duplication key so the background job never sends the same alert twice.

## Analytics & reports

| Method | Path | Who |
|---|---|---|
| GET | /dashboard | Lead — all KPIs and widgets, scoped |
| GET | /workspace | signed in — personal dashboard |
| GET | /analytics/departments?from=&to= | Lead |
| GET | /analytics/reports | list of reports available to you |
| GET | /analytics/reports/:type?from=&to=&format=json|csv|xlsx | scoped |

Report types: `daily_work, weekly_work, monthly_work, employee_performance*, department_performance*, task_completion, overdue_tasks, video_production, video_approvals, graphic_design, attendance, driver_trips, project_progress` (* Lead only).

## Files, search, lookups

| Method | Path | Notes |
|---|---|---|
| GET | /attachments?entity=&entity_id= | entity: `task, project, creative, client, employee` |
| POST | /attachments | `{ entity, entity_id, label, url }` — attach a Drive/https link |
| POST | /files?entity=&entity_id=&name= | raw file body with `Content-Type`. Allowed: images, PDF, Office, ZIP, MP4, MP3, TXT, CSV; ≤ `MAX_UPLOAD_MB`; content is sniffed |
| GET | /files/:id | download — access is re-checked against the parent record |
| DELETE | /attachments/:id | uploader or Lead |
| GET | /search?q= | global search, scoped |
| GET | /lookup | dropdown options, scoped |
| GET | /health | public liveness check |
