// UI toolkit: safe HTML templating, formatting, components, overlays, forms, data tables.
import { icon } from './icons.js';
import { ApiError, get } from './api.js';

// ---------- Safe templating (escapes everything unless wrapped in raw()) ----------
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);
export const raw = (s) => new Safe(String(s ?? ''));
function part(v) {
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  if (v === null || v === undefined || v === false) return '';
  return esc(v);
}
export function h(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += part(vals[i]) + strings[i + 1];
  return new Safe(out);
}
export const ic = (name, cls) => raw(icon(name, cls));
export function mount(el, content) { el.innerHTML = String(content); return el; }
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function on(root, event, selector, fn) {
  root.addEventListener(event, (e) => {
    const t = e.target.closest(selector);
    if (t && root.contains(t)) fn(e, t);
  });
}
/** Only http(s) URLs are ever placed in href/src. */
export const safeUrl = (u) => { try { const x = new URL(u, location.origin); return ['http:', 'https:'].includes(x.protocol) ? x.href : '#'; } catch { return '#'; } };

// ---------- Formatting ----------
const parseDate = (d) => (d ? new Date(d.length === 10 ? d + 'T00:00:00' : d.replace(' ', 'T') + (d.includes('Z') || d.length === 10 ? '' : 'Z')) : null);
export const fmt = {
  date(d) { const x = parseDate(d); return x ? x.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: x.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }) : '—'; },
  dateLong(d) { const x = parseDate(d); return x ? x.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '—'; },
  datetime(d) { const x = parseDate(d); return x ? x.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—'; },
  ago(d) {
    const x = parseDate(d); if (!x) return '—';
    const s = (Date.now() - x.getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
    return fmt.date(d);
  },
  due(d) {
    if (!d) return '—';
    const days = Math.round((parseDate(d) - parseDate(todayIso())) / 864e5);
    if (days === 0) return 'Today';
    if (days === 1) return 'Tomorrow';
    if (days === -1) return 'Yesterday';
    if (days < 0) return `${-days}d overdue`;
    if (days < 7) return `In ${days}d`;
    return fmt.date(d);
  },
  num: (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString()),
  money: (n, cur) => (n === null || n === undefined || n === '' ? '—' : `${cur || ''} ${Number(n).toLocaleString(undefined, { maximumFractionDigits: 0 })}`.trim()),
  pct: (n) => (n === null || n === undefined ? '—' : `${n}%`),
  hours: (n) => (n === null || n === undefined ? '—' : `${Math.round(n * 10) / 10}h`),
  mins: (m) => (m === null || m === undefined ? '—' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`),
  bytes: (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`),
  label: (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase())
};
export function todayIso() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
export function addDaysIso(iso, n) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
export const isOverdue = (deadline, done) => !!deadline && !done && deadline < todayIso();

// ---------- Status vocabularies ----------
export const STATUS = {
  task: { not_started: ['Not started', ''], in_progress: ['In progress', 'info'], under_review: ['Under review', 'violet'], completed: ['Completed', 'good'], on_hold: ['On hold', 'warn'], blocked: ['Blocked', 'bad'], overdue: ['Overdue', 'bad'] },
  project: { planning: ['Planning', ''], active: ['Active', 'info'], on_hold: ['On hold', 'warn'], completed: ['Completed', 'good'], cancelled: ['Cancelled', ''] },
  client: { lead: ['Lead', 'violet'], active: ['Active', 'good'], paused: ['Paused', 'warn'], former: ['Former', ''] },
  production: { not_started: ['Not started', ''], editing: ['Editing', 'info'], internal_review: ['Internal review', 'violet'], submitted_for_approval: ['Submitted for approval', 'accent'], revision_required: ['Revision required', 'warn'], approved: ['Approved', 'good'], delivered: ['Delivered', 'good'] },
  designProduction: { not_started: ['Not started', ''], editing: ['Designing', 'info'], internal_review: ['Internal review', 'violet'], submitted_for_approval: ['Submitted for approval', 'accent'], revision_required: ['Revision required', 'warn'], approved: ['Approved', 'good'], delivered: ['Delivered', 'good'] },
  approval: { not_submitted: ['Not submitted', ''], pending: ['Pending review', 'accent'], approved: ['Approved', 'good'], changes_requested: ['Changes requested', 'warn'] },
  report: { pending: ['Pending review', 'accent'], approved: ['Approved', 'good'], revision_required: ['Revision required', 'warn'] },
  trip: { scheduled: ['Scheduled', 'info'], in_progress: ['On the road', 'violet'], completed: ['Completed', 'good'], cancelled: ['Cancelled', ''] },
  attendance: { present: ['Present', 'good'], late: ['Late', 'warn'], half_day: ['Half day', 'info'], absent: ['Absent', 'bad'], on_leave: ['On leave', 'violet'], weekend: ['Weekend', ''], not_checked_in: ['Not checked in', ''], future: ['—', ''] },
  leave: { pending: ['Pending', 'accent'], approved: ['Approved', 'good'], rejected: ['Rejected', 'bad'], cancelled: ['Cancelled', ''] },
  employee: { active: ['Active', 'good'], on_leave: ['On leave', 'violet'], inactive: ['Inactive', ''] },
  user: { active: ['Active', 'good'], disabled: ['Disabled', ''] },
  vehicle: { active: ['Active', 'good'], maintenance: ['Maintenance', 'warn'], retired: ['Retired', ''] }
};
export const options = (map) => Object.entries(map).filter(([k]) => k !== 'overdue' && k !== 'future').map(([value, [label]]) => ({ value, label }));
export function badge(kind, value) {
  const m = STATUS[kind]?.[value];
  return h`<span class="badge ${m?.[1] || ''}">${m?.[0] || fmt.label(value)}</span>`;
}
export const PRIORITY = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' };
export const prio = (p) => h`<span class="prio ${p}"><i><b></b><b></b><b></b></i>${PRIORITY[p] || p}</span>`;

// ---------- Components ----------
const AV_COLORS = ['#3657d6', '#0e7a6e', '#a14d00', '#7b3fbf', '#1d6fb8', '#b03a62', '#4d6b14', '#8a5a00'];
export function initials(name = '') { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?'; }
export function avatar(name, url, size = '') {
  const color = AV_COLORS[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % AV_COLORS.length];
  if (url) return h`<span class="avatar ${size}" title="${name}"><img src="${safeUrl(url)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`;
  return h`<span class="avatar ${size}" style="background:${raw(color)}" title="${name}">${initials(name)}</span>`;
}
// A photo that can't be loaded (dead or private link) falls back to the person's initials.
document.addEventListener('error', (e) => {
  const box = e.target.tagName === 'IMG' && e.target.closest('.avatar');
  if (!box) return;
  const tmp = document.createElement('div');
  mount(tmp, avatar(box.title, null));
  box.style.background = tmp.firstElementChild.style.background;
  box.textContent = tmp.textContent;
}, true);
export function person(name, url, { href, sub, size = 'sm' } = {}) {
  if (!name) return h`<span class="muted">Unassigned</span>`;
  const inner = h`${avatar(name, url, size)}<span class="grow" style="min-width:0"><span class="name truncate" style="display:block">${name}</span>${sub ? h`<span class="xs muted truncate" style="display:block">${sub}</span>` : ''}</span>`;
  return href ? h`<a class="person" href="${href}" data-link>${inner}</a>` : h`<span class="person">${inner}</span>`;
}
export const avatars = (people = [], max = 4) => h`<span class="avatars">${people.slice(0, max).map(p => avatar(p.full_name || p.name, p.photo_url, 'sm'))}${people.length > max ? h`<span class="avatar sm" style="background:var(--ink-4)">+${people.length - max}</span>` : ''}</span>`;
export function progress(p, { tone, label = true } = {}) {
  const v = Math.max(0, Math.min(100, Number(p) || 0));
  const t = tone || (v >= 100 ? 'good' : '');
  return h`<div class="progress-row"><div class="progress ${t} grow" role="progressbar" aria-valuenow="${v}" aria-valuemin="0" aria-valuemax="100"><span style="width:${v}%"></span></div>${label ? h`<span class="pct">${v}%</span>` : ''}</div>`;
}
export function empty(title, text = '', { iconName = 'folder', action = '', small = false } = {}) {
  return h`<div class="empty ${small ? 'sm' : ''}"><div class="ico">${ic(iconName)}</div><h3>${title}</h3>${text ? h`<p class="small">${text}</p>` : ''}${action ? h`<div class="mt-8">${action}</div>` : ''}</div>`;
}
export function errorState(err, retry = true) {
  return h`<div class="empty"><div class="ico" style="color:var(--bad);background:var(--bad-soft)">${ic('alert')}</div><h3>Couldn’t load this</h3><p class="small">${err?.message || 'Something went wrong.'}</p>${retry ? h`<button class="btn sm mt-8" data-retry>${ic('refresh')} Try again</button>` : ''}</div>`;
}
export function skeleton(rows = 6) {
  return h`<div class="card"><div class="card-body stack">${Array.from({ length: rows }, (_, i) => h`<div class="row gap-12"><div class="skel" style="width:28px;height:28px;border-radius:99px"></div><div class="grow stack gap-4"><div class="skel" style="height:11px;width:${30 + ((i * 37) % 50)}%"></div><div class="skel" style="height:9px;width:${15 + ((i * 23) % 30)}%"></div></div><div class="skel" style="height:22px;width:76px;border-radius:99px"></div></div>`)}</div></div>`;
}
export function kpiSkeleton(n = 4) { return h`<div class="kpis">${Array.from({ length: n }, () => h`<div class="card kpi"><div class="skel" style="height:11px;width:60%"></div><div class="skel" style="height:24px;width:40%"></div></div>`)}</div>`; }
export function kpi({ label, value, iconName, foot, href, alert, suffix, tone = '', meter = null }) {
  const num = typeof value === 'number' && Number.isFinite(value) ? h`<span data-num="${value}">${value}</span>` : value;
  const bar = meter === null || meter === undefined ? '' : h`<div class="kpi-meter" title="${Math.round(meter)}%"><span style="width:${Math.max(0, Math.min(100, Math.round(meter)))}%"></span></div>`;
  const body = h`<div class="kpi-top"><div class="kpi-label">${label}</div>${iconName ? h`<span class="kpi-ico">${ic(iconName)}</span>` : ''}</div><div class="kpi-value">${num}${suffix ? h` <small>${suffix}</small>` : ''}</div>${bar}${foot ? h`<div class="kpi-foot">${foot}</div>` : ''}`;
  const cls = `card kpi ${alert ? 'alert' : ''} ${tone ? `tone-${tone}` : ''}`;
  return href ? h`<a class="${cls}" href="${href}" data-link>${body}</a>` : h`<div class="${cls}">${body}</div>`;
}
/** Animate every [data-num] inside root from 0 to its value (once; skipped when motion is reduced). */
export function countUp(root, ms = 900) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.querySelectorAll('[data-num]').forEach((el) => {
    const end = Number(el.dataset.num); if (!end || !Number.isFinite(end)) return;
    const t0 = performance.now(), dec = String(el.dataset.num).includes('.') ? 1 : 0;
    const step = (t) => { const p = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3); el.textContent = (end * e).toFixed(dec); if (p < 1) requestAnimationFrame(step); };
    el.textContent = '0'; requestAnimationFrame(step);
  });
}
export function pageHead(title, desc, actions = '') {
  return h`<div class="page-head"><div><h1>${title}</h1>${desc ? h`<p class="desc">${desc}</p>` : ''}</div><div class="page-actions">${actions}</div></div>`;
}
export function linkOut(url, label) {
  if (!url) return h`<span class="muted">—</span>`;
  let host = '';
  try { host = new URL(url).hostname.replace('www.', ''); } catch { /* ignore */ }
  const isDrive = host.includes('google.com');
  return h`<a href="${safeUrl(url)}" target="_blank" rel="noopener noreferrer" class="row gap-4" style="display:inline-flex;max-width:100%">${ic(isDrive ? 'drive' : 'link')}<span class="truncate">${label || host || url}</span>${ic('external', 'xs')}</a>`;
}

