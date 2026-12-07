// Video Production and Graphic Design: shared list/detail with the approval workflow.
import { get, post, patch, del } from '../api.js';
import {
  h, ic, mount, $, $$, on, dataTable, formDrawer, promptDialog, lookup, opt, fmt, badge, person, toast, toastError, confirmDialog,
  options, STATUS, errorState, skeleton, linkOut, safeUrl, todayIso, empty, invalidateLookup, popMenu, kpi
} from '../ui.js';
import { attachmentsCard, historyList } from './shared.js';

const K = {
  video: { noun: 'video', Noun: 'Video', plural: 'Videos', path: '/videos', title: 'Video Production', icon: 'video', person: 'Editor', cat: 'Video type', prod: 'production',
    cats: ['Brand film', 'Reel / Short', 'Product video', 'Property tour', 'Testimonial', 'Walkthrough', 'Promo', 'Event coverage', 'Ad creative'],
    desc: 'Assign edits, review previews, request revisions and track delivery. Production stage and approval decision are tracked separately.' },
  design: { noun: 'design', Noun: 'Design', plural: 'Designs', path: '/designs', title: 'Graphic Design', icon: 'palette', person: 'Designer', cat: 'Design category', prod: 'designProduction',
    cats: ['Social post', 'Ad creative', 'Logo', 'Packaging', 'Poster / print', 'Brand guidelines', 'Presentation', 'Thumbnail', 'Banner'],
    desc: 'Design requests from brief to approved final file, with revisions and delivery tracking.' }
};

export async function openCreativeForm(kind, existing, preset = {}) {
  const lk = await lookup();
  const k = K[kind];
  const people = lk.assignable.filter(e => (kind === 'video' ? /video/ : /design/).test(e.department_slug || '')).concat(lk.assignable.filter(e => !(kind === 'video' ? /video/ : /design/).test(e.department_slug || '')));
  return formDrawer({
    title: existing ? `Edit ${k.noun}` : `New ${k.noun}`, subtitle: existing?.code || `Create a ${k.noun} job and assign a ${k.person.toLowerCase()}`,
    values: existing || { assigned_date: todayIso(), ...preset },
    fields: [
      { name: 'title', label: 'Title', required: true, full: true, placeholder: kind === 'video' ? 'e.g. 30s reel for TikTok Ads campaign' : 'e.g. Instagram post set — week 2' },
      { name: 'client_id', label: 'Client', type: 'select', options: opt(lk.clients), placeholder: 'From project' },
      { name: 'project_id', label: 'Project', type: 'select', options: opt(lk.projects), placeholder: 'No project' },
      { name: 'category', label: k.cat, type: 'select', options: k.cats.map(c => ({ value: c, label: c })), numeric: false },
      { name: 'assignee_id', label: `Assigned ${k.person.toLowerCase()}`, type: 'select', options: people.map(e => ({ value: e.id, label: e.name })), placeholder: 'Unassigned' },
      { name: 'assigned_date', label: 'Assignment date', type: 'date' },
      { name: 'deadline', label: 'Deadline', type: 'date' },
      { name: 'reviewer_id', label: 'Reviewer', type: 'select', options: opt(lk.reviewers), placeholder: 'Assignee’s manager' },
      { name: 'brief', label: 'Brief', type: 'textarea', rows: 4, placeholder: 'Goal, format, duration/size, references, brand notes…' },
      ...(kind === 'video' ? [{ name: 'raw_url', label: 'Raw footage (Drive link)', type: 'url', full: true, placeholder: 'https://drive.google.com/drive/folders/…' }] : []),
      { name: 'source_url', label: kind === 'video' ? 'Editing project file (link)' : 'Source file (link)', type: 'url', full: true }
    ],
    submitLabel: existing ? 'Save' : `Create ${k.noun}`,
    onSubmit: (v) => { invalidateLookup(); return existing ? patch(`/creatives/${existing.id}`, v) : post('/creatives', { ...v, kind }); }
  });
}

export function openSubmitForm(item) {
  const k = K[item.kind];
  return promptDialog({
    title: `Submit ${k.noun} for approval`,
    text: 'Paste a shareable preview link (Google Drive, YouTube unlisted, Vimeo, or an image link). Your reviewer is notified immediately.',
    fields: [
      { name: 'preview_url', label: 'Preview link', type: 'url', required: true, placeholder: 'https://drive.google.com/file/d/…/view' },
      { name: 'note', label: 'Note for reviewer', type: 'textarea', rows: 3, placeholder: 'What changed in this version?' }
    ],
    confirm: 'Submit for approval',
    onSubmit: (v) => post(`/creatives/${item.id}/submit`, v)
  }).then(r => { if (r) toast('Submitted — your reviewer has been notified'); return r; });
}

