// Attachments: Drive/other links and small uploaded files. Every read and write checks that the
// user can access the record the attachment belongs to.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { get, all, insert, run } from '../db.js';
import { config } from '../config.js';
import { bad, notFound, forbidden, readBody } from '../lib/http.js';
import { validate, PHOTO_PATH } from '../lib/validate.js';
import { PHOTO_TYPES, PHOTO_MAX_MB, photoDir, removeOwnPhoto } from '../lib/photos.js';
import { audit } from '../lib/audit.js';
import { managesEmployee } from '../lib/rbac.js';
import { taskScope } from './tasks.js';
import { projectScope } from './projects.js';
import { creativeScope } from './creatives.js';
import { clientScope } from './clients.js';
import { ownsPersonal, viewsPersonal } from '../lib/personal.js';

const ALLOWED = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif',
  'application/pdf': '.pdf', 'text/plain': '.txt', 'text/csv': '.csv', 'application/zip': '.zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'video/mp4': '.mp4', 'audio/mpeg': '.mp3'
};
const ENTITIES = ['task', 'project', 'creative', 'client', 'employee', 'personal'];

function canView(actor, entity, id) {
  const check = (sc, table, alias) => !!get(`SELECT ${alias}.id FROM ${table} ${alias} WHERE ${alias}.id = ? AND ${sc.sql}`, id, ...sc.params);
  switch (entity) {
    case 'personal': return viewsPersonal(actor, id);
    case 'task': return check(taskScope(actor), 'tasks', 't');
    case 'project': return check(projectScope(actor), 'projects', 'p');
    case 'creative': return check(creativeScope(actor, 'cr'), 'creatives', 'cr');
    case 'client': return check(clientScope(actor), 'clients', 'c');
    case 'employee': return id === actor.employeeId || managesEmployee(actor, id);
    default: return false;
  }
}
function canAttach(actor, entity, id) {
  if (entity === 'personal') return ownsPersonal(actor, id);
  if (!canView(actor, entity, id)) return false;
  if (entity === 'client') return actor.can('clients.manage');
  if (entity === 'employee') return managesEmployee(actor, id);
  return true; // participants of tasks/projects/creatives may attach work
}

// Magic-byte sniffing so a renamed executable can't pass as an image/pdf.
function sniffOk(mime, buf) {
  const hex = buf.subarray(0, 8).toString('hex');
  if (mime === 'image/png') return hex.startsWith('89504e47');
  if (mime === 'image/jpeg') return hex.startsWith('ffd8ff');
  if (mime === 'image/gif') return hex.startsWith('47494638');
  if (mime === 'image/webp') return buf.subarray(8, 12).toString() === 'WEBP';
  if (mime === 'application/pdf') return buf.subarray(0, 5).toString() === '%PDF-';
  if (mime.includes('openxmlformats') || mime === 'application/zip') return hex.startsWith('504b0304');
  if (mime === 'video/mp4') return buf.subarray(4, 8).toString() === 'ftyp';
  return true;
}

