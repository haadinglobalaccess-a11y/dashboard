// Shared record widgets: attachments (Drive links + uploads) and activity history.
import { post, patch, del, api, download } from '../api.js';
import { h, ic, mount, $, $$, avatar, openRawOverlay, fmt, linkOut, promptDialog, confirmDialog, toast, toastError, esc } from '../ui.js';

const reloaders = new Map();

/** Google Drive share links open a web page, not a picture; turn them into the picture itself. */
export function photoLink(link) {
  const v = String(link || '').trim().replace(/^http:\/\//i, 'https://');
  const id = /^https:\/\/(?:drive|docs)\.google\.com\//i.test(v) && (/\/d\/([\w-]{20,})/.exec(v) || /[?&]id=([\w-]{20,})/.exec(v))?.[1];
  return id ? `https://drive.google.com/thumbnail?id=${id}&sz=w512` : v;
}

/**
 * "Change photo" dialog: upload a picture from the phone/computer, use a link, or remove the photo.
 * `own` = the signed-in user is changing their own photo. Resolves true if the photo changed.
 */
export function changePhoto(emp, { own = false } = {}) {
  return new Promise((resolve) => {
    let changed = false;
    const isLink = /^https?:/i.test(emp.photo_url || '');
    const o = openRawOverlay(h`<div class="modal" role="dialog" aria-modal="true" aria-label="Change photo"><form novalidate><div class="modal-body">
      <div class="row gap-16">${avatar(emp.full_name, emp.photo_url, 'xl')}<div><h2>Change photo</h2><p class="muted small mt-4">Upload a picture or use a link.</p></div></div>
      <div class="form-error hidden mt-12" role="alert" data-err></div>
      <div class="mt-16"><label class="btn primary" style="cursor:pointer">${ic('upload')} Upload from this device<input type="file" class="sr-only" accept="image/*" data-file></label></div>
      <div class="field mt-16"><label for="ph_link">Or paste a picture link</label><input class="input" id="ph_link" name="link" type="url" inputmode="url" value="${isLink ? emp.photo_url : ''}" placeholder="https://…"><span class="hint">For Google Drive, set the picture to “Anyone with the link”.</span></div>
    </div><div class="modal-foot">${emp.photo_url ? h`<button class="btn danger" type="button" data-remove>Remove photo</button>` : ''}<button class="btn" type="button" data-x>Cancel</button><button class="btn" type="submit">Use link</button></div></form></div>`,
    { onClose: () => resolve(changed) });
    const err = $('[data-err]', o.ov), controls = $$('button, input', o.ov);
    const save = async (work, message) => {
      err.classList.add('hidden');
      controls.forEach(c => { c.disabled = true; });
      try { await work(); changed = true; toast(message); o.close(); }
      catch (e) { err.textContent = e.message || 'The photo could not be saved.'; err.classList.remove('hidden'); }
      finally { controls.forEach(c => { c.disabled = false; }); }
    };
    const setUrl = (photo_url) => patch(own ? '/auth/profile' : `/employees/${emp.id}`, { photo_url });
    $('[data-x]', o.ov).onclick = () => o.close();
    $('[data-remove]', o.ov)?.addEventListener('click', () => save(() => setUrl(null), 'Photo removed'));
    $('[data-file]', o.ov).onchange = (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      save(async () => {
        await uploadPhotoBlob(emp.id, await shrinkImage(file, 512));
      }, 'Photo updated').then(() => { e.target.value = ''; }); // so the same file can be tried again
    };
    $('form', o.ov).onsubmit = (e) => {
      e.preventDefault();
      const url = photoLink(e.target.link.value);
      save(async () => {
        await checkPhotoLink(url);
        await setUrl(url);
      }, 'Photo updated');
    };
  });
}

/**
 * Photo picker for use inside a form: preview, upload from the device, a link, or remove.
 * Nothing is saved until the form is: call readPhotoField() first, then uploadPhotoBlob() if it has a blob.
 */
export function photoField(name, url) {
  return h`<div class="field full" data-photo-field data-name="${name || ''}" data-current="${url || ''}"><label for="pf_link">Profile photo</label>
    <div class="row wrap gap-16"><span data-pf-preview>${avatar(name || '?', url, 'xl')}</span>
      <div class="row wrap"><label class="btn primary" style="cursor:pointer">${ic('upload')} Upload from this device<input type="file" class="sr-only" accept="image/*" data-pf-file></label>
      <button class="btn ${url ? '' : 'hidden'}" type="button" data-pf-remove>Remove photo</button></div></div>
    <input class="input mt-8" id="pf_link" type="text" inputmode="url" data-pf-link value="${/^https?:/i.test(url || '') ? url : ''}" placeholder="Or paste a picture link: https://…">
    <span class="hint" data-pf-note>The photo changes when you press Save.</span></div>`;
}

const picked = new WeakMap(); // photo field -> { blob } or { url } chosen but not saved yet
function setPicked(box, choice, previewUrl, note) {
  picked.set(box, choice);
  mount($('[data-pf-preview]', box), avatar(box.dataset.name || '?', null, 'xl'));
  if (previewUrl) $('[data-pf-preview] .avatar', box).innerHTML = String(h`<img src="${previewUrl}" alt="" referrerpolicy="no-referrer">`);
  $('[data-pf-remove]', box).classList.toggle('hidden', !previewUrl);
  $('[data-pf-note]', box).textContent = note;
}
document.addEventListener('change', async (e) => {
  const box = e.target.closest?.('[data-photo-field]');
  if (!box) return;
  if (e.target.matches('[data-pf-link]')) {
    const url = photoLink(e.target.value) || null;
    return setPicked(box, { url }, url, url ? 'Press Save to use this link.' : 'Press Save to remove the photo.');
  }
  const file = e.target.matches('[data-pf-file]') && e.target.files?.[0];
  if (!file) return;
  try {
    const blob = await shrinkImage(file, 512);
    const preview = await readDataUrl(blob);
    $('[data-pf-link]', box).value = '';
    setPicked(box, { blob }, preview, 'Picture ready. Press Save to use it.');
  } catch (err) { toastError(err); }
  finally { e.target.value = ''; }
});
document.addEventListener('click', (e) => {
  const box = e.target.closest('[data-pf-remove]')?.closest('[data-photo-field]');
  if (!box) return;
  $('[data-pf-link]', box).value = '';
  setPicked(box, { url: null }, null, 'Press Save to remove the photo.');
});

/** What the user chose: {} = unchanged, { url } = link or null to remove, { blob } = picture to upload. */
export async function readPhotoField(form) {
  const box = $('[data-photo-field]', form);
  const choice = (box && picked.get(box)) || {};
  if (choice.url && choice.url !== box.dataset.current) await checkPhotoLink(choice.url);
  return choice;
}
export const uploadPhotoBlob = (employeeId, blob) => api(`/employees/${employeeId}/photo`, { method: 'POST', body: blob, headers: { 'Content-Type': blob.type } });

async function checkPhotoLink(url) {
  if (!/^https:\/\/\S+$/i.test(url)) throw new Error('The photo link must be a full link starting with https://');
  await loadImage(url, 'This link does not open a picture. Check that it is public and links to the picture itself, or upload the picture instead.');
}

function readDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('This picture could not be read. Try another one.'));
    r.readAsDataURL(blob);
  });
}

