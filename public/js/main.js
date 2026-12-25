// App bootstrap: session, router, application shell (sidebar, topbar, search, quick-create).
import { get, post, patch, setCsrf, onAuthLost } from './api.js';
import { h, raw, ic, mount, $, $$, avatar, popMenu, toast, toastError, openRawOverlay, closeAllOverlays, esc, invalidateLookup } from './ui.js';

const state = { me: null, collapsed: false };
try { state.collapsed = localStorage.getItem('opsdesk.collapsed') === '1'; } catch { /* ignore */ }

// ---------- Theme ----------
function applyTheme(pref) {
  try { localStorage.setItem('opsdesk.theme', pref); } catch { /* ignore */ }
  const dark = pref === 'dark' || (pref === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(localStorage.getItem('opsdesk.theme') || 'system'));
async function setTheme(pref) {
  applyTheme(pref);
  if (state.me) { state.me.user.theme = pref; patch('/auth/profile', { theme: pref }).catch(() => {}); }
}

// ---------- Routes ----------
const PUBLIC = {
  '/login': () => import('./pages/auth.js').then(m => m.login),
  '/forgot-password': () => import('./pages/auth.js').then(m => m.forgot),
  '/reset-password': () => import('./pages/auth.js').then(m => m.reset)
};
const ROUTES = [
  ['/', null],
  ['/dashboard', () => import('./pages/dashboard.js'), { perm: 'analytics.team' }],
  ['/workspace', () => import('./pages/workspace.js')],
  ['/my-data', () => import('./pages/personal.js')],
  ['/employees', () => import('./pages/employees.js').then(m => ({ default: m.list }))],
  ['/employees/:id', () => import('./pages/employees.js').then(m => ({ default: m.profile }))],
  ['/tasks', () => import('./pages/tasks.js').then(m => ({ default: m.list }))],
  ['/tasks/:id', () => import('./pages/tasks.js').then(m => ({ default: m.detail }))],
  ['/projects', () => import('./pages/projects.js').then(m => ({ default: m.list }))],
  ['/projects/:id', () => import('./pages/projects.js').then(m => ({ default: m.detail }))],
  ['/clients', () => import('./pages/clients.js').then(m => ({ default: m.list }))],
  ['/clients/:id', () => import('./pages/clients.js').then(m => ({ default: m.detail }))],
  ['/reports/daily', () => import('./pages/workReports.js')],
  ['/videos', () => import('./pages/creatives.js').then(m => ({ default: m.videoList }))],
  ['/videos/:id', () => import('./pages/creatives.js').then(m => ({ default: m.videoDetail }))],
  ['/designs', () => import('./pages/creatives.js').then(m => ({ default: m.designList }))],
  ['/designs/:id', () => import('./pages/creatives.js').then(m => ({ default: m.designDetail }))],
  ['/transport', () => import('./pages/transport.js').then(m => ({ default: m.list }))],
  ['/transport/trips/:id', () => import('./pages/transport.js').then(m => ({ default: m.detail }))],
  ['/attendance', () => import('./pages/attendance.js').then(m => ({ default: m.attendance }))],
  ['/leave', () => import('./pages/attendance.js').then(m => ({ default: m.leave }))],
  ['/performance', () => import('./pages/analytics.js').then(m => ({ default: m.performance }))],
  ['/analytics', () => import('./pages/analytics.js').then(m => ({ default: m.reports }))],
  ['/notifications', () => import('./pages/notifications.js')],
  ['/admin/users', () => import('./pages/admin.js').then(m => ({ default: m.users }))],
  ['/admin/audit', () => import('./pages/admin.js').then(m => ({ default: m.auditLog }))],
  ['/settings', () => import('./pages/admin.js').then(m => ({ default: m.settings }))],
  ['/profile', () => import('./pages/profile.js')]
].map(([pattern, load, opts]) => ({ pattern, load, opts: opts || {}, rx: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '/?$') }));

