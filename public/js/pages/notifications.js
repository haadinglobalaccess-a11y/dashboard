import { get, post } from '../api.js';
import { h, ic, mount, $, $$, on, fmt, empty, errorState, skeleton, toast, toastError } from '../ui.js';

const TYPE = {
  'task.assigned': ['tasks', 'Assigned'], 'deadline.soon': ['calendar', 'Deadline'], 'task.overdue': ['alert', 'Overdue'], 'work.submitted': ['report', 'Submitted'],
  'approval.requested': ['hourglass', 'Approval'], 'work.approved': ['circleCheck', 'Approved'], 'revision.requested': ['refresh', 'Revision'], 'project.updated': ['folder', 'Project'],
  'project.assigned': ['folder', 'Project'], 'task.comment': ['message', 'Comment']
};
const TONE = { 'task.overdue': 'bad', 'revision.requested': 'warn', 'work.approved': 'good', 'approval.requested': 'accent' };

export default async function notifications({ el, setCrumbs, setUnread, navigate }) {
  setCrumbs([{ label: 'Notifications' }]);
  let filter = 'all', page = 1;
  mount(el, h`<div class="page-head"><div><h1>Notifications</h1><p class="desc">Assignments, deadlines, submissions and approval decisions that involve you.</p></div>
    <div class="page-actions"><button class="btn" data-readall>${ic('check')} Mark all as read</button></div></div>
    <div class="toolbar"><div class="seg">${[['all', 'All'], ['unread', 'Unread'], ['approval', 'Approvals'], ['task', 'Tasks'], ['work', 'Work']].map(([k, l]) => h`<button data-f="${k}" class="${k === filter ? 'on' : ''}">${l}</button>`)}</div></div>
    <div data-list>${skeleton(6)}</div>`);
  const box = $('[data-list]', el);
  let rows = [];
  async function load() {
    $$('[data-f]', el).forEach(b => b.classList.toggle('on', b.dataset.f === filter));
    try {
      const d = await get('/notifications', { unread: filter === 'unread' ? 1 : '', type: ['approval', 'task', 'work'].includes(filter) ? filter : '', page, pageSize: 30 });
      rows = d.rows;
      setUnread(d.unread);
      const pages = Math.ceil(d.total / 30);
      mount(box, rows.length ? h`<div class="card"><div class="card-body flush"><div class="list">${rows.map((n, i) => {
        const [icon] = TYPE[n.type] || ['bell'];
        return h`<a class="list-item" href="${n.link || '#'}" data-i="${i}" style="${n.read_at ? '' : 'background:color-mix(in srgb, var(--accent-soft) 55%, transparent)'}"><span class="kind-ico" style="${TONE[n.type] ? `background:var(--${TONE[n.type]}-soft);color:var(--${TONE[n.type]})` : ''}">${ic(icon)}</span>
          <div class="grow" style="min-width:0"><div class="main-t" style="${n.read_at ? 'font-weight:450' : ''}">${n.title}</div>${n.body ? h`<div class="meta truncate">${n.body}</div>` : ''}<div class="meta">${fmt.ago(n.created_at)}</div></div>
          ${n.read_at ? '' : h`<button class="btn sm ghost" data-read="${n.id}" title="Mark as read">${ic('check')}</button>`}</a>`;
      })}</div></div>${pages > 1 ? h`<div class="table-foot"><span>Page ${page} of ${pages}</span><div class="pager"><button class="btn sm" data-p="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Previous</button><button class="btn sm" data-p="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next</button></div></div>` : ''}</div>`
        : empty(filter === 'unread' ? 'You’re all caught up' : 'No notifications', 'You’ll be notified about assignments, deadlines and approvals.', { iconName: 'bell' }));
    } catch (e) { mount(box, errorState(e)); box.querySelector('[data-retry]')?.addEventListener('click', load); }
  }
  on(box, 'click', '[data-read]', async (e, b) => { e.preventDefault(); e.stopPropagation(); try { await post(`/notifications/${b.dataset.read}/read`); load(); } catch (err) { toastError(err); } });
  box.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-i]');
    if (!a || e.target.closest('[data-read]')) return;
    e.preventDefault();
    e.stopPropagation();
    const n = rows[+a.dataset.i];
    if (!n.read_at) await post(`/notifications/${n.id}/read`).catch(() => {});
    if (n.link) navigate(n.link); else load();
  }, true);
  on(el, 'click', '[data-p]', (e, b) => { if (!b.disabled) { page = +b.dataset.p; load(); } });
  $$('[data-f]', el).forEach(b => b.onclick = () => { filter = b.dataset.f; page = 1; load(); });
  $('[data-readall]', el).onclick = async () => { try { const r = await post('/notifications/read-all'); toast(`${r.updated} marked as read`); load(); } catch (e) { toastError(e); } };
  await load();
}
