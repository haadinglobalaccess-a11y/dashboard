// Profile photos uploaded to this app are stored in the `photos` table and referenced as /api/photos/<name>.
// Photos uploaded before that table existed are still read from <uploadDir>/photos.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { get, run } from '../db.js';
import { config } from '../config.js';
import { PHOTO_PATH } from './validate.js';

export const PHOTO_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
export const PHOTO_MAX_MB = 4; // some hosts reject request bodies above 4.5 MB; the browser shrinks photos far below this
const oldFile = (name) => path.join(config.uploadDir, 'photos', path.basename(name));

/** Store a photo and return the address to put in employees.photo_url. */
export function savePhoto(mime, buf) {
  const name = crypto.randomBytes(16).toString('hex') + PHOTO_TYPES[mime];
  run('INSERT INTO photos (name, mime, data) VALUES (?, ?, ?)', name, mime, buf);
  return `/api/photos/${name}`;
}

export function readPhoto(name) {
  const row = get('SELECT mime, data FROM photos WHERE name = ?', name);
  if (row) return { type: row.mime, buffer: Buffer.from(row.data) };
  if (!fs.existsSync(oldFile(name))) return null;
  return { type: Object.keys(PHOTO_TYPES).find(t => name.endsWith(PHOTO_TYPES[t])), buffer: fs.readFileSync(oldFile(name)) };
}

/** Delete a previously uploaded photo once no employee uses it (outside links are left alone). */
export function removeOwnPhoto(url) {
  if (!url || !PHOTO_PATH.test(url)) return;
  if (get('SELECT id FROM employees WHERE photo_url = ?', url)) return;
  run('DELETE FROM photos WHERE name = ?', path.basename(url));
  fs.rm(oldFile(url), { force: true }, () => {});
}