const can = (p) => !!state.me?.permissions.includes(p);
export const navigate = (url, { replace = false } = {}) => {
  if (replace) history.replaceState({}, '', url); else history.pushState({}, '', url);
  route();
};
window.__navigate = navigate;

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link], a[href^="/"]');
  if (!a || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey || a.hasAttribute('download')) return;
  const href = a.getAttribute('href');
  if (!href || !href.startsWith('/') || href.startsWith('/api/')) return;
  e.preventDefault();
  closeAllOverlays();
  $('.app')?.classList.remove('nav-open');
  $('[data-scrim]')?.classList.add('hidden');
  navigate(href);
});
window.addEventListener('popstate', () => route());

onAuthLost((why) => {
  if (why === 'signed_out' && state.me) { state.me = null; invalidateLookup(); toast('Your session ended. Please sign in again.', 'info'); navigate('/login?next=' + encodeURIComponent(location.pathname + location.search), { replace: true }); }
  if (why === 'must_change_password' && state.me) { state.me.user.mustChangePassword = true; route(); }
});

async function loadMe() {
  try {
    state.me = await get('/auth/me');
    setCsrf(state.me.csrf);
    applyTheme(state.me.user.theme || 'system');
    document.title = `${state.me.company.name} · Operations`;
    updateShellUser();
  } catch { state.me = null; }
  return state.me;
}

/** Keep the sidebar and top-bar name/photo in step after the user changes their name or photo. */
function updateShellUser() {
  const me = state.me, sb = $('.sb-user'), top = $('[data-profile]');
  if (!me || !sb || !top) return;
  const name = me.employee?.full_name || me.user.email;
  mount(sb, h`${avatar(name, me.employee?.photo_url, 'sm')}<div class="grow" style="min-width:0"><div class="n truncate">${name}</div><div class="r truncate">${me.user.roleLabel}</div></div>`);
  mount(top, avatar(name, me.employee?.photo_url, 'sm'));
}
export const refreshMe = loadMe;