// ---------- Toasts ----------
export function toast(message, type = 'good') {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = String(h`${ic(type === 'bad' ? 'alert' : type === 'info' ? 'info' : 'circleCheck')}<span>${message}</span>`);
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 300); }, type === 'bad' ? 5200 : 3200);
}
export const toastError = (e) => toast(e?.message || 'Something went wrong', 'bad');

// ---------- Overlays ----------
let overlayStack = [];
function openOverlay(inner, { onClose, className = '' } = {}) {
  const ov = document.createElement('div');
  ov.className = 'overlay ' + className;
  ov.innerHTML = String(inner);
  document.body.appendChild(ov);
  const prevFocus = document.activeElement;
  const close = () => {
    ov.remove();
    overlayStack = overlayStack.filter(o => o !== entry);
    document.removeEventListener('keydown', key);
    onClose?.();
    prevFocus?.focus?.();
  };
  const key = (e) => {
    if (overlayStack[overlayStack.length - 1] !== entry) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') { // keep focus inside the dialog
      const f = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', ov).filter(x => !x.disabled && x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  };
  const entry = { ov, close };
  overlayStack.push(entry);
  document.addEventListener('keydown', key);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  setTimeout(() => (ov.querySelector('[autofocus]') || ov.querySelector('input:not([type=hidden]), textarea, select, button'))?.focus(), 30);
  return entry;
}
export const closeAllOverlays = () => [...overlayStack].forEach(o => o.close());

export function confirmDialog({ title, body = '', confirm = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const o = openOverlay(h`<div class="modal" role="alertdialog" aria-modal="true" aria-label="${title}"><div class="modal-body"><h2>${title}</h2>${body ? h`<p class="muted mt-8">${body}</p>` : ''}</div>
      <div class="modal-foot"><button class="btn" data-no>Cancel</button><button class="btn ${danger ? 'danger solid' : 'primary'}" data-yes autofocus>${confirm}</button></div></div>`,
    { onClose: () => { if (!done) resolve(false); } });
    o.ov.querySelector('[data-no]').onclick = () => o.close();
    o.ov.querySelector('[data-yes]').onclick = () => { done = true; resolve(true); o.close(); };
  });
}