export default function (r) {
  r.get('/api/attachments', (ctx) => {
    const entity = ctx.query.get('entity'), id = +ctx.query.get('entity_id');
    if (!ENTITIES.includes(entity) || !canView(ctx.actor, entity, id)) throw notFound();
    return all('SELECT id, kind, label, url, mime, size, created_at FROM attachments WHERE entity = ? AND entity_id = ? ORDER BY id DESC', entity, id);
  });

  r.post('/api/attachments', async (ctx) => {
    const data = validate({
      entity: { type: 'enum', values: ENTITIES, required: true }, entity_id: { type: 'id', required: true },
      label: { type: 'string', required: true, max: 150 }, url: { type: 'url', required: true, label: 'Link' }
    }, await ctx.body());
    if (!canAttach(ctx.actor, data.entity, data.entity_id)) throw forbidden();
    const id = insert('attachments', { ...data, kind: 'link', created_by: ctx.actor.id });
    if (data.entity !== 'personal') audit(ctx, 'attachment.added', data.entity, data.entity_id, `Attached link “${data.label}”`);
    return get('SELECT id, kind, label, url, created_at FROM attachments WHERE id = ?', id);
  });

  r.post('/api/files', async (ctx) => {
    const q = ctx.query;
    const entity = q.get('entity'), entityId = +q.get('entity_id');
    const name = String(q.get('name') || 'file').slice(0, 150);
    const mime = String(ctx.req.headers['content-type'] || '').split(';')[0].trim();
    if (!ENTITIES.includes(entity) || !Number.isInteger(entityId)) throw bad('Invalid target record.');
    if (!ALLOWED[mime]) throw bad('This file type is not allowed. Upload images, PDFs, Office files, ZIP, MP4 or MP3 — or attach a Google Drive link instead.');
    if (!canAttach(ctx.actor, entity, entityId)) throw forbidden();
    const buf = await readBody(ctx.req, config.maxUploadMb * 1024 * 1024);
    if (!buf.length) throw bad('The file is empty.');
    if (!sniffOk(mime, buf)) throw bad('The file contents do not match its type.');
    fs.mkdirSync(config.uploadDir, { recursive: true });
    const stored = crypto.randomBytes(16).toString('hex') + ALLOWED[mime];
    fs.writeFileSync(path.join(config.uploadDir, stored), buf);
    const id = insert('attachments', { entity, entity_id: entityId, kind: 'file', label: name, stored_name: stored, mime, size: buf.length, created_by: ctx.actor.id });
    if (entity !== 'personal') audit(ctx, 'attachment.uploaded', entity, entityId, `Uploaded file “${name}”`, { size: buf.length, mime });
    return get('SELECT id, kind, label, mime, size, created_at FROM attachments WHERE id = ?', id);
  });

  r.get('/api/files/:id', (ctx) => {
    const a = get("SELECT * FROM attachments WHERE id = ? AND kind = 'file'", +ctx.params.id);
    if (!a || !canView(ctx.actor, a.entity, a.entity_id)) throw notFound();
    const file = path.join(config.uploadDir, path.basename(a.stored_name));
    if (!fs.existsSync(file)) throw notFound('File is missing from storage.');
    const inline = ctx.query.get('inline') === '1' && a.mime.startsWith('image/');
    return { __file: true, type: a.mime, name: a.label, inline, buffer: fs.readFileSync(file) };
  });

  // Profile photos: the person themself, or a manager of theirs, can upload one. Every signed-in
  // user can see photos (they appear as avatars across the app); the file names are random.
  r.post('/api/employees/:id/photo', async (ctx) => {
    const id = +ctx.params.id;
    const emp = get('SELECT id, full_name, photo_url FROM employees WHERE id = ?', id);
    if (!emp) throw notFound('Employee not found.');
    const self = ctx.actor.employeeId === id;
    if (!self && !(ctx.actor.can('employees.manage') && managesEmployee(ctx.actor, id))) throw forbidden();
    const mime = String(ctx.req.headers['content-type'] || '').split(';')[0].trim();
    if (!PHOTO_TYPES[mime]) throw bad('Upload a JPG, PNG or WebP picture.');
    const buf = await readBody(ctx.req, PHOTO_MAX_MB * 1024 * 1024);
    if (!buf.length) throw bad('The picture is empty.');
    if (!sniffOk(mime, buf)) throw bad('The file is not a valid picture.');
    const dir = photoDir();
    fs.mkdirSync(dir, { recursive: true });
    const stored = crypto.randomBytes(16).toString('hex') + PHOTO_TYPES[mime];
    fs.writeFileSync(path.join(dir, stored), buf);
    const url = `/api/photos/${stored}`;
    run("UPDATE employees SET photo_url = ?, updated_at = datetime('now') WHERE id = ?", url, id);
    removeOwnPhoto(emp.photo_url);
    audit(ctx, 'employee.photo_uploaded', 'employee', id, self ? 'Uploaded own profile photo' : `Uploaded profile photo for ${emp.full_name}`, { size: buf.length, mime });
    return { photo_url: url };
  });

  r.get('/api/photos/:name', (ctx) => {
    const name = String(ctx.params.name);
    if (!PHOTO_PATH.test(`/api/photos/${name}`)) throw notFound();
    const file = path.join(photoDir(), name);
    if (!fs.existsSync(file)) throw notFound();
    const type = Object.keys(PHOTO_TYPES).find(t => name.endsWith(PHOTO_TYPES[t]));
    return { __file: true, type, name, inline: true, cache: 'private, max-age=604800, immutable', buffer: fs.readFileSync(file) };
  });

  r.delete('/api/attachments/:id', (ctx) => {
    const a = get('SELECT * FROM attachments WHERE id = ?', +ctx.params.id);
    if (!a || !canView(ctx.actor, a.entity, a.entity_id)) throw notFound();
    if (a.entity === 'personal' && !ownsPersonal(ctx.actor, a.entity_id)) throw forbidden();
    if (a.created_by !== ctx.actor.id && !ctx.actor.isLead) throw forbidden('Only the uploader or a manager can remove this.');
    run('DELETE FROM attachments WHERE id = ?', a.id);
    if (a.stored_name) fs.rm(path.join(config.uploadDir, path.basename(a.stored_name)), { force: true }, () => {});
    if (a.entity !== 'personal') audit(ctx, 'attachment.removed', a.entity, a.entity_id, `Removed “${a.label}”`);
    return { ok: true };
  });
}