// ---------- Navigation model ----------
function navModel() {
  const lead = state.me.permissions.includes('analytics.team');
  return [
    { label: 'Overview', items: [
      lead && { href: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
      { href: '/workspace', label: 'My Workspace', icon: 'workspace' },
      { href: '/my-data', label: 'My Data & Sharing', icon: 'folder' }
    ] },
    { label: 'Work', items: [
      { href: '/tasks', label: 'Tasks', icon: 'tasks' },
      { href: '/projects', label: 'Projects', icon: 'folder' },
      { href: '/clients', label: 'Clients', icon: 'briefcase' },
      { href: '/reports/daily', label: 'Daily Reports', icon: 'report' }
    ] },
    { label: 'Production', items: [
      { href: '/videos', label: 'Video Production', icon: 'video' },
      { href: '/designs', label: 'Graphic Designs', icon: 'palette' }
    ] },
    { label: 'Operations', items: [
      { href: '/employees', label: 'Employees', icon: 'users' },
      { href: '/transport', label: 'Drivers & Transport', icon: 'truck' },
      { href: '/attendance', label: 'Attendance', icon: 'clock' },
      { href: '/leave', label: 'Leave', icon: 'calendar' }
    ] },
    { label: 'Insights', items: [
      { href: '/analytics', label: 'Reports & Analytics', icon: 'chart' },
      lead && { href: '/performance', label: 'Department Performance', icon: 'trend' }
    ] },
    { label: 'System', items: [
      { href: '/notifications', label: 'Notifications', icon: 'bell', count: state.me.unread },
      can('users.manage') && { href: '/admin/users', label: 'User Management', icon: 'shield' },
      { href: can('settings.manage') ? '/settings' : '/profile', label: 'Settings', icon: 'settings' }
    ] }
  ].map(g => ({ ...g, items: g.items.filter(Boolean) }));
}

function shell() {
  const me = state.me;
  const name = me.employee?.full_name || me.user.email;
  return h`<div class="app ${state.collapsed ? 'collapsed' : ''}">
    <nav class="sidebar" aria-label="Main">
      <div class="brand"><div class="brand-mark"><img src="/img/logo.png" alt=""></div><div class="brand-text"><div class="brand-name truncate">${me.company.name}</div><div class="brand-sub">Digital Agency · Operations</div></div></div>
      ${navModel().map(g => h`<div class="nav-group"><div class="nav-label">${g.label}</div>${g.items.map(it => h`<a class="nav-item" href="${it.href}" data-nav="${it.href}" title="${it.label}">${ic(it.icon)}<span>${it.label}</span>${it.count ? h`<em class="count" data-navcount="${it.href}">${it.count > 99 ? '99+' : it.count}</em>` : ''}</a>`)}</div>`)}
      <div class="sidebar-foot">
        <a class="sb-user" href="/profile" title="My profile & security">${avatar(name, me.employee?.photo_url, 'sm')}<div class="grow" style="min-width:0"><div class="n truncate">${name}</div><div class="r truncate">${me.user.roleLabel}</div></div></a>
        <button class="nav-item desktop-only" style="width:100%;border:0;background:none;cursor:pointer" data-collapse title="Collapse sidebar">${ic('sidebar')}<span>Collapse</span></button>
      </div>
    </nav>
    <div class="scrim hidden" data-scrim></div>
    <div class="main">
      <header class="topbar">
        <button class="icon-btn mobile-only" data-open-nav aria-label="Open menu">${ic('menu')}</button>
        <nav class="crumbs" aria-label="Breadcrumb" data-crumbs></nav>
        <button class="search-trigger" data-search aria-label="Search">${ic('search')}<span class="lbl">Search everything…</span><span class="kbd">Ctrl K</span></button>
        <button class="btn primary sm" data-quick aria-haspopup="menu">${ic('plus')}<span class="desktop-only">New</span></button>
        <a class="icon-btn" href="/notifications" aria-label="Notifications" data-bell>${ic('bell')}${me.unread ? h`<span class="dot">${me.unread > 9 ? '9+' : me.unread}</span>` : ''}</a>
        <button class="icon-btn desktop-only" data-help aria-label="Help">${ic('help')}</button>
        <button class="icon-btn" data-profile aria-label="Account menu" style="width:auto;padding:0 2px">${avatar(name, me.employee?.photo_url, 'sm')}</button>
      </header>
      <main class="content" id="page" tabindex="-1"></main>
    </div>
  </div>`;
}

function bindShell() {
  const app = $('.app');
  $('[data-collapse]').onclick = () => {
    state.collapsed = !state.collapsed;
    app.classList.toggle('collapsed', state.collapsed);
    try { localStorage.setItem('opsdesk.collapsed', state.collapsed ? '1' : '0'); } catch { /* ignore */ }
  };
  const scrim = $('[data-scrim]');
  $('[data-open-nav]').onclick = () => { app.classList.add('nav-open'); scrim.classList.remove('hidden'); };
  scrim.onclick = () => { app.classList.remove('nav-open'); scrim.classList.add('hidden'); };
  $('[data-search]').onclick = openSearch;
  $('[data-quick]').onclick = (e) => quickCreate(e.currentTarget);
  $('[data-help]').onclick = openHelp;
  $('[data-profile]').onclick = (e) => {
    const me = state.me;
    popMenu(e.currentTarget, [
      { head: h`<div style="font-weight:600">${me.employee?.full_name || me.user.email}</div><div class="xs muted">${me.user.email} · ${me.user.roleLabel}</div>` },
      { label: 'Edit profile & photo', icon: 'edit', onClick: () => navigate('/profile?edit=1') },
      { label: 'My profile & security', icon: 'user', onClick: () => navigate('/profile') },
      { label: 'My workspace', icon: 'workspace', onClick: () => navigate('/workspace') },
      '-',
      { label: 'Light theme', icon: 'sun', onClick: () => setTheme('light') },
      { label: 'Dark theme', icon: 'moon', onClick: () => setTheme('dark') },
      { label: 'Match system', icon: 'monitor', onClick: () => setTheme('system') },
      '-',
      { label: 'Sign out', icon: 'logout', onClick: signOut }
    ]);
  };
}

export async function signOut() {
  try { await post('/auth/logout'); } catch { /* ignore */ }
  state.me = null;
  invalidateLookup(); // dropdown data belongs to the user who just left
  navigate('/login', { replace: true });
}

export function setCrumbs(items) {
  const el = $('[data-crumbs]');
  if (!el) return;
  el.innerHTML = String(h`${items.map((c, i) => {
    const last = i === items.length - 1;
    return h`${i ? h`<span class="sep hide-sm">/</span>` : ''}${last ? h`<span class="cur truncate">${c.label}</span>` : h`<a href="${c.href}" class="hide-sm">${c.label}</a>`}`;
  })}`);
  document.title = `${items.at(-1)?.label || 'Operations'} · ${state.me?.company.name || 'HaadinGlobal'}`;
}

export function setUnread(n) {
  if (!state.me) return;
  state.me.unread = n;
  const bell = $('[data-bell]');
  if (bell) { bell.querySelector('.dot')?.remove(); if (n) bell.insertAdjacentHTML('beforeend', String(h`<span class="dot">${n > 9 ? '9+' : n}</span>`)); }
  const c = $('[data-navcount="/notifications"]');
  if (c) { if (n) c.textContent = n > 99 ? '99+' : n; else c.remove(); }
  else if (n) $('[data-nav="/notifications"]')?.insertAdjacentHTML('beforeend', String(h`<em class="count" data-navcount="/notifications">${n}</em>`));
}
setInterval(async () => {
  if (!state.me || document.hidden) return;
  try { const { unread } = await get('/notifications/count'); if (unread !== state.me.unread) setUnread(unread); } catch { /* ignore */ }
}, 60000);

// ---------- Router ----------
let cleanup = null, routeSeq = 0;
async function route() {
  const my = ++routeSeq;
  const path = location.pathname;
  const query = new URLSearchParams(location.search);
  const root = document.getElementById('root');
  if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignore */ } cleanup = null; }

  if (PUBLIC[path]) {
    if (state.me && path === '/login') return navigate('/', { replace: true });
    const page = await PUBLIC[path]();
    if (my !== routeSeq) return;
    return page({ root, query, navigate, onSignedIn: async (next) => { invalidateLookup(); await loadMe(); navigate(next || '/', { replace: true }); } });
  }
  if (!state.me) await loadMe();
  if (!state.me) return navigate('/login' + (path !== '/' ? '?next=' + encodeURIComponent(path + location.search) : ''), { replace: true });
  if (state.me.user.mustChangePassword) {
    const m = await import('./pages/auth.js');
    return m.forceChange({ root, me: state.me, done: async () => { await loadMe(); navigate('/', { replace: true }); }, signOut });
  }
  if (path === '/') return navigate(can('analytics.team') ? '/dashboard' : '/workspace', { replace: true });

  if (!$('.app')) { mount(root, shell()); bindShell(); }
  const r = ROUTES.find(x => x.rx.test(path));
  $$('.nav-item').forEach(a => a.classList.toggle('active', !!a.dataset.nav && (path === a.dataset.nav || path.startsWith(a.dataset.nav + '/') || (a.dataset.nav === '/transport' && path.startsWith('/transport')))));
  // Every page gets a brand-new container: pages bind delegated listeners on `el`, and reusing the
  // old element would keep the previous page's handlers alive (e.g. a click acting on two records).
  const oldEl = $('#page');
  const el = oldEl.cloneNode(false);
  oldEl.replaceWith(el);
  if (!r || !r.load) { mount(el, h`<div class="empty"><div class="ico">${ic('search')}</div><h3>Page not found</h3><p class="small">That address doesn’t exist.</p><a class="btn mt-8" href="/">Go home</a></div>`); setCrumbs([{ label: 'Not found' }]); return; }
  if (r.opts.perm && !can(r.opts.perm)) { mount(el, h`<div class="empty"><div class="ico">${ic('lock')}</div><h3>No access</h3><p class="small">Your role doesn’t include this page.</p><a class="btn mt-8" href="/workspace">Go to My Workspace</a></div>`); setCrumbs([{ label: 'No access' }]); return; }
  mount(el, h`<div class="page-loading"><span class="spinner"></span></div>`);
  try {
    const mod = await r.load();
    if (my !== routeSeq) return;
    const params = r.rx.exec(path).groups || {};
    window.scrollTo(0, 0);
    cleanup = await mod.default({ el, params, query, me: state.me, can, navigate, setCrumbs, setUnread, refreshMe: loadMe });
  } catch (e) {
    console.error(e);
    mount(el, h`<div class="empty"><div class="ico" style="color:var(--bad)">${ic('alert')}</div><h3>Couldn’t open this page</h3><p class="small">${e.message}</p><a class="btn mt-8" href="${location.pathname + location.search}">Try again</a></div>`);
  }
}