/** Small modal with fields; resolves with values or null. */
export function promptDialog({ title, text = '', fields, confirm = 'Save', danger = false, onSubmit }) {
  return new Promise((resolve) => {
    let done = false;
    const o = openOverlay(h`<div class="modal" role="dialog" aria-modal="true" aria-label="${title}"><form novalidate><div class="modal-body"><h2>${title}</h2>${text ? h`<p class="muted small mt-4">${text}</p>` : ''}
      <div class="form-error hidden mt-12"></div><div class="stack mt-16">${fields.map(f => fieldHtml(f, f.value))}</div></div>
      <div class="modal-foot"><button type="button" class="btn" data-no>Cancel</button><button class="btn ${danger ? 'danger solid' : 'primary'}" type="submit">${confirm}</button></div></form></div>`,
    { onClose: () => { if (!done) resolve(null); } });
    const form = o.ov.querySelector('form');
    o.ov.querySelector('[data-no]').onclick = () => o.close();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const values = readForm(form, fields);
      const btn = form.querySelector('[type=submit]');
      if (onSubmit) {
        btn.disabled = true;
        try { const r = await onSubmit(values); done = true; resolve(r ?? values); o.close(); }
        catch (err) { showFormErrors(form, err); }
        finally { btn.disabled = false; }
      } else { done = true; resolve(values); o.close(); }
    };
  });
}

