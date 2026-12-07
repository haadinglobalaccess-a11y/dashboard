import { post } from '../api.js';
import { h, ic, mount, $, toast } from '../ui.js';

const SERVICES = ['Meta Ads', 'Google Ads', 'TikTok Ads', 'SEO', 'Social Media', 'YouTube', 'Web Development', 'Shopify', 'Branding & Design', 'AI Automation', 'Content Writing'];

function layout(form) {
  return h`<div class="auth">
    <section class="auth-form">
    <div class="auth-mhero">
      <div class="brand" style="padding:0"><div class="brand-mark" style="width:42px;height:42px"><img src="/img/logo.png" alt=""></div><div class="brand-text"><div class="brand-name">Haadin<span class="g">Global</span></div><div class="brand-sub">Digital Agency · Operations</div></div></div>
      <div class="eyebrow">Team workspace</div>
      <h2>Grow your business <em>online</em> — together.</h2>
      <div class="chips">${SERVICES.slice(0, 4).map(x => h`<span>${x}</span>`)}<span>+${SERVICES.length - 4} more</span></div>
    </div>
    <div class="inner">
      <div class="brand" style="padding:0"><div class="brand-mark" style="width:40px;height:40px"><img src="/img/logo.png" alt="HaadinGlobal logo"></div><div class="brand-text"><div class="brand-name">Haadin<span class="g">Global</span></div><div class="brand-sub">Digital Agency · Operations</div></div></div>
      ${form}
      <div class="auth-foot"><span>© ${new Date().getFullYear()} HaadinGlobal · Sahiwal, Pakistan</span><a href="https://www.haadinglobal.com/" target="_blank" rel="noopener noreferrer">haadinglobal.com</a></div>
    </div></section>
    <aside class="auth-side" aria-hidden="true">
      <div>
        <div class="eyebrow">HaadinGlobal team workspace</div>
        <h2>Grow your business <em>online</em> — together.</h2>
        <p>Pakistan’s results-driven digital marketing agency. One workspace to plan campaigns, produce videos and designs, get approvals, log daily work and track attendance for every client we grow.</p>
        <div class="auth-stats"><div><b>12+</b><span>Services delivered</span></div><div><b>6</b><span>Countries served</span></div><div><b>2025</b><span>Established</span></div></div>
        <div class="auth-points" style="margin-top:28px">
          <div>${ic('circleCheck')}<span>Approval workflows for videos & designs with full revision history</span></div>
          <div>${ic('shield')}<span>Role-based access — everyone sees only what they should</span></div>
          <div>${ic('chart')}<span>Live dashboards from real records, exportable to Excel</span></div>
        </div>
      </div>
      <div class="mock">
        <div class="mock-title">What we deliver</div>
        <div class="services">${SERVICES.map(x => h`<span>${x}</span>`)}</div>
        <div class="contact"><span>${ic('mapPin')} Canal View Town, Sahiwal, Punjab, Pakistan</span><span>${ic('phone')} +92 305 4782677</span><span>${ic('external')} <a href="https://www.haadinglobal.com/" target="_blank" rel="noopener noreferrer">haadinglobal.com</a></span></div>
      </div>
    </aside>
  </div>`;
}

const errBox = (msg) => h`<div class="notice bad mt-16">${ic('alert')}<span>${msg}</span></div>`;

export function login({ root, query, onSignedIn }) {
  mount(root, layout(h`
    <h1>Sign in</h1><p class="muted">Welcome back to HaadinGlobal. Use your work email.</p>
    <div data-err></div>
    <form class="stack mt-24" novalidate>
      <div class="field"><label for="email">Email</label><input class="input" id="email" name="email" type="email" autocomplete="username" required autofocus></div>
      <div class="field"><div class="row between"><label for="password">Password</label><a href="/forgot-password" class="small" data-link>Forgot password?</a></div>
        <input class="input" id="password" name="password" type="password" autocomplete="current-password" required></div>
      <button class="btn primary lg block mt-8" type="submit">Sign in</button>
    </form>`));
  const form = $('form', root);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true; btn.innerHTML = String(h`<span class="spinner"></span> Signing in…`);
    try {
      await post('/auth/login', { email: form.email.value.trim(), password: form.password.value });
      const next = query.get('next');
      await onSignedIn(next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
    } catch (err) {
      mount($('[data-err]', root), errBox(err.message));
      btn.disabled = false; btn.textContent = 'Sign in';
      form.password.select();
    }
  };
}

