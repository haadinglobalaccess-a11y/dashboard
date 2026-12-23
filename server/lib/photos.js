// Profile photos uploaded to this app live in <uploadDir>/photos and are referenced as /api/photos/<name>.
import fs from 'node:fs';
import path from 'node:path';
import { get } from '../db.js';
import { config } from '../config.js';
import { PHOTO_PATH } from './validate.js';

export const PHOTO_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
export const PHOTO_MAX_MB = 5;
export const photoDir = () => path.join(config.uploadDir, 'photos');

/** Delete a previously uploaded photo file once no employee uses it (outside links are left alone). */
export function removeOwnPhoto(url) {
  if (!url || !PHOTO_PATH.test(url)) return;
  if (get('SELECT id FROM employees WHERE photo_url = ?', url)) return;
  fs.rm(path.join(photoDir(), path.basename(url)), { force: true }, () => {});
}
