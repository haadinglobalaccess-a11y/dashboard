// Project checks with no dependencies:
//  1. Syntax-checks every JavaScript file (node --check).
//  2. Lint rules that matter for this codebase's security model.
// Run: npm run check   (or npm run lint for rules only)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lintOnly = process.argv.includes('--lint-only');
const files = [];
(function walk(d) {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', 'data', '.git'].includes(f.name)) continue;
    const p = path.join(d, f.name);
    if (f.isDirectory()) walk(p); else if (/\.(js|html)$/.test(f.name)) files.push(p);
  }
})(ROOT);

const problems = [];
const RULES = [
  { re: /\beval\s*\(|new Function\s*\(/, msg: 'eval/new Function is not allowed', where: /\.js$/ },
  { re: /\son(click|load|error|submit|change|input|mouseover)\s*=\s*["']/i, msg: 'inline event handler attribute (blocked by CSP)', where: /public\/.*\.(js|html)$/ },
  { re: /document\.write\(/, msg: 'document.write is not allowed', where: /\.js$/ },
  { re: /console\.log\(/, msg: 'use the structured logger instead of console.log', where: /server\/(?!cli\.js|seed\.js).*\.js$/ },
  { re: /\bdebugger\b/, msg: 'debugger statement', where: /^(server|public)\/.*\.js$/ },
  { re: /\.innerHTML\s*=\s*`/, msg: 'assign innerHTML only from the escaping h`` template (use mount())', where: /public\/.*\.js$/ }
];

for (const f of files) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const src = fs.readFileSync(f, 'utf8');
  if (!lintOnly && f.endsWith('.js')) {
    try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
    catch (e) { problems.push(`${rel}: syntax error\n${e.stderr}`); }
  }
  src.split('\n').forEach((line, i) => {
    for (const r of RULES) if (r.msg && r.where.test(rel) && r.re.test(line)) problems.push(`${rel}:${i + 1}  ${r.msg}`);
    if (/\.js$/.test(rel) && rel.startsWith('server/') && /\b(all|get|run)\(`[^`]*\$\{(?!sc|ts|cs|ps|es|ws|ls|w\b|where|SELECT|BASE|order|bucket|alias|col|marks|m\b|mine|me\b|seeAll|lead|sc2|trs|crs|cls|ds|assignable|empScope|table|sets\.|alias|sc\.sql)/.test(line)) {
      problems.push(`${rel}:${i + 1}  possible SQL string interpolation — use ? parameters`);
    }
  });
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\n✖ ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`✔ ${files.length} files checked${lintOnly ? ' (lint rules)' : ' (syntax + lint rules)'} — no problems`);