function makeList(kind) {
  return async function list({ el, can, setCrumbs, query, navigate, me }) {
    const k = K[kind];
    setCrumbs([{ label: k.title }]);
    const lk = await lookup();
    const manage = can('creatives.manage');
    let tab = query.get('tab') || (manage ? 'all' : 'mine');
    mount(el, h`
      <div class="page-head"><div><h1>${k.title}</h1><p class="desc">${k.desc}</p></div><div class="page-actions">${manage ? h`<button class="btn primary" data-new>${ic('plus')} New ${k.noun}</button>` : ''}</div></div>
      <div class="kpis" data-counts></div>
      <div class="tabs">${manage ? h`<button data-tab="all">All ${k.plural.toLowerCase()}</button><button data-tab="review">Awaiting approval</button>` : ''}${me.employee ? h`<button data-tab="mine">Assigned to me</button>` : ''}<button data-tab="overdue">Overdue</button></div>
      <div data-table></div>`);
    let table;
    function show() {
      $$('[data-tab]', el).forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
      const q = { kind, ...(tab === 'mine' ? { mine: 1 } : {}), ...(tab === 'review' ? { approval_status: 'pending' } : {}), ...(tab === 'overdue' ? { overdue: 1 } : {}) };
      table = dataTable($('[data-table]', el), {
        endpoint: '/creatives', query: q, noun: k.noun, searchPlaceholder: `Search ${k.plural.toLowerCase()}…`,
        filters: [
          { name: 'production_status', label: 'Production', options: options(STATUS[k.prod]) },
          ...(tab !== 'review' ? [{ name: 'approval_status', label: 'Approval', options: options(STATUS.approval) }] : []),
          ...(tab !== 'mine' ? [{ name: 'assignee_id', label: k.person, options: opt(lk.assignable) }] : []),
          { name: 'client_id', label: 'Client', options: opt(lk.clients) }
        ],
        columns: [
          { label: k.Noun, sort: 'title', cls: 'title-cell', render: (c) => h`<div class="row gap-12"><span class="kind-ico ${kind}">${ic(k.icon)}</span><div style="min-width:0"><div class="truncate">${c.title}${c.revision ? h` <span class="tag">v${c.revision}</span>` : ''}</div><div class="sub truncate">${c.code}${c.category ? ` · ${c.category}` : ''}</div></div></div>` },
          { label: 'Client / project', hideSm: true, render: (c) => h`<div class="truncate small" style="max-width:200px">${c.client_name || '—'}</div><div class="xs muted truncate" style="max-width:200px">${c.project_name || ''}</div>` },
          { label: k.person, render: (c) => person(c.assignee_name, c.assignee_photo) },
          { label: 'Production', sort: 'status', render: (c) => badge(k.prod, c.production_status) },
          { label: 'Approval', render: (c) => badge('approval', c.approval_status) },
          { label: 'Deadline', sort: 'deadline', render: (c) => c.deadline ? h`<span class="nowrap ${c.is_overdue ? 'overdue-text' : ''}">${fmt.due(c.deadline)}</span>` : h`<span class="muted">—</span>` }
        ],
        rowHref: (c) => `${k.path}/${c.id}`,
        emptyTitle: tab === 'review' ? 'Nothing awaiting approval' : `No ${k.plural.toLowerCase()} yet`,
        emptyText: manage && tab === 'all' ? `Create a ${k.noun} job and assign it.` : '',
        onLoad: (d) => {
          const c = Object.fromEntries(d.counts.map(x => [x.status, x.n]));
          mount($('[data-counts]', el), h`
            ${kpi({ label: 'In production', value: (c.not_started || 0) + (c.editing || 0) + (c.internal_review || 0), iconName: k.icon })}
            ${kpi({ label: 'Awaiting approval', value: c.submitted_for_approval || 0, iconName: 'hourglass' })}
            ${kpi({ label: 'Revision required', value: c.revision_required || 0, iconName: 'refresh', alert: (c.revision_required || 0) > 0 })}
            ${kpi({ label: 'Approved', value: c.approved || 0, iconName: 'circleCheck' })}
            ${kpi({ label: 'Delivered', value: c.delivered || 0, iconName: 'send' })}`);
        }
      });
    }
    $$('[data-tab]', el).forEach(b => b.onclick = () => { tab = b.dataset.tab; show(); });
    $('[data-new]', el)?.addEventListener('click', async () => { const c = await openCreativeForm(kind); if (c) { toast(`${k.Noun} created`); navigate(`${k.path}/${c.id}`); } });
    show();
  };
}

