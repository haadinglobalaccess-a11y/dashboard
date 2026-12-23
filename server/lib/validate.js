// Declarative input validation. Unknown fields are dropped; strings are trimmed;
// all values are type-checked so only clean data reaches the database.
import { bad } from './http.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PHOTO_PATH = /^\/api\/photos\/[a-f0-9]{32}\.(jpg|png|webp)$/;

function check(name, spec, raw) {
  const label = spec.label || name;
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '') || (Array.isArray(raw) && !raw.length && spec.required)) {
    if (spec.required) return { error: `${label} is required.` };
    return { value: spec.type === 'ids' ? [] : spec.type === 'bool' ? 0 : null };
  }
  switch (spec.type) {
    case 'string':
    case 'text': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return { error: `${label} must be text.` };
      const v = String(raw).trim();
      const max = spec.max || (spec.type === 'text' ? 5000 : 200);
      if (v.length > max) return { error: `${label} must be at most ${max} characters.` };
      if (spec.min && v.length < spec.min) return { error: `${label} must be at least ${spec.min} characters.` };
      return { value: v };
    }
    case 'email': {
      const v = String(raw).trim().toLowerCase();
      if (!EMAIL.test(v) || v.length > 200) return { error: `${label} must be a valid email address.` };
      return { value: v };
    }
    case 'photo': // a link, or a photo uploaded to this app (/api/photos/<random>.<ext>)
      if (PHOTO_PATH.test(String(raw).trim())) return { value: String(raw).trim() };
    // falls through
    case 'url': {
      const v = String(raw).trim();
      let u;
      try { u = new URL(v); } catch { return { error: `${label} must be a full link starting with https://` }; }
      if (!['http:', 'https:'].includes(u.protocol)) return { error: `${label} must be an http(s) link.` };
      if (v.length > 2000) return { error: `${label} is too long.` };
      return { value: v };
    }
    case 'int':
    case 'id': {
      const v = Number(raw);
      if (!Number.isInteger(v)) return { error: `${label} must be a whole number.` };
      if (spec.min !== undefined && v < spec.min) return { error: `${label} must be at least ${spec.min}.` };
      if (spec.max !== undefined && v > spec.max) return { error: `${label} must be at most ${spec.max}.` };
      if (spec.type === 'id' && v < 1) return { error: `${label} is invalid.` };
      return { value: v };
    }
    case 'number': {
      const v = Number(raw);
      if (!Number.isFinite(v)) return { error: `${label} must be a number.` };
      if (spec.min !== undefined && v < spec.min) return { error: `${label} must be at least ${spec.min}.` };
      if (spec.max !== undefined && v > spec.max) return { error: `${label} must be at most ${spec.max}.` };
      return { value: v };
    }
    case 'date': {
      const v = String(raw).trim();
      if (!DATE.test(v) || Number.isNaN(Date.parse(v + 'T00:00:00Z'))) return { error: `${label} must be a date (YYYY-MM-DD).` };
      return { value: v };
    }
    case 'time': {
      const v = String(raw).trim().slice(0, 5);
      if (!TIME.test(v)) return { error: `${label} must be a time (HH:MM).` };
      return { value: v };
    }
    case 'enum': {
      const v = String(raw);
      if (!spec.values.includes(v)) return { error: `${label} must be one of: ${spec.values.join(', ')}.` };
      return { value: v };
    }
    case 'bool':
      return { value: raw === true || raw === 'true' || raw === 1 || raw === '1' ? 1 : 0 };
    case 'ids': {
      const arr = Array.isArray(raw) ? raw : [raw];
      const v = [...new Set(arr.map(Number))];
      if (v.some(n => !Number.isInteger(n) || n < 1)) return { error: `${label} contains an invalid id.` };
      if (v.length > 100) return { error: `${label} has too many entries.` };
      return { value: v };
    }
    default:
      throw new Error(`Unknown validation type ${spec.type}`);
  }
}

const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/**
 * @param {object} schema  { field: { type, required, ... } }
 * @param {object} input   raw request body
 * @param {{partial?: boolean}} opts  partial=true for updates: only provided fields are checked
 */
export function validate(schema, input, { partial = false } = {}) {
  const out = {};
  const errors = {};
  for (const [name, spec] of Object.entries(schema)) {
    if (partial && !(name in input)) continue;
    // In an update, clearing a field that can never be empty (a status, a priority, progress…) means
    // "leave it as it is" — otherwise the database rejects the NULL and the save fails.
    if (partial && (spec.type === 'enum' || spec.keepIfBlank) && isBlank(input[name])) continue;
    const r = check(name, partial ? { ...spec, required: spec.required && spec.requiredOnUpdate !== false } : spec, input[name]);
    if (r.error) errors[name] = r.error;
    else out[name] = r.value;
  }
  if (Object.keys(errors).length) throw bad(Object.values(errors)[0], errors);
  return out;
}

export function pageParams(q) {
  const page = Math.max(1, parseInt(q.get('page') || '1', 10) || 1);
  const size = Math.min(200, Math.max(1, parseInt(q.get('pageSize') || '25', 10) || 25));
  return { page, size, offset: (page - 1) * size };
}

/** Safe ORDER BY from a whitelist: ?sort=deadline&dir=desc */
export function sortClause(q, allowed, fallback) {
  const s = q.get('sort');
  const dir = q.get('dir') === 'desc' ? 'DESC' : 'ASC';
  if (s && allowed[s]) return `ORDER BY ${allowed[s]} ${dir} NULLS LAST`;
  return `ORDER BY ${fallback}`;
}
