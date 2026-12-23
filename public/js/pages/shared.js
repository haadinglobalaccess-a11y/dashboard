// Shared record widgets: attachments (Drive links + uploads) and activity history.
import { post, del, api, download } from '../api.js';
import { h, ic, fmt, linkOut, promptDialog, confirmDialog, toast, toastError, esc } from '../ui.js';

const reloaders = new Map();

/**
 * Let the user pick a picture from their phone/computer, shrink it to at most 512px and upload it as
 * an employee's profile photo. Resolves with the new photo URL, or null if they cancelled.
 */
export function uploadPhoto(employeeId) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp,image/*';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (!file.type.startsWith('image/')) { toast('Please choose a picture (JPG, PNG or WebP).', 'bad'); return resolve(null); }
      try {
        const blob = await shrinkImage(file, 512);
        const r = await api(`/employees/${employeeId}/photo`, { method: 'POST', body: blob, headers: { 'Content-Type': blob.type } });
        toast('Photo updated');
        resolve(r.photo_url);
      } catch (err) { toastError(err); resolve(null); }
    };
    input.click();
  });
}

async function shrinkImage(file, max) {
  let img;
  try { img = await createImageBitmap(file); }
  catch { throw new Error('This picture could not be read. Try a JPG or PNG.'); }
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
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