function previewEmbed(url, kind) {
  if (!url) return h`<div class="preview"><div class="ph">${ic(kind === 'video' ? 'video' : 'image')}<span>No preview submitted yet</span></div></div>`;
  let u;
  try { u = new URL(url); } catch { return ''; }
  const drive = /drive\.google\.com\/file\/d\/([^/]+)/.exec(url);
  if (drive && !drive[1].startsWith('demo-')) return h`<div class="preview"><iframe src="${`https://drive.google.com/file/d/${drive[1]}/preview`}" allow="autoplay; fullscreen" allowfullscreen title="Preview"></iframe></div>`;
  const yt = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/.exec(url);
  if (yt) return h`<div class="preview"><iframe src="${`https://www.youtube.com/embed/${yt[1]}`}" allowfullscreen title="Preview"></iframe></div>`;
  const vm = /vimeo\.com\/(\d+)/.exec(url);
  if (vm) return h`<div class="preview"><iframe src="${`https://player.vimeo.com/video/${vm[1]}`}" allowfullscreen title="Preview"></iframe></div>`;
  if (/\.(mp4|webm|mov)(\?|$)/i.test(u.pathname)) return h`<div class="preview"><video src="${safeUrl(url)}" controls preload="metadata"></video></div>`;
  if (/\.(png|jpe?g|webp|gif)(\?|$)/i.test(u.pathname)) return h`<div class="preview" style="background:var(--surface-3)"><img src="${safeUrl(url)}" alt="Design preview"></div>`;
  return h`<div class="preview"><div class="ph">${ic(kind === 'video' ? 'play' : 'image')}<span>Preview is hosted externally</span><a class="btn sm" href="${safeUrl(url)}" target="_blank" rel="noopener noreferrer">${ic('external')} Open preview</a></div></div>`;
}

const STEPS = [['not_started', 'Assigned'], ['editing', 'In production'], ['internal_review', 'Internal review'], ['submitted_for_approval', 'Submitted'], ['revision_required', 'Revisions'], ['approved', 'Approved'], ['delivered', 'Delivered']];
function stepper(item, k) {
  const order = STEPS.map(s => s[0]);
  const cur = order.indexOf(item.production_status);
  return h`<div class="stepper">${STEPS.map(([key, label], i) => {
    let cls = i < cur ? 'done' : i === cur ? 'current' : '';
    if (key === 'revision_required' && cur > i && item.revision <= 1) cls = 'done';
    if (key === 'revision_required' && i === cur) cls += ' alert';
    const lbl = key === 'editing' && k.noun === 'design' ? 'Designing' : key === 'editing' ? 'Editing' : label;
    return h`<div class="step ${cls}"><span class="bullet">${i < cur ? ic('check') : ''}</span><span>${lbl}</span></div>`;
  })}</div>`;
}