export function forgot({ root }) {
  mount(root, layout(h`
    <h1>Reset your password</h1><p class="muted">Enter your work email and we’ll send a reset link.</p>
    <div data-msg></div>
    <form class="stack mt-24" novalidate>
      <div class="field"><label for="email">Email</label><input class="input" id="email" name="email" type="email" autocomplete="username" required autofocus></div>
      <button class="btn primary lg block" type="submit">Send reset link</button>
      <a href="/login" class="small" data-link>${ic('chevronLeft')} Back to sign in</a>
    </form>`));
  const form = $('form', root);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const r = await post('/auth/forgot', { email: form.email.value.trim() });
      mount($('[data-msg]', root), h`<div class="notice good mt-16">${ic('circleCheck')}<span>${r.message}</span></div>`);
    } catch (err) { mount($('[data-msg]', root), errBox(err.message)); }
    btn.disabled = false;
  };
}

export function reset({ root, query, navigate }) {
  const token = query.get('token') || '';
  mount(root, layout(h`
    <h1>Choose a new password</h1><p class="muted">At least 10 characters, with letters and numbers.</p>
    <div data-msg></div>
    <form class="stack mt-24" novalidate>
      <div class="field"><label for="pw">New password</label><input class="input" id="pw" name="password" type="password" autocomplete="new-password" required autofocus></div>
      <div class="field"><label for="pw2">Confirm password</label><input class="input" id="pw2" name="confirm" type="password" autocomplete="new-password" required></div>
      <button class="btn primary lg block" type="submit">Set password</button>
    </form>`));
  const form = $('form', root);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (form.password.value !== form.confirm.value) return mount($('[data-msg]', root), errBox('The passwords don’t match.'));
    try {
      await post('/auth/reset', { token, password: form.password.value });
      toast('Password updated. Please sign in.');
      navigate('/login', { replace: true });
    } catch (err) { mount($('[data-msg]', root), errBox(err.message)); }
  };
}

export function forceChange({ root, me, done, signOut }) {
  mount(root, layout(h`
    <h1>Set your own password</h1><p class="muted">Hi ${me.employee?.full_name || me.user.email} — your account was created with a temporary password. Choose a new one to continue.</p>
    <div data-msg></div>
    <form class="stack mt-24" novalidate>
      <div class="field"><label for="cur">Temporary password</label><input class="input" id="cur" name="current" type="password" autocomplete="current-password" required autofocus></div>
      <div class="field"><label for="pw">New password</label><input class="input" id="pw" name="password" type="password" autocomplete="new-password" required><span class="hint">At least 10 characters, letters and numbers.</span></div>
      <div class="field"><label for="pw2">Confirm new password</label><input class="input" id="pw2" name="confirm" type="password" autocomplete="new-password" required></div>
      <button class="btn primary lg block" type="submit">Save and continue</button>
      <button class="btn ghost" type="button" data-out>Sign out</button>
    </form>`));
  const form = $('form', root);
  $('[data-out]', root).onclick = signOut;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (form.password.value !== form.confirm.value) return mount($('[data-msg]', root), errBox('The new passwords don’t match.'));
    try { await post('/auth/change-password', { current: form.current.value, password: form.password.value }); toast('Password updated'); await done(); }
    catch (err) { mount($('[data-msg]', root), errBox(err.message)); }
  };
}