function loadImage(src, message) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const fail = () => { clearTimeout(timer); reject(new Error(message)); };
    const timer = setTimeout(fail, 15000);
    img.referrerPolicy = 'no-referrer';
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = fail;
    img.src = src;
  });
}

async function shrinkImage(file, max) {
  const dataUrl = await readDataUrl(file);
  // Some phones report no file type, so whether it decodes decides if it is a picture.
  const img = await loadImage(String(dataUrl).replace(/^data:(application\/octet-stream)?;/, 'data:image/jpeg;'), 'This picture could not be read. Try a JPG or PNG.');
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff'; // transparent PNGs get a white background instead of black
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.86));
  if (!blob) throw new Error('This picture could not be processed.');
  return blob;
}

export function attachmentsCard(entity, id, items = [], { canAdd = false, reload, title = 'Files & links', hint = 'Attach Google Drive links (best for large videos) or upload small files up to 15 MB.' } = {}) {
  const key = `${entity}:${id}`;
  if (reload) reloaders.set(key, reload);
  return h`<div class="card"><div class="card-head"><div><h2>${title}</h2>${canAdd ? h`<div class="sub">${hint}</div>` : ''}</div>
    ${canAdd ? h`<div class="row"><button class="btn sm" data-att-link="${key}">${ic('link')} Add link</button><label class="btn sm" style="cursor:pointer">${ic('upload')} Upload<input type="file" class="sr-only" data-att-file="${key}"></label></div>` : ''}</div>
    <div class="card-body">${items.length ? items.map(a => h`<div class="link-row">${ic(a.kind === 'file' ? (a.mime?.startsWith('image/') ? 'image' : 'paperclip') : (a.url || '').includes('google.com') ? 'drive' : 'link')}
      <div class="grow"><div class="truncate small" style="font-weight:550">${a.kind === 'file' ? h`<a href="#" data-att-dl="${a.id}" data-name="${a.label}">${a.label}</a>` : linkOut(a.url, a.label)}</div><div class="xs muted">${a.kind === 'file' ? `${fmt.bytes(a.size)} · ` : ''}${fmt.ago(a.created_at)}</div></div>
      ${canAdd ? h`<button class="icon-btn" data-att-del="${a.id}" data-key="${key}" aria-label="Remove">${ic('trash')}</button>` : ''}</div>`) : h`<p class="muted small">Nothing attached yet.</p>`}</div></div>`;
}

