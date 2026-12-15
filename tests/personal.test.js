import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, as } from './helpers.js';

let app, owner, peer, other, admin, manager;
before(async () => {
  app = await startApp();
  [owner, peer, other, admin, manager] = await Promise.all(['omar', 'hina', 'ali', 'admin', 'manager'].map(n => as(app.base, `${n}@northwind.test`)));
});
after(async () => app.stop());
const make = async (client = owner, title = 'Private source data') => {
  const r = await client.post('/personal/items', { title, content: 'Confidential notes', url: 'https://drive.google.com/example', owner_id: admin.me.user.id });
  assert.equal(r.status, 200);
  assert.equal(r.data.owner_id, client.me.user.id);
  return r.data;
};

test('private data is isolated, including from administrators and managers', async () => {
  const item = await make();
  for (const client of [peer, other, admin, manager]) {
    assert.equal((await client.get(`/personal/items/${item.id}`)).status, 404);
    assert.ok(!(await client.get('/personal/items')).data.some(i => i.id === item.id));
    assert.equal((await client.patch(`/personal/items/${item.id}`, { title: 'Stolen' })).status, 404);
    assert.equal((await client.del(`/personal/items/${item.id}`)).status, 404);
    assert.equal((await client.post(`/personal/items/${item.id}/shares`, { user_id: client.me.user.id })).status, 404);
  }
  const people = (await peer.get('/people')).data;
  assert.ok(people.some(p => p.id === admin.me.user.id), 'includes accounts without an employee');
  for (const p of people) assert.deepEqual(Object.keys(p).sort(), ['id', 'name', 'role', 'roleLabel', 'designation', 'department'].sort());
  assert.equal((await owner.post('/personal/items', { title: 'Unsafe', url: 'javascript:alert(1)' })).status, 400);
});

test('direct sharing is read-only and revocation blocks item and attachment downloads', async () => {
  const item = await make();
  const upload = await owner.req('POST', `/files?entity=personal&entity_id=${item.id}&name=secret.txt`, Buffer.from('private file'), { headers: { 'Content-Type': 'text/plain' } });
  assert.equal(upload.status, 200);
  const fileId = upload.data.id;
  assert.equal((await admin.get(`/files/${fileId}`)).status, 404);
  assert.equal((await peer.get(`/attachments?entity=personal&entity_id=${item.id}`)).status, 404);
  assert.equal((await owner.post(`/personal/items/${item.id}/shares`, { user_id: peer.me.user.id })).status, 200);
  assert.equal((await owner.post(`/personal/items/${item.id}/shares`, { user_id: peer.me.user.id })).status, 200);
  assert.equal((await peer.get(`/personal/items/${item.id}`)).data.content, 'Confidential notes');
  assert.equal((await peer.get(`/files/${fileId}`)).data, 'private file');
  assert.equal((await peer.get(`/attachments?entity=personal&entity_id=${item.id}`)).data.length, 1);
  assert.equal((await peer.patch(`/personal/items/${item.id}`, { title: 'Overwrite' })).status, 404);
  assert.equal((await peer.post('/attachments', { entity: 'personal', entity_id: item.id, label: 'Bad', url: 'https://example.com' })).status, 403);
  assert.equal((await peer.del(`/attachments/${fileId}`)).status, 403);
  assert.equal((await peer.post(`/personal/items/${item.id}/shares`, { user_id: other.me.user.id })).status, 404);
  assert.equal((await other.get(`/personal/items/${item.id}`)).status, 404);
  assert.equal((await owner.del(`/personal/items/${item.id}/shares/${peer.me.user.id}`)).status, 200);
  assert.equal((await peer.get(`/personal/items/${item.id}`)).status, 404);
  assert.equal((await peer.get(`/files/${fileId}`)).status, 404);
  assert.equal((await peer.get(`/attachments?entity=personal&entity_id=${item.id}`)).status, 404);
  assert.ok(!JSON.stringify((await admin.get('/audit')).data).includes('secret.txt'), 'no private file names in admin audit');
});

test('only owner resolves requests and approval shares exactly selected items atomically', async () => {
  const chosen = await make(), untouched = await make(), foreign = await make(other);
  const request = await peer.post('/personal/requests', { owner_id: owner.me.user.id, message: 'Please share the source files.' });
  assert.equal(request.status, 200);
  const id = request.data.id;
  assert.equal((await peer.post('/personal/requests', { owner_id: owner.me.user.id, message: 'Again' })).status, 400);
  assert.ok(!(await admin.get('/personal/requests')).data.some(r => r.id === id));
  for (const client of [peer, other, admin]) assert.equal((await client.post(`/personal/requests/${id}/resolve`, { status: 'approved', item_ids: [chosen.id] })).status, 404);
  assert.equal((await owner.post(`/personal/requests/${id}/resolve`, { status: 'approved', item_ids: [] })).status, 400);
  assert.equal((await owner.post(`/personal/requests/${id}/resolve`, { status: 'approved', item_ids: [chosen.id, foreign.id] })).status, 404);
  assert.equal((await peer.get(`/personal/items/${chosen.id}`)).status, 404);
  assert.equal((await owner.post(`/personal/requests/${id}/resolve`, { status: 'approved', item_ids: [chosen.id] })).status, 200);
  assert.equal((await peer.get(`/personal/items/${chosen.id}`)).status, 200);
  assert.equal((await peer.get(`/personal/items/${untouched.id}`)).status, 404);
  assert.equal((await owner.post(`/personal/requests/${id}/resolve`, { status: 'approved', item_ids: [untouched.id] })).status, 404);
  await owner.del(`/personal/items/${chosen.id}`);
  assert.equal((await peer.get(`/personal/items/${chosen.id}`)).status, 404);
  assert.equal(app.db.get('SELECT COUNT(*) n FROM personal_shares WHERE item_id = ?', chosen.id).n, 0);
});

test('decline, cancellation and invalid recipients never grant access', async () => {
  const request = await other.post('/personal/requests', { owner_id: owner.me.user.id, message: 'Need a file' });
  assert.equal((await owner.post(`/personal/requests/${request.data.id}/resolve`, { status: 'declined' })).status, 200);
  const next = await other.post('/personal/requests', { owner_id: owner.me.user.id, message: 'Need a different file' });
  assert.equal((await owner.post(`/personal/requests/${next.data.id}/cancel`)).status, 404);
  assert.equal((await other.post(`/personal/requests/${next.data.id}/cancel`)).status, 200);
  assert.equal((await owner.post(`/personal/requests/${next.data.id}/resolve`, { status: 'approved', item_ids: [1] })).status, 404);
  const item = await make();
  assert.equal((await owner.post(`/personal/items/${item.id}/shares`, { user_id: owner.me.user.id })).status, 400);
  assert.equal((await owner.post(`/personal/items/${item.id}/shares`, { user_id: 999999 })).status, 404);
  app.db.run("UPDATE users SET status = 'disabled' WHERE id = ?", other.me.user.id);
  assert.equal((await owner.post(`/personal/items/${item.id}/shares`, { user_id: other.me.user.id })).status, 404);
});
