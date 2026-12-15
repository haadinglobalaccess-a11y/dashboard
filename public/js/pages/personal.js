import { get, post, patch, del, api, download } from '../api.js';
import { h, mount, $, on, toast, toastError, errorState, skeleton, openRawOverlay, confirmDialog } from '../ui.js';

export default async function personal({ el, me, query, setCrumbs }) {
  setCrumbs([{ label: 'My Data & Sharing' }]);
  let people = [], items = [], requests = [], tab = 'mine';
  let personId = Number(query.get('person')) || null;
  if (personId) tab = 'people';
  const name = id => people.find(p => p.id === id)?.name || 'Unavailable account';
  const own = () => items.filter(i => i.owner_id === me.user.id);
  const options = selected => people.filter(p => p.id !== me.user.id).map(p => h`<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${p.name} · ${p.designation || p.roleLabel}</option>`);

  function dialog(title, fields, submit, label = 'Save') {
    const o = openRawOverlay(h`<div class="modal" role="dialog" aria-modal="true" aria-label="${title}"><form>
      <div class="modal-body stack"><h2>${title}</h2>${fields}<p class="small" data-error role="alert"></p></div>
      <div class="modal-foot"><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="submit">${label}</button></div></form></div>`);
    $('[data-close]', o.ov).onclick = () => o.close();
    $('form', o.ov).onsubmit = async e => {
      e.preventDefault();
      const form = e.currentTarget, button = $('[type="submit"]', form);
      button.disabled = true;
      try { await submit(form); o.close(); await load(); }
      catch (err) { $('[data-error]', form).textContent = err.message; button.disabled = false; }
    };
    return o;
  }
  function edit(item = {}) {
    dialog(item.id ? 'Edit private item' : 'Save private data', h`
      <div class="field"><label for="data-title">Title</label><input id="data-title" name="title" class="input" required maxlength="150" value="${item.title || ''}"></div>
      <div class="field"><label for="data-content">Notes / data</label><textarea id="data-content" name="content" class="input" rows="6" maxlength="20000">${item.content || ''}</textarea></div>
      <div class="field"><label for="data-url">Drive or other link</label><input id="data-url" name="url" class="input" type="url" value="${item.url || ''}" placeholder="https://drive.google.com/..."></div>
      <p class="hint">Private until you share. Sharing gives read and download access to this item and its attachments. Google Drive permissions must also allow your recipient.</p>`,
    f => (item.id ? patch(`/personal/items/${item.id}`, Object.fromEntries(new FormData(f))) : post('/personal/items', Object.fromEntries(new FormData(f)))));
  }
  function card(i) {
    const mine = i.owner_id === me.user.id;
    return h`<div class="card mt-16"><div class="card-head"><div><h2>${i.title}</h2><div class="sub">${mine ? 'Owned by you' : `Shared by ${i.owner_name}`} · ${mine && !i.shares.length ? 'Private' : 'Shared'}</div></div>
      <div class="row wrap">${mine ? h`<button class="btn sm" data-edit="${i.id}">Edit</button><button class="btn sm" data-share="${i.id}">Share / access</button><button class="btn sm" data-delete="${i.id}">Delete</button>` : ''}<button class="btn sm" data-files="${i.id}">Files</button></div></div>
      <div class="card-body">${i.content ? h`<p style="white-space:pre-wrap;overflow-wrap:anywhere">${i.content}</p>` : ''}${i.url ? h`<a class="btn mt-8" href="${i.url}" target="_blank" rel="noopener noreferrer">Open link</a>` : ''}</div></div>`;
  }
  function render() {
    const incoming = requests.filter(r => r.owner_id === me.user.id && r.status === 'pending');
    mount(el, h`<div class="page-head"><div><h1>My Data & Sharing</h1><p class="desc">Your private notes, Drive links and files. Choose exactly what each person can access.</p></div><button class="btn primary" data-new>Save data</button></div>
      <div class="seg">${[['mine', 'My data'], ['shared', 'Shared with me'], ['people', 'People & portals'], ['requests', `Requests (${incoming.length})`]].map(([key, label]) => h`<button data-tab="${key}" class="${key === tab ? 'on' : ''}">${label}</button>`)}</div>
      ${tab === 'mine' || tab === 'shared' ? h`${items.filter(i => tab === 'mine' ? i.owner_id === me.user.id : i.owner_id !== me.user.id).map(card)}${!items.some(i => tab === 'mine' ? i.owner_id === me.user.id : i.owner_id !== me.user.id) ? h`<div class="card mt-16 card-body">${tab === 'mine' ? 'Save your first private item using Save data.' : 'Items shared with you will appear here.'}</div>` : ''}` : ''}
      ${tab === 'people' ? h`<div class="card mt-16"><div class="card-head"><h2>People & portals</h2></div><div class="card-body"><label for="people-search">Find by name, role or department</label><input id="people-search" class="input" data-search placeholder="Developer, video editor, manager..."></div><div class="list">${people.map(p => h`<div class="list-item" data-person-card="${`${p.name} ${p.roleLabel} ${p.designation || ''} ${p.department || ''}`.toLowerCase()}"><div class="grow"><b>${p.name}</b><div class="meta">${p.designation || p.roleLabel} · ${p.department || p.roleLabel}</div></div><button class="btn sm" data-person="${p.id}">View portal</button>${p.id !== me.user.id ? h`<button class="btn sm" data-give="${p.id}">Share data</button><button class="btn sm" data-request="${p.id}">Request data</button>` : ''}</div>`)}</div></div>
        ${personId ? h`<div class="mt-16"><h2>${name(personId)} · Portal</h2><p class="small muted">Only data this person has shared with you appears here.</p>${items.filter(i => i.owner_id === personId).map(card)}${!items.some(i => i.owner_id === personId) ? h`<p class="mt-16">No data shared with you.</p>` : ''}</div>` : ''}` : ''}
      ${tab === 'requests' ? h`<div class="card mt-16"><div class="card-head"><h2>Access requests</h2></div><div class="list">${requests.length ? requests.map(r => h`<div class="list-item"><div class="grow"><b>${r.owner_id === me.user.id ? `From ${name(r.requester_id)}` : `To ${name(r.owner_id)}`}</b><p style="white-space:pre-wrap;overflow-wrap:anywhere">${r.message}</p><span class="tag">${r.status}</span></div>${r.status === 'pending' ? r.owner_id === me.user.id ? h`<button class="btn sm primary" data-approve="${r.id}">Approve selected data</button><button class="btn sm" data-decline="${r.id}">Decline</button>` : h`<button class="btn sm" data-cancel="${r.id}">Cancel request</button>` : ''}</div>`) : h`<div class="card-body">No access requests yet.</div>`}</div></div>` : ''}`);
  }
  async function load() {
    try { [people, items, requests] = await Promise.all([get('/people'), get('/personal/items'), get('/personal/requests')]); render(); }
    catch (err) { mount(el, errorState(err)); $('[data-retry]', el)?.addEventListener('click', load); }
  }
  const itemChoices = () => own().map(i => h`<label class="row gap-8"><input type="checkbox" name="item" value="${i.id}">${i.title}</label>`);
  on(el, 'click', '[data-new]', () => edit());
  on(el, 'click', '[data-edit]', (e, b) => edit(items.find(i => i.id === +b.dataset.edit)));
  on(el, 'click', '[data-tab]', (e, b) => { tab = b.dataset.tab; render(); });
  on(el, 'input', '[data-search]', (e, input) => {
    for (const row of el.querySelectorAll('[data-person-card]')) row.classList.toggle('hidden', !row.dataset.personCard.includes(input.value.trim().toLowerCase()));
  });
  on(el, 'click', '[data-person]', (e, b) => { personId = +b.dataset.person; render(); });
  on(el, 'click', '[data-request]', (e, b) => dialog(`Request data from ${name(+b.dataset.request)}`, h`
    <div class="field"><label for="request-message">Describe the data you need</label><textarea class="input" id="request-message" name="message" required maxlength="2000"></textarea></div><p class="hint">The owner chooses which items to share. Their private inventory stays private.</p>`,
  f => post('/personal/requests', { owner_id: +b.dataset.request, message: f.elements.message.value }), 'Send request'));
  on(el, 'click', '[data-give]', (e, b) => dialog(`Share with ${name(+b.dataset.give)}`, h`${itemChoices()}${!own().length ? h`<p>Save an item first.</p>` : ''}`, async f => {
    const ids = new FormData(f).getAll('item');
    if (!ids.length) throw new Error('Choose at least one item.');
    for (const id of ids) await post(`/personal/items/${id}/shares`, { user_id: +b.dataset.give });
  }, 'Share selected data'));
  on(el, 'click', '[data-share]', (e, b) => {
    const i = items.find(x => x.id === +b.dataset.share);
    const o = dialog(`Share: ${i.title}`, h`<p class="hint">Recipients can read and download. Only you can edit, delete or share onward. Revoking access cannot recall downloaded copies or change external Drive permissions.</p>
      <div class="field"><label for="share-person">Person</label><select class="input" name="user" id="share-person" required><option value="">Choose person</option>${options()}</select></div>
      <h3>Current access</h3>${i.shares.map(s => h`<div class="row between"><span>${name(s.user_id)}</span><button type="button" class="btn sm" data-revoke="${s.user_id}">Revoke</button></div>`)}${!i.shares.length ? h`<p>Only you have access.</p>` : ''}`,
    f => post(`/personal/items/${i.id}/shares`, { user_id: +f.elements.user.value }), 'Share');
    o.ov.addEventListener('click', async e => {
      const btn = e.target.closest('[data-revoke]');
      if (!btn) return;
      btn.disabled = true;
      try { await del(`/personal/items/${i.id}/shares/${btn.dataset.revoke}`); o.close(); await load(); }
      catch (err) { toastError(err); btn.disabled = false; }
    });
  });
  on(el, 'click', '[data-approve]', (e, b) => dialog('Choose data to approve', h`<p>Only selected items and their attachments will be shared.</p>${itemChoices()}`, f => post(`/personal/requests/${b.dataset.approve}/resolve`, { status: 'approved', item_ids: new FormData(f).getAll('item').map(Number) }), 'Approve'));
  on(el, 'click', '[data-decline], [data-cancel]', async (e, b) => {
    b.disabled = true;
    try { await post(`/personal/requests/${b.dataset.decline || b.dataset.cancel}/${b.dataset.decline ? 'resolve' : 'cancel'}`, b.dataset.decline ? { status: 'declined' } : {}); await load(); }
    catch (err) { toastError(err); b.disabled = false; }
  });
  on(el, 'click', '[data-delete]', async (e, b) => {
    if (!await confirmDialog({ title: 'Delete private item?', body: 'This also removes access for all recipients.', confirm: 'Delete', danger: true })) return;
    try { await del(`/personal/items/${b.dataset.delete}`); await load(); } catch (err) { toastError(err); }
  });
  on(el, 'click', '[data-files]', async (e, b) => {
    try {
      const i = items.find(x => x.id === +b.dataset.files), mine = i.owner_id === me.user.id;
      const files = await get('/attachments', { entity: 'personal', entity_id: i.id });
      const o = dialog(`Files: ${i.title}`, h`${files.map(a => h`<div class="row between"><span>${a.label}</span>${a.kind === 'file' ? h`<button class="btn sm" type="button" data-download="${a.id}">Download</button>` : h`<a href="${a.url}" target="_blank" rel="noopener noreferrer">Open</a>`}${mine ? h`<button class="btn sm" type="button" data-remove="${a.id}">Remove</button>` : ''}</div>`)}${!files.length ? h`<p>No attachments.</p>` : ''}
        ${mine ? h`<div class="field"><label for="personal-file">Upload file</label><input id="personal-file" type="file" name="file" required></div><p class="hint">Images, PDF, Office, ZIP, text, MP4 or MP3, within the server upload limit. For large files, save a Drive link.</p>` : h`<p class="hint">Read and download access.</p>`}`,
      async f => {
        if (!mine) return;
        const file = f.elements.file.files[0];
        if (!file) throw new Error('Choose a file.');
        await api('/files', { method: 'POST', query: { entity: 'personal', entity_id: i.id, name: file.name }, body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
        toast('File uploaded');
      }, mine ? 'Upload' : 'Done');
      o.ov.addEventListener('click', async ev => {
        const btn = ev.target.closest('[data-download], [data-remove]');
        if (!btn) return;
        btn.disabled = true;
        try {
          if (btn.dataset.download) await download(`/files/${btn.dataset.download}`);
          else { await del(`/attachments/${btn.dataset.remove}`); btn.parentElement.remove(); }
        } catch (err) { toastError(err); }
        finally { btn.disabled = false; }
      });
    } catch (err) { toastError(err); }
  });
  mount(el, skeleton(4));
  await load();
}