// ---------- Forms ----------
function fieldHtml(f, value) {
  const id = `f_${f.name}_${Math.random().toString(36).slice(2, 7)}`;
  const req = f.required ? h`<span class="req">*</span>` : '';
  const label = h`<label for="${id}">${f.label}${req}</label>`;
  const v = value ?? f.default ?? '';
  let control;
  switch (f.type) {
    case 'textarea': control = h`<textarea class="input" id="${id}" name="${f.name}" rows="${f.rows || 4}" placeholder="${f.placeholder || ''}" ${f.required ? raw('required') : ''}>${v}</textarea>`; break;
    case 'select': {
      const opts = typeof f.options === 'function' ? f.options() : f.options || [];
      control = h`<select class="select" id="${id}" name="${f.name}">${f.required && v !== '' ? '' : h`<option value="">${f.placeholder || '—'}</option>`}${opts.map(o => h`<option value="${o.value}" ${String(o.value) === String(v) ? raw('selected') : ''}>${o.label}</option>`)}</select>`;
      break;
    }
    case 'multi': {
      const opts = typeof f.options === 'function' ? f.options() : f.options || [];
      const sel = new Set((v || []).map(String));
      let lastGroup = null;
      control = h`<div class="multi" id="${id}" data-multi="${f.name}">${opts.length ? opts.map(o => {
        const g = o.group && o.group !== lastGroup ? h`<div class="grp">${o.group}</div>` : '';
        lastGroup = o.group;
        return h`${g}<label><input type="checkbox" value="${o.value}" ${sel.has(String(o.value)) ? raw('checked') : ''}> ${o.label}</label>`;
      }) : h`<div class="muted small" style="padding:6px">No options available</div>`}</div>`;
      break;
    }
    case 'custom': return f.html; // the caller reads its value from the form itself
    case 'checkbox': return h`<div class="field ${f.full ? 'full' : ''}"><label class="row" style="font-weight:500;color:var(--ink)"><input type="checkbox" name="${f.name}" ${v ? raw('checked') : ''}> ${f.label}</label>${f.hint ? h`<span class="hint">${f.hint}</span>` : ''}</div>`;
    default:
      control = h`<input class="input" id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${v}" placeholder="${f.placeholder || ''}" ${f.min !== undefined ? raw(`min="${esc(f.min)}"`) : ''} ${f.max !== undefined ? raw(`max="${esc(f.max)}"`) : ''} ${f.step ? raw(`step="${esc(f.step)}"`) : ''} ${f.autocomplete ? raw(`autocomplete="${esc(f.autocomplete)}"`) : ''}>`;
  }
  return h`<div class="field ${f.full || ['textarea', 'multi'].includes(f.type) ? 'full' : ''}" data-field="${f.name}">${label}${control}${f.hint ? h`<span class="hint">${f.hint}</span>` : ''}<span class="err hidden"></span></div>`;
}

