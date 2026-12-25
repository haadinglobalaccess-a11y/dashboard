import { get, post, patch, del } from '../api.js';
import { h, ic, mount, $, $$, on, fmt, avatar, toast, toastError, errorState, skeleton, confirmDialog } from '../ui.js';
import { changePhoto, photoField, readPhotoField, uploadPhotoBlob } from './shared.js';

const device = (ua = '') => (/iPhone|Android/i.test(ua) ? 'Phone' : /iPad|Tablet/i.test(ua) ? 'Tablet' : 'Computer') + ' · ' + ((/Edg\//.test(ua) && 'Edge') || (/Chrome\//.test(ua) && 'Chrome') || (/Firefox\//.test(ua) && 'Firefox') || (/Safari\//.test(ua) && 'Safari') || 'Browser');

export default async function profile({ el, me, query, setCrumbs, refreshMe }) {
  setCrumbs([{ label: 'My profile & security' }]);
  mount(el, skeleton(4));
  async function load() {
    let sessions;
    try { sessions = await get('/auth/sessions'); } catch (e) { mount(el, errorState(e)); el.querySelector('[data-retry]')?.addEventListener('click', load); return; }
    const e = me.employee;
    mount(el, h`<div class="page-head"><div><h1>My profile & security</h1><p class="desc">Your contact details, appearance, password and signed-in devices.</p></div><div class="page-actions"><button class="btn primary" type="button" data-edit-profile>${ic('edit')} Edit profile</button></div></div>
      <div class="grid g-2">
        <div class="stack gap-16">
          <div class="card"><div class="card-body row gap-16">${avatar(e?.full_name || me.user.email, e?.photo_url, 'lg')}<div><h2>${e?.full_name || me.user.email}</h2><div class="muted small">${e?.designation || ''}${e?.department_name ? ` · ${[e.department_name, ...(e.extra_department_names || [])].join(' + ')}` : ''}</div><div class="row mt-8"><span class="badge accent plain">${me.user.roleLabel}</span><span class="xs muted">${me.user.email}</span></div>${e ? h`<div class="mt-8"><button class="btn sm" type="button" data-upload-photo>${ic('upload')} Change photo</button></div>` : ''}</div></div></div>
          ${e ? h`<form class="card" data-profile novalidate><div class="card-head"><h2>Edit profile</h2></div><div class="card-body form-grid">
            ${photoField(e.full_name, e.photo_url)}
            <div class="field full"><label for="p_name">Your name</label><input class="input" id="p_name" name="full_name" value="${e.full_name || ''}" maxlength="120" required><span class="hint">Shown at the top of your dashboard and to your team.</span></div>
            <div class="field"><label for="p_phone">Phone</label><input class="input" id="p_phone" name="phone" value="${e.phone || ''}"></div>
            <div class="field full"><span class="hint">Department, designation and other employment details are managed by your administrator.</span></div>
            <div class="full row" style="justify-content:flex-end"><button class="btn primary" type="submit">Save</button></div></div></form>`
          : h`<div class="card" data-profile-missing><div class="card-head"><h2>Edit profile</h2></div><div class="card-body"><p>Your login isn’t linked to an employee record yet, so there is no name or photo to edit.</p><p class="muted small mt-8">${me.user.role === 'super_admin' ? 'Add yourself in Employees, then open your login in User Management and choose that record under Employee.' : 'Ask your administrator to link your login to your employee record.'}</p></div></div>`}
          <div class="card"><div class="card-head"><h2>Appearance</h2></div><div class="card-body"><div class="seg">${[['light', 'sun', 'Light'], ['dark', 'moon', 'Dark'], ['system', 'monitor', 'System']].map(([k, i, l]) => h`<button data-theme="${k}" class="${(me.user.theme || 'system') === k ? 'on' : ''}">${ic(i)} ${l}</button>`)}</div></div></div>
        </div>
        <div class="stack gap-16">
          <form class="card" data-pw novalidate><div class="card-head"><h2>Change password</h2></div><div class="card-body stack">
            <div class="field"><label for="c_cur">Current password</label><input class="input" id="c_cur" name="current" type="password" autocomplete="current-password" required></div>
            <div class="field"><label for="c_new">New password</label><input class="input" id="c_new" name="password" type="password" autocomplete="new-password" required><span class="hint">At least 10 characters with letters and numbers. Other devices will be signed out.</span></div>
            <div class="field"><label for="c_new2">Confirm new password</label><input class="input" id="c_new2" name="confirm" type="password" autocomplete="new-password" required></div>
            <div class="row" style="justify-content:flex-end"><button class="btn primary" type="submit">Update password</button></div></div></form>
          <form class="card" data-email novalidate><div class="card-head"><h2>Change sign-in email</h2></div><div class="card-body stack">
            <div class="field"><label for="m_new">New email</label><input class="input" id="m_new" name="email" type="email" autocomplete="email" required placeholder="${me.user.email}"><span class="hint">You will use this email to sign in from now on.</span></div>
            <div class="field"><label for="m_cur">Current password</label><input class="input" id="m_cur" name="current" type="password" autocomplete="current-password" required></div>
            <div class="row" style="justify-content:flex-end"><button class="btn primary" type="submit">Update email</button></div></div></form>
          <div class="card"><div class="card-head"><div><h2>Signed-in devices</h2><div class="sub">Sessions expire automatically after inactivity</div></div>${sessions.length > 1 ? h`<button class="btn sm" data-others>Sign out others</button>` : ''}</div><div class="card-body flush"><div class="list">
            ${sessions.map(s => h`<div class="list-item"><span class="kind-ico">${ic(/Phone/.test(device(s.user_agent)) ? 'phone' : 'monitor')}</span><div class="grow" style="min-width:0"><div class="main-t">${device(s.user_agent)} ${s.current ? h`<span class="badge good plain">This device</span>` : ''}</div><div class="meta">${s.ip || ''} · active ${fmt.ago(s.last_seen_at)} · signed in ${fmt.date(s.created_at)}</div></div>${s.current ? '' : h`<button class="btn sm ghost" data-revoke="${s.id}">Sign out</button>`}</div>`)}
          </div></div></div>
        </div>
      </div>`);
  }
  const showEditor = () => {
    const card = $('form[data-profile], [data-profile-missing]', el);
    if (!card) return;
    card.style.scrollMarginTop = '80px'; // clear of the fixed top bar
    card.scrollIntoView({ block: 'start' });
  };
  on(el, 'click', '[data-edit-profile]', showEditor);
  on(el, 'submit', '[data-profile]', async (e, f) => {
    e.preventDefault();
    if (!f.full_name.value.trim()) return toast('Please enter your name', 'bad');
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const photo = await readPhotoField(f);
      const r = await patch('/auth/profile', { full_name: f.full_name.value.trim(), phone: f.phone.value || null, ...('url' in photo ? { photo_url: photo.url } : {}) });
      if (photo.blob) r.employee.photo_url = (await uploadPhotoBlob(me.employee.id, photo.blob)).photo_url;
      Object.assign(me, r); toast('Profile saved'); await refreshMe(); load();
    } catch (err) { toastError(err); }
    finally { btn.disabled = false; }
  });
  on(el, 'click', '[data-upload-photo]', async () => {
    if (!me.employee) return;
    if (await changePhoto(me.employee, { own: true })) { Object.assign(me, await get('/auth/me')); await refreshMe(); load(); }
  });
  on(el, 'submit', '[data-pw]', async (e, f) => {
    e.preventDefault();
    if (f.password.value !== f.confirm.value) return toast('The new passwords don’t match', 'bad');
    try { await post('/auth/change-password', { current: f.current.value, password: f.password.value }); toast('Password updated'); f.reset(); load(); }
    catch (err) { toastError(err); }
  });
  on(el, 'submit', '[data-email]', async (e, f) => {
    e.preventDefault();
    try { const r = await post('/auth/change-email', { email: f.email.value.trim(), current: f.current.value }); Object.assign(me, r); toast('Email updated'); await refreshMe(); load(); }
    catch (err) { toastError(err); }
  });
  on(el, 'click', '[data-theme]', async (e, b) => {
    const t = b.dataset.theme;
    try { localStorage.setItem('opsdesk.theme', t); } catch { /* ignore */ }
    const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    me.user.theme = t;
    $$('[data-theme]', el).forEach(x => x.classList.toggle('on', x === b));
    patch('/auth/profile', { theme: t }).catch(() => {});
  });
  on(el, 'click', '[data-revoke]', async (e, b) => { try { await del(`/auth/sessions/${b.dataset.revoke}`); toast('Device signed out'); load(); } catch (err) { toastError(err); } });
  on(el, 'click', '[data-others]', async () => { if (await confirmDialog({ title: 'Sign out all other devices?', confirm: 'Sign out others' })) { try { await post('/auth/sessions/revoke-others'); toast('Other devices signed out'); load(); } catch (err) { toastError(err); } } });
  await load();
  if (query?.get('edit')) showEditor();
}