document.addEventListener('click', async (e) => {
  const addLink = e.target.closest('[data-att-link]');
  if (addLink) {
    const [entity, id] = addLink.dataset.attLink.split(':');
    const r = await promptDialog({ title: 'Attach a link', text: 'Paste a Google Drive (or any https) link. Make sure the people who need it have access in Drive.',
      fields: [{ name: 'label', label: 'Label', required: true, placeholder: 'e.g. Raw footage folder' }, { name: 'url', label: 'Link', type: 'url', required: true, placeholder: 'https://drive.google.com/…' }],
      confirm: 'Attach', onSubmit: (v) => post('/attachments', { entity, entity_id: +id, ...v }) });
    if (r) { toast('Link attached'); reloaders.get(addLink.dataset.attLink)?.(); }
    return;
  }
  const dl = e.target.closest('[data-att-dl]');
  if (dl) { e.preventDefault(); download(`/files/${dl.dataset.attDl}`, null, dl.dataset.name).catch(toastError); return; }
  const rm = e.target.closest('[data-att-del]');
  if (rm) {
    if (!(await confirmDialog({ title: 'Remove this attachment?', confirm: 'Remove', danger: true }))) return;
    try { await del(`/attachments/${rm.dataset.attDel}`); toast('Removed'); reloaders.get(rm.dataset.key)?.(); } catch (err) { toastError(err); }
  }
});

document.addEventListener('change', async (e) => {
  const input = e.target.closest('[data-att-file]');
  if (!input || !input.files[0]) return;
  const file = input.files[0];
  const [entity, id] = input.dataset.attFile.split(':');
  if (file.size > 15 * 1024 * 1024) { toast('That file is over 15 MB — upload it to Google Drive and attach the link instead.', 'bad'); input.value = ''; return; }
  try {
    toast(`Uploading ${file.name}…`, 'info');
    await api('/files', { method: 'POST', body: file, query: { entity, entity_id: id, name: file.name }, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
    toast('File uploaded');
    reloaders.get(input.dataset.attFile)?.();
  } catch (err) { toastError(err); }
  input.value = '';
});

const tone = (a) => (/approved|completed|delivered|check_in/.test(a) ? 'good' : /changes|revision|rejected|deactivated|deleted|failed/.test(a) ? 'warn' : /created|assigned|submitted/.test(a) ? 'accent' : '');

export function historyList(items = []) {
  if (!items.length) return h`<p class="muted small">No activity recorded yet.</p>`;
  return h`<div class="timeline">${items.map(a => {
    let meta = null;
    try { meta = a.meta ? JSON.parse(a.meta) : null; } catch { /* ignore */ }
    const fields = meta ? Object.entries(meta).filter(([, v]) => v && typeof v === 'object' && 'from' in v).slice(0, 4) : [];
    return h`<div class="tl-item"><div class="tl-dot ${tone(a.action)}"></div><div class="tl-body"><b>${a.user_name || a.user_email || 'System'}</b> <span class="muted">${a.summary || a.action}</span>
      ${fields.length ? h`<div class="xs muted">${fields.map(([k, v]) => h`<div>${fmt.label(k)}: ${String(v.from ?? '—')} → ${String(v.to ?? '—')}</div>`)}</div>` : ''}
      ${meta?.feedback ? h`<div class="xs" style="color:var(--ink-2)">“${meta.feedback}”</div>` : ''}
      <div class="tl-time">${fmt.datetime(a.created_at)}</div></div></div>`;
  })}</div>`;
}
void esc;