export function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    if (f.type === 'multi') { out[f.name] = $$(`[data-multi="${f.name}"] input:checked`, form).map(i => Number(i.value)); continue; }
    const el = form.elements[f.name];
    if (!el) continue;
    if (f.type === 'checkbox') { out[f.name] = el.checked; continue; }
    let v = el.value;
    if (f.type === 'number') v = v === '' ? null : Number(v);
    else if (f.type === 'select' && f.numeric !== false && v !== '' && /^\d+$/.test(v) && f.name.endsWith('_id')) v = Number(v);
    else if (v === '') v = null;
    out[f.name] = v;
  }
  return out;
}

function showFormErrors(form, err) {
  $$('.field', form).forEach(f => { f.classList.remove('has-err'); f.querySelector('.err')?.classList.add('hidden'); });
  const box = form.querySelector('.form-error');
  let shown = false;
  if (err instanceof ApiError && err.details && typeof err.details === 'object') {
    for (const [k, msg] of Object.entries(err.details)) {
      const f = form.querySelector(`[data-field="${k}"]`);
      if (f) { f.classList.add('has-err'); const e = f.querySelector('.err'); e.textContent = msg; e.classList.remove('hidden'); shown = true; }
    }
  }
  if (box) {
    box.className = 'form-error notice bad';
    box.innerHTML = String(h`${ic('alert')}<span>${err?.message || 'Please check the form.'}</span>`);
  } else if (!shown) toastError(err);
}

/**
 * Side drawer with a generated form. `onSubmit(values)` should return a promise;
 * API validation errors are shown next to the right fields.
 */
