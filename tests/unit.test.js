import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '../server/lib/validate.js';
import { toCsv, toXlsx } from '../server/lib/export.js';
import { hashPassword, verifyPassword, passwordProblem, RateLimiter } from '../server/lib/auth.js';
import { hoursBetween } from '../server/modules/workReports.js';

test('validate: trims, types, drops unknown fields, reports errors', () => {
  const out = validate({ name: { type: 'string', required: true }, n: { type: 'int', min: 1 }, d: { type: 'date' }, e: { type: 'enum', values: ['a', 'b'] } },
    { name: '  Ann ', n: '5', d: '2026-01-02', e: 'a', hacker: 'x' });
  assert.deepEqual(out, { name: 'Ann', n: 5, d: '2026-01-02', e: 'a' });
  assert.throws(() => validate({ name: { type: 'string', required: true } }, {}), /required/);
  assert.throws(() => validate({ u: { type: 'url' } }, { u: 'javascript:alert(1)' }));
  assert.throws(() => validate({ d: { type: 'date' } }, { d: '2026-13-45' }));
  assert.deepEqual(validate({ a: { type: 'string', required: true }, b: { type: 'int' } }, { b: 2 }, { partial: true }), { b: 2 });
});

test('hoursBetween handles normal and overnight shifts', () => {
  assert.equal(hoursBetween('09:00', '17:30'), 8.5);
  assert.equal(hoursBetween('22:00', '02:00'), 4);
  assert.equal(hoursBetween(null, '10:00'), null);
});

test('CSV escapes quotes/commas and neutralises formula injection', () => {
  const csv = toCsv([{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }], [{ a: '=HYPERLINK("x")', b: 'hello, "world"' }]);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes('"hello, ""world"""'));
});

test('XLSX writer produces a zip with the expected parts', () => {
  const buf = toXlsx('Test', [{ key: 'a', label: 'A & B' }], [{ a: 1 }, { a: '<x>' }]);
  assert.equal(buf.subarray(0, 4).toString('hex'), '504b0304');
  const s = buf.toString('utf8');
  assert.ok(s.includes('[Content_Types].xml') && s.includes('A &amp; B') && s.includes('&lt;x&gt;'));
});

test('password hashing and policy', () => {
  const h = hashPassword('CorrectHorse9');
  assert.ok(verifyPassword('CorrectHorse9', h));
  assert.ok(!verifyPassword('wrong', h));
  assert.notEqual(hashPassword('CorrectHorse9'), h, 'salted');
  assert.ok(passwordProblem('short1'));
  assert.ok(passwordProblem('onlyletterslong'));
  assert.equal(passwordProblem('Letters12345'), null);
});

test('rate limiter allows up to the limit then blocks', () => {
  const rl = new RateLimiter(3, 1000);
  assert.ok(rl.hit('k') && rl.hit('k') && rl.hit('k'));
  assert.ok(!rl.hit('k'));
  assert.ok(rl.hit('other'));
});