// ---------- Quick create ----------
function quickCreate(anchor) {
  const items = [];
  const add = (label, icon, fn) => items.push({ label, icon, onClick: fn });
  const after = (href) => (res) => { if (res) { invalidateLookup(); if (res.id) navigate(`${href}/${res.id}`); } };
  if (can('tasks.manage')) add('Task', 'tasks', async () => (await import('./pages/tasks.js')).openTaskForm().then(after('/tasks')));
  if (can('projects.manage')) add('Project', 'folder', async () => (await import('./pages/projects.js')).openProjectForm().then(after('/projects')));
  if (can('clients.manage')) add('Client', 'briefcase', async () => (await import('./pages/clients.js')).openClientForm().then(after('/clients')));
  if (can('creatives.manage')) {
    add('Video', 'video', async () => (await import('./pages/creatives.js')).openCreativeForm('video').then(after('/videos')));
    add('Design', 'palette', async () => (await import('./pages/creatives.js')).openCreativeForm('design').then(after('/designs')));
  }
  if (can('employees.manage')) add('Employee', 'users', async () => (await import('./pages/employees.js')).openEmployeeForm().then(after('/employees')));
  if (items.length) items.push('-');
  if (state.me.employee) {
    add('Daily work report', 'report', async () => (await import('./pages/workReports.js')).openReportForm().then(r => r && toast('Report submitted')));
    add(can('transport.manage') ? 'Trip' : 'Record a trip', 'truck', async () => (await import('./pages/transport.js')).openTripForm().then(after('/transport/trips')));
    add('Leave request', 'calendar', async () => (await import('./pages/attendance.js')).openLeaveForm().then(r => r && toast('Leave request sent')));
  }
  popMenu(anchor, items);
}