export function formDrawer({ title, subtitle = '', fields, values = {}, submitLabel = 'Save', onSubmit, extra = '' }) {
  return new Promise((resolve) => {
    let done = false;
    const o = openOverlay(h`<aside class="drawer" role="dialog" aria-modal="true" aria-label="${title}"><form novalidate style="display:contents">
      <div class="drawer-head"><div><h2>${title}</h2>${subtitle ? h`<div class="small muted">${subtitle}</div>` : ''}</div><button type="button" class="icon-btn" data-close aria-label="Close">${ic('x')}</button></div>
      <div class="drawer-body"><div class="form-error hidden"></div>${extra}<div class="form-grid">${fields.filter(f => !f.hidden).map(f => fieldHtml(f, values[f.name]))}</div></div>
      <div class="drawer-foot"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">${submitLabel}</button></div></form></aside>`,
    { onClose: () => { if (!done) resolve(null); } });
    const form = o.ov.querySelector('form');
    $$('[data-close]', o.ov).forEach(b => { b.onclick = () => o.close(); });
    fields.forEach(f => { if (f.onChange) form.elements[f.name]?.addEventListener('change', (e) => f.onChange(e.target.value, form)); });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const vals = readForm(form, fields.filter(f => !f.hidden));
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      btn.innerHTML = String(h`<span class="spinner"></span> Saving…`);
      try {
        const result = await onSubmit(vals, form);
        done = true;
        resolve(result ?? true);
        o.close();
      } catch (err) {
        showFormErrors(form, err);
        form.querySelector('.drawer-body').scrollTop = 0;
      } finally {
        btn.disabled = false;
        btn.textContent = submitLabel;
      }
    };
  });
}

export function openDrawer(content, { title, onClose } = {}) {
  const o = openOverlay(h`<aside class="drawer" role="dialog" aria-modal="true" aria-label="${title || 'Details'}">${content}</aside>`, { onClose });
  $$('[data-close]', o.ov).forEach(b => { b.onclick = () => o.close(); });
  return o;
}
export const openRawOverlay = openOverlay;