function makeDetail(kind) {
  return async function detail({ el, params, setCrumbs, navigate }) {
    const k = K[kind];
    const id = +params.id;
    setCrumbs([{ label: k.title, href: k.path }, { label: 'Loading…' }]);
    mount(el, skeleton(6));
    let d;
    const load = async () => {
      try { d = await get(`/creatives/${id}`); if (d.item.kind !== kind) return navigate(`${K[d.item.kind].path}/${id}`, { replace: true }); render(); }
      catch (e) { mount(el, errorState(e)); el.querySelector('[data-retry]')?.addEventListener('click', load); }
    };
    function actions(c) {
      const out = [];
      if (c._isAssignee || c._canManage) {
        if (c.production_status === 'not_started') out.push(h`<button class="btn" data-prod="editing">${ic('play')} Start ${kind === 'video' ? 'editing' : 'designing'}</button>`);
        if (c.production_status === 'editing') out.push(h`<button class="btn" data-prod="internal_review">${ic('eye')} Internal review</button>`);
        if (!['approved', 'delivered'].includes(c.production_status) && c.approval_status !== 'pending') out.push(h`<button class="btn primary" data-submit>${ic('upload')} ${c.revision ? 'Submit revision' : 'Submit for approval'}</button>`);
      }
      if (c._canReview && c.approval_status === 'pending') out.push(h`<button class="btn" data-changes>${ic('refresh')} Request changes</button>`, h`<button class="btn good solid" data-approve>${ic('check')} Approve v${c.revision}</button>`);
      if (c._canManage && c.approval_status === 'approved' && c.production_status !== 'delivered') out.push(h`<button class="btn primary" data-deliver>${ic('send')} Mark delivered</button>`);
      if (c._canManage) out.push(h`<button class="btn" data-edit>${ic('edit')} Edit</button><button class="icon-btn" data-more aria-label="More">${ic('more')}</button>`);
      return out;
    }
    function render() {
      const c = d.item;
      setCrumbs([{ label: k.title, href: k.path }, { label: c.code }]);
      mount(el, h`
        <div class="detail-head"><div style="min-width:0"><div class="code">${c.code}${c.category ? ` · ${c.category}` : ''}</div><h1 class="mt-4">${c.title}</h1>
          <div class="row wrap mt-8"><span class="small muted">Production</span>${badge(k.prod, c.production_status)}<span class="small muted" style="margin-left:6px">Approval</span>${badge('approval', c.approval_status)}${c.revision ? h`<span class="tag">Revision ${c.revision}</span>` : ''}${c.is_overdue ? h`<span class="badge bad">Overdue</span>` : ''}</div></div>
          <div class="page-actions">${actions(c)}</div></div>
        <div class="card" style="margin-bottom:16px"><div class="card-body">${stepper(c, k)}</div></div>
        ${c.approval_status === 'changes_requested' && c.feedback ? h`<div class="notice warn" style="margin-bottom:16px">${ic('message')}<span><b>Changes requested on v${c.revision}:</b> ${c.feedback}</span></div>` : ''}
        ${c.approval_status === 'pending' && c._canReview ? h`<div class="notice info" style="margin-bottom:16px">${ic('hourglass')}<span>Version ${c.revision} is waiting for your decision.</span></div>` : ''}
        <div class="grid g-side">
          <div class="stack gap-16">
            <div class="card"><div class="card-head"><h2>Preview ${c.revision ? h`<span class="muted" style="font-weight:400">· v${c.revision}</span>` : ''}</h2>${c.preview_url ? linkOut(c.preview_url, 'Open in new tab') : ''}</div><div class="card-body">${previewEmbed(c.preview_url, kind)}</div></div>
            <div class="card"><div class="card-head"><div><h2>Revision history</h2><div class="sub">Every submission and decision</div></div></div><div class="card-body">
              ${d.submissions.length ? h`<div class="timeline">${d.submissions.map(s => h`<div class="tl-item"><div class="tl-dot ${s.decision === 'approved' ? 'good' : s.decision === 'changes_requested' ? 'warn' : 'accent'}"></div><div class="tl-body">
                <div class="row wrap"><b>Version ${s.revision}</b><span class="muted small">submitted by ${s.submitted_by_name || s.submitted_by_email} · ${fmt.datetime(s.submitted_at)}</span></div>
                ${s.note ? h`<div class="small mt-4">${s.note}</div>` : ''}<div class="small mt-4">${linkOut(s.preview_url, 'Preview link')}</div>
                ${s.decision ? h`<div class="notice ${s.decision === 'approved' ? 'good' : 'warn'} mt-8">${ic(s.decision === 'approved' ? 'circleCheck' : 'message')}<span><b>${s.decision === 'approved' ? 'Approved' : 'Changes requested'}</b> by ${s.decided_by_name || 'reviewer'} · ${fmt.datetime(s.decided_at)}${s.feedback ? h`<br>${s.feedback}` : ''}</span></div>` : h`<div class="mt-8">${badge('approval', 'pending')}</div>`}
              </div></div>`)}</div>` : empty('No submissions yet', `The ${k.person.toLowerCase()} submits a preview when ready.`, { iconName: 'upload', small: true })}
            </div></div>
            ${c.brief ? h`<div class="card"><div class="card-head"><h2>Brief</h2></div><div class="card-body"><div class="prose">${c.brief}</div></div></div>` : ''}
          </div>
          <div class="stack gap-16">
            <div class="card"><div class="card-head"><h2>Details</h2></div><div class="card-body"><dl class="props">
              <dt>${k.person}</dt><dd>${c.assignee_id ? person(c.assignee_name, c.assignee_photo, { href: `/employees/${c.assignee_id}` }) : h`<span class="muted">Unassigned</span>`}</dd>
              <dt>Reviewer</dt><dd>${c.reviewer_name || c.reviewer_email || h`<span class="muted">Assignee’s manager</span>`}</dd>
              <dt>Client</dt><dd>${c.client_id ? h`<a href="/clients/${c.client_id}">${c.client_name}</a>` : '—'}</dd>
              <dt>Project</dt><dd>${c.project_id ? h`<a href="/projects/${c.project_id}">${c.project_name}</a>` : '—'}</dd>
              <dt>Assigned</dt><dd>${fmt.date(c.assigned_date)}</dd>
              <dt>Deadline</dt><dd class="${c.is_overdue ? 'overdue-text' : ''}">${fmt.date(c.deadline)}</dd>
              <dt>Delivered</dt><dd>${fmt.date(c.delivery_date)}</dd>
            </dl></div></div>
            <div class="card"><div class="card-head"><h2>Files</h2></div><div class="card-body"><dl class="props">
              ${kind === 'video' ? h`<dt>Raw footage</dt><dd>${linkOut(c.raw_url, 'Raw footage')}</dd>` : ''}
              <dt>${kind === 'video' ? 'Editing file' : 'Source file'}</dt><dd>${linkOut(c.source_url, kind === 'video' ? 'Project file' : 'Source file')}</dd>
              <dt>Preview</dt><dd>${linkOut(c.preview_url, `Preview v${c.revision}`)}</dd>
              <dt>Final approved</dt><dd>${linkOut(c.final_url, `Final ${k.noun}`)}</dd>
            </dl>${c._isAssignee && !c._canManage ? h`<button class="btn sm mt-12" data-links>${ic('link')} Update working links</button>` : ''}</div></div>
            ${attachmentsCard('creative', id, d.attachments, { canAdd: c._isAssignee || c._canManage, reload: load, title: 'Attachments' })}
            <div class="card"><div class="card-head"><h2>Activity</h2></div><div class="card-body">${historyList(d.history)}</div></div>
          </div>
        </div>`);
    }
    on(el, 'click', '[data-prod]', async (e, b) => { try { await patch(`/creatives/${id}`, { production_status: b.dataset.prod }); toast('Status updated'); load(); } catch (err) { toastError(err); } });
    on(el, 'click', '[data-submit]', async () => { if (await openSubmitForm(d.item)) load(); });
    on(el, 'click', '[data-approve]', async () => {
      const r = await promptDialog({ title: `Approve version ${d.item.revision}?`, text: 'The preview becomes the final approved file. You can still mark delivery separately.', fields: [{ name: 'feedback', label: 'Comment (optional)', type: 'textarea', rows: 2 }], confirm: 'Approve',
        onSubmit: (v) => post(`/creatives/${id}/review`, { decision: 'approved', feedback: v.feedback }) });
      if (r) { toast('Approved'); load(); }
    });
    on(el, 'click', '[data-changes]', async () => {
      const r = await promptDialog({ title: 'Request changes', text: `Be specific — the ${K[kind].person.toLowerCase()} will see this on their workspace.`, fields: [{ name: 'feedback', label: 'What needs to change?', type: 'textarea', required: true, rows: 4 }], confirm: 'Send feedback',
        onSubmit: (v) => post(`/creatives/${id}/review`, { decision: 'changes_requested', feedback: v.feedback }) });
      if (r) { toast('Revision requested'); load(); }
    });
    on(el, 'click', '[data-deliver]', async () => {
      const r = await promptDialog({ title: 'Mark as delivered', fields: [{ name: 'final_url', label: 'Final file link', type: 'url', value: d.item.final_url || '' }, { name: 'delivery_date', label: 'Delivery date', type: 'date', value: todayIso() }], confirm: 'Mark delivered',
        onSubmit: (v) => post(`/creatives/${id}/deliver`, v) });
      if (r) { toast('Marked as delivered'); load(); }
    });
    on(el, 'click', '[data-edit]', async () => { if (await openCreativeForm(kind, d.item)) { toast('Saved'); load(); } });
    on(el, 'click', '[data-links]', async () => {
      const fields = [...(kind === 'video' ? [{ name: 'raw_url', label: 'Raw footage link', type: 'url', value: d.item.raw_url || '' }] : []), { name: 'source_url', label: kind === 'video' ? 'Editing file link' : 'Source file link', type: 'url', value: d.item.source_url || '' }];
      const r = await promptDialog({ title: 'Update working links', fields, onSubmit: (v) => patch(`/creatives/${id}`, v) });
      if (r) { toast('Links updated'); load(); }
    });
    on(el, 'click', '[data-more]', (e, b) => popMenu(b, [{ label: `Delete ${k.noun}`, icon: 'trash', onClick: async () => {
      if (await confirmDialog({ title: `Delete “${d.item.title}”?`, body: 'Its revision history will be removed too.', confirm: 'Delete', danger: true })) { try { await del(`/creatives/${id}`); toast('Deleted'); navigate(k.path); } catch (err) { toastError(err); } }
    } }]));
    await load();
  };
}

export const videoList = makeList('video');
export const designList = makeList('design');
export const videoDetail = makeDetail('video');
export const designDetail = makeDetail('design');