// ---------- Global search (Ctrl/Cmd+K) ----------
const TYPE_META = {
  employee: ['Employees', 'users', (id) => `/employees/${id}`], client: ['Clients', 'briefcase', (id) => `/clients/${id}`],
  project: ['Projects', 'folder', (id) => `/projects/${id}`], task: ['Tasks', 'tasks', (id) => `/tasks/${id}`],
  video: ['Videos', 'video', (id) => `/videos/${id}`], design: ['Designs', 'palette', (id) => `/designs/${id}`],
  trip: ['Trips', 'truck', (id) => `/transport/trips/${id}`], page: ['Go to', 'arrowRight', (href) => href]
};
function openSearch() {
  if (!state.me) return;
  const o = openRawOverlay(h`<div class="palette" role="dialog" aria-modal="true" aria-label="Search"><div class="palette-input">${ic('search')}<input placeholder="Search people, tasks, projects, clients, videos…" aria-label="Search" autofocus><span class="kbd">Esc</span></div><div class="palette-results" role="listbox"></div></div>`);
  const input = $('input', o.ov), box = $('.palette-results', o.ov);
  let items = [], sel = 0, t;
  const pages = navModel().flatMap(g => g.items).map(i => ({ type: 'page', id: i.href, title: i.label, subtitle: '' }));
  const draw = () => {
    if (!items.length) { box.innerHTML = String(h`<div class="empty sm"><p class="small">${input.value.length < 2 ? 'Type at least 2 characters' : 'No results'}</p></div>`); return; }
    let last = null;
    box.innerHTML = String(h`${items.map((it, i) => {
      const m = TYPE_META[it.type];
      const head = m[0] !== last ? h`<div class="palette-group">${m[0]}</div>` : '';
      last = m[0];
      return h`${head}<div class="palette-item ${i === sel ? 'on' : ''}" role="option" data-i="${i}">${ic(m[1])}<span class="truncate">${it.title}</span><span class="sub truncate">${it.subtitle || ''}</span></div>`;
    })}`);
  };
  const go = (it) => { o.close(); navigate(TYPE_META[it.type][2](it.id)); };
  const search = async () => {
    const q = input.value.trim();
    const pg = pages.filter(p => q && p.title.toLowerCase().includes(q.toLowerCase()));
    if (q.length < 2) { items = q ? pg : pages.slice(0, 8); sel = 0; draw(); return; }
    try { const r = await get('/search', { q }); items = [...pg, ...r.results]; sel = 0; draw(); } catch (e) { toastError(e); }
  };
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(search, 160); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); draw(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
    if (e.key === 'Enter' && items[sel]) go(items[sel]);
  });
  box.addEventListener('click', (e) => { const it = e.target.closest('[data-i]'); if (it) go(items[+it.dataset.i]); });
  search();
}
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
  if (e.key === '/' && !e.target.closest('input, textarea, select, [contenteditable]') && state.me) { e.preventDefault(); openSearch(); }
});