// ---------- Menus ----------
export function popMenu(anchor, items) {
  document.querySelectorAll('.menu').forEach(m => m.remove());
  const m = document.createElement('div');
  m.className = 'menu';
  m.setAttribute('role', 'menu');
  m.innerHTML = String(h`${items.map((it, i) => it === '-' ? h`<div class="menu-sep"></div>` : it.head ? h`<div class="menu-head">${it.head}</div>` : h`<button class="menu-item" role="menuitem" data-i="${i}">${it.icon ? ic(it.icon) : ''}<span>${it.label}</span></button>`)}`);
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  const w = m.offsetWidth;
  m.style.top = `${Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 6)}px`;
  m.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w))}px`;
  const close = () => { m.remove(); document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', key); };
  const outside = (e) => { if (!m.contains(e.target) && e.target !== anchor) close(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  setTimeout(() => { document.addEventListener('mousedown', outside); document.addEventListener('keydown', key); }, 0);
  m.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) { close(); items[+b.dataset.i].onClick?.(); } });
  m.querySelector('.menu-item')?.focus();
}

// ---------- Tooltip ----------
const tipEl = () => document.getElementById('tooltip');
export function showTip(x, y, content) {
  const t = tipEl();
  t.innerHTML = String(content);
  t.classList.add('on');
  const w = t.offsetWidth, hh = t.offsetHeight;
  t.style.left = `${Math.min(window.innerWidth - w - 8, Math.max(8, x + 14))}px`;
  t.style.top = `${Math.max(8, y - hh - 12)}px`;
}
export const hideTip = () => tipEl().classList.remove('on');

// ---------- Shared lookup cache (dropdown options) ----------
let lookupCache = null, lookupAt = 0;
export async function lookup(force = false) {
  if (!force && lookupCache && Date.now() - lookupAt < 30000) return lookupCache;
  lookupCache = await get('/lookup');
  lookupAt = Date.now();
  return lookupCache;
}
export const invalidateLookup = () => { lookupCache = null; };
export const opt = (rows, label = 'name') => (rows || []).map(r => ({ value: r.id, label: r[label] }));
export const empOptions = (rows) => (rows || []).map(r => ({ value: r.id, label: r.name, group: r.department }));

// ---------- Data table with toolbar, sorting, pagination, selection ----------
/**
 * dataTable(el, {
 *   endpoint, query (fixed params), columns: [{key,label,sort,render,cls,hideSm}], filters: [{name,label,options|type}],
 *   searchPlaceholder, rowHref(row), onRow(row), emptyTitle, emptyText, emptyAction, pageSize, bulk: [{label, run(ids)}], toolbarExtra
 * })
 */
export function dataTable(el, cfg) {
  const state = { page: 1, sort: cfg.defaultSort || '', dir: cfg.defaultDir || 'asc', q: '', filters: { ...(cfg.initialFilters || {}) }, selected: new Set(), rows: [], data: null };
  const pageSize = cfg.pageSize || 25;
  el.innerHTML = String(h`
    <div class="toolbar">
      ${cfg.search !== false ? h`<label class="input-icon search"><span class="sr-only">Search</span>${ic('search')}<input class="input" style="width:100%" type="search" placeholder="${cfg.searchPlaceholder || 'Search…'}" data-q></label>` : ''}
      ${(cfg.filters || []).map(f => f.type === 'date'
        ? h`<label class="row gap-4 small muted">${f.label}<input class="input" type="date" data-filter="${f.name}" value="${state.filters[f.name] || ''}"></label>`
        : h`<select class="select" data-filter="${f.name}" aria-label="${f.label}"><option value="">${f.label}: All</option>${(typeof f.options === 'function' ? f.options() : f.options).map(o => h`<option value="${o.value}" ${String(state.filters[f.name] ?? '') === String(o.value) ? raw('selected') : ''}>${o.label}</option>`)}</select>`)}
      ${cfg.toolbarExtra || ''}
      <span class="filter-count" data-count></span>
    </div>
    <div class="bulkbar hidden" data-bulk></div>
    <div class="card"><div class="table-wrap" data-body></div><div class="table-foot hidden" data-foot></div></div>`);
  const body = $('[data-body]', el), foot = $('[data-foot]', el), bulkEl = $('[data-bulk]', el);

  let t;
  $('[data-q]', el)?.addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value.trim(); state.page = 1; load(); }, 250); });
  $$('[data-filter]', el).forEach(s => s.addEventListener('change', () => { state.filters[s.dataset.filter] = s.value; state.page = 1; load(); }));

  function renderBulk() {
    if (!cfg.bulk || !state.selected.size) { bulkEl.classList.add('hidden'); return; }
    bulkEl.classList.remove('hidden');
    bulkEl.innerHTML = String(h`<span>${state.selected.size} selected</span>${cfg.bulk.map((b, i) => h`<button class="btn sm ${b.danger ? 'danger' : ''}" data-bulk-i="${i}">${b.label}</button>`)}<button class="btn sm ghost" data-bulk-clear>Clear</button>`);
  }
  bulkEl.addEventListener('click', async (e) => {
    if (e.target.closest('[data-bulk-clear]')) { state.selected.clear(); draw(); return; }
    const b = e.target.closest('[data-bulk-i]');
    if (!b) return;
    const ok = await cfg.bulk[+b.dataset.bulkI].run([...state.selected]);
    if (ok !== false) { state.selected.clear(); load(); }
  });

  function draw() {
    const d = state.data;
    if (!state.rows.length) {
      const filtered = state.q || Object.values(state.filters).some(Boolean);
      body.innerHTML = String(filtered ? empty('No matches', 'Try a different search or clear the filters.', { iconName: 'search' }) : empty(cfg.emptyTitle || 'Nothing here yet', cfg.emptyText || '', { action: cfg.emptyAction || '' }));
      foot.classList.add('hidden');
      renderBulk();
      return;
    }
    const cols = cfg.columns;
    body.innerHTML = String(h`<table class="table"><thead><tr>
      ${cfg.bulk ? h`<th class="check"><input type="checkbox" aria-label="Select all" data-all ${state.rows.every(r => state.selected.has(r.id)) ? raw('checked') : ''}></th>` : ''}
      ${cols.map(c => h`<th class="${c.sort ? 'sortable' : ''} ${state.sort === c.sort ? 'sorted' : ''} ${c.hideSm ? 'hide-sm' : ''} ${c.cls || ''}" ${c.sort ? raw(`data-sort="${esc(c.sort)}" tabindex="0" aria-sort="${state.sort === c.sort ? (state.dir === 'asc' ? 'ascending' : 'descending') : 'none'}"`) : ''}>${c.label}${c.sort ? h`<span class="arrow">${state.sort === c.sort ? (state.dir === 'asc' ? '↑' : '↓') : '↕'}</span>` : ''}</th>`)}
    </tr></thead><tbody>
      ${state.rows.map((r, i) => h`<tr class="${cfg.rowHref || cfg.onRow ? 'clickable' : ''} ${state.selected.has(r.id) ? 'selected' : ''}" data-i="${i}">
        ${cfg.bulk ? h`<td class="check"><input type="checkbox" aria-label="Select row" data-sel="${r.id}" ${state.selected.has(r.id) ? raw('checked') : ''}></td>` : ''}
        ${cols.map(c => h`<td class="${c.cls || ''} ${c.hideSm ? 'hide-sm' : ''}">${c.render ? c.render(r) : r[c.key] ?? h`<span class="muted">—</span>`}</td>`)}
      </tr>`)}
    </tbody></table>`);
    const pages = Math.max(1, Math.ceil((d.total || 0) / pageSize));
    foot.classList.remove('hidden');
    foot.innerHTML = String(h`<span>Showing ${(state.page - 1) * pageSize + 1}–${Math.min(d.total, state.page * pageSize)} of ${d.total}</span>
      <div class="pager"><button class="btn sm" data-page="${state.page - 1}" ${state.page <= 1 ? raw('disabled') : ''} aria-label="Previous page">${ic('chevronLeft')}</button><span class="small" style="padding:0 6px">Page ${state.page} of ${pages}</span><button class="btn sm" data-page="${state.page + 1}" ${state.page >= pages ? raw('disabled') : ''} aria-label="Next page">${ic('chevronRight')}</button></div>`);
    renderBulk();
  }

  body.addEventListener('click', (e) => {
    const th = e.target.closest('[data-sort]');
    if (th) { const s = th.dataset.sort; state.dir = state.sort === s && state.dir === 'asc' ? 'desc' : 'asc'; state.sort = s; load(); return; }
    if (e.target.matches('[data-all]')) { state.rows.forEach(r => e.target.checked ? state.selected.add(r.id) : state.selected.delete(r.id)); draw(); return; }
    if (e.target.matches('[data-sel]')) { const id = Number(e.target.dataset.sel); e.target.checked ? state.selected.add(id) : state.selected.delete(id); draw(); return; }
    if (e.target.closest('a, button, input, select, label')) return;
    const tr = e.target.closest('tr[data-i]');
    if (!tr) return;
    const row = state.rows[+tr.dataset.i];
    if (cfg.onRow) cfg.onRow(row);
    else if (cfg.rowHref) window.__navigate(cfg.rowHref(row));
  });
  body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-sort]')) e.target.click(); });
  foot.addEventListener('click', (e) => { const b = e.target.closest('[data-page]'); if (b && !b.disabled) { state.page = +b.dataset.page; load(); } });
  body.addEventListener('click', (e) => { if (e.target.closest('[data-retry]')) load(); });

  let seq = 0;
  async function load() {
    const my = ++seq;
    if (!state.data) body.innerHTML = String(h`<div class="card-body stack">${Array.from({ length: 6 }, () => h`<div class="skel" style="height:18px"></div>`)}</div>`);
    else body.style.opacity = '.6';
    try {
      const d = await get(cfg.endpoint, { ...(cfg.query || {}), ...state.filters, q: state.q, page: state.page, pageSize, sort: state.sort, dir: state.dir });
      if (my !== seq) return;
      state.data = d;
      state.rows = d.rows || [];
      const c = $('[data-count]', el);
      if (c) c.textContent = `${d.total} ${d.total === 1 ? (cfg.noun || 'item') : (cfg.nounPlural || (cfg.noun || 'item') + 's')}`;
      draw();
      cfg.onLoad?.(d);
    } catch (err) {
      if (my !== seq) return;
      body.innerHTML = String(errorState(err));
    } finally { body.style.opacity = ''; }
  }
  load();
  return { reload: load, state, setFilter(k, v) { state.filters[k] = v; const s = $(`[data-filter="${k}"]`, el); if (s) s.value = v ?? ''; state.page = 1; load(); } };
}

/** Wraps an async page section: shows skeleton, error with retry. */
export async function section(el, loader, render, { skel = skeleton() } = {}) {
  el.innerHTML = String(skel);
  const run = async () => {
    try { const data = await loader(); render(data); }
    catch (e) {
      el.innerHTML = String(errorState(e));
      el.querySelector('[data-retry]')?.addEventListener('click', run);
    }
  };
  await run();
}