function openHelp() {
  const me = state.me;
  const tips = {
    super_admin: ['Add people in Employees, then give them a login in User Management.', 'Set work hours, weekend and leave allowance in Settings.', 'Pending approvals on the Dashboard link straight to the item to review.'],
    manager: ['The Dashboard shows everything waiting on you under “Pending approvals”.', 'Create tasks with the New button; assign one or several people.', 'Review daily reports in Daily Reports → Pending.'],
    dept_manager: ['Your scope is your department: tasks, reports, attendance and approvals.', 'Videos and designs submitted for approval appear on the Dashboard.', 'Correct an attendance day from Attendance → Daily view.'],
    employee: ['Start your day with Check in on My Workspace.', 'Submit a daily work report before you leave — it takes a minute.', 'Editors/designers: open your item and press “Submit for approval” with a Drive link.']
  }[me.user.role] || [];
  const o = openRawOverlay(h`<div class="modal" role="dialog" aria-modal="true" aria-label="Help" style="width:min(520px,calc(100vw - 32px))"><div class="modal-body"><h2>Help & shortcuts</h2>
    <p class="muted small mt-4">Signed in as ${me.user.roleLabel}.</p>
    <h3 class="mt-16">Getting around</h3><ul class="small" style="padding-left:18px;margin:6px 0 0;color:var(--ink-2)">${tips.map(t => h`<li style="margin-bottom:4px">${t}</li>`)}</ul>
    <h3 class="mt-16">Keyboard</h3><div class="props mt-8" style="grid-template-columns:120px 1fr"><dt><span class="kbd">Ctrl</span> <span class="kbd">K</span></dt><dd>Search anything</dd><dt><span class="kbd">/</span></dt><dd>Search</dd><dt><span class="kbd">Esc</span></dt><dd>Close dialogs</dd></div>
    <div class="notice info mt-16">${ic('info')}<span>Files: attach Google Drive links to tasks, videos and designs. Large videos should stay in Drive — paste the share link.</span></div>
    </div><div class="modal-foot"><button class="btn" data-x>Close</button></div></div>`);
  $('[data-x]', o.ov).onclick = () => o.close();
}

export const appState = state;
route();

// Phones show table rows as cards: give every cell its column name (read by CSS as a label)
// and mark the row's main cell. Runs after any change to the page, batched per frame.
function labelTables() {
  for (const t of document.querySelectorAll('.table-wrap > table.table')) {
    const heads = [...t.querySelectorAll('thead th')].map(th => th.textContent.replace(/[↑↓↕]/g, '').trim());
    for (const tr of t.querySelectorAll('tbody > tr')) {
      if (tr.dataset.labeled) continue;
      tr.dataset.labeled = '1';
      let first = true;
      [...tr.children].forEach((td, i) => {
        td.setAttribute('data-label', td.colSpan > 1 ? '' : heads[i] || '');
        if (first && !td.classList.contains('check')) { td.classList.add('td-primary'); first = false; }
      });
    }
  }
}
let labelQueued = false;
new MutationObserver(() => {
  if (labelQueued) return;
  labelQueued = true;
  requestAnimationFrame(() => { labelQueued = false; labelTables(); });
}).observe(document.body, { childList: true, subtree: true });
