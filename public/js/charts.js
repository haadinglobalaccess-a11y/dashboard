// Small SVG chart kit: bars (grouped/stacked), line/area, donut, horizontal bars.
// Follows the data-viz rules: thin marks, one axis, recessive grid, fixed categorical order,
// legend for 2+ series, hover tooltips, and a table view for every chart.
import { h, raw, esc, showTip, hideTip } from './ui.js';

export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)'];

function niceMax(v) {
  if (v <= 0) return 4;
  if (v <= 40) return Math.ceil(v / 4) * 4; // whole-number ticks for small counts
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return Math.max(4, step * p);
}
const ticks = (max, n = 4) => Array.from({ length: n + 1 }, (_, i) => Math.round((max / n) * i * 100) / 100);

function legend(series) {
  if (series.length < 2) return '';
  return h`<div class="chart-legend">${series.map((s, i) => h`<span><i style="background:${raw(s.color || SERIES[i])}"></i>${s.name}</span>`)}</div>`;
}
function tableView(labels, series, fmtV = (v) => v) {
  return h`<details class="view-table"><summary>View as table</summary><div class="table-wrap"><table class="table"><thead><tr><th></th>${series.map(s => h`<th>${s.name}</th>`)}</tr></thead>
    <tbody>${labels.map((l, i) => h`<tr><td>${l}</td>${series.map(s => h`<td class="tnum">${fmtV(s.values[i])}</td>`)}</tr>`)}</tbody></table></div></details>`;
}
function tipHtml(title, series, i, fmtV) {
  return h`<div class="tt-title">${title}</div>${series.map((s, k) => h`<div class="tt-row"><span><i style="background:${raw(s.color || SERIES[k])}"></i>${s.name}</span><b>${fmtV(s.values[i])}</b></div>`)}`;
}
function bindHover(el, svg, count, getTitle, series, fmtV, onIndex) {
  svg.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const hit = e.target.closest('[data-idx]');
    if (!hit) { hideTip(); onIndex?.(-1); return; }
    const i = +hit.dataset.idx;
    onIndex?.(i);
    showTip(e.clientX, e.clientY, tipHtml(getTitle(i), series, i, fmtV));
    void r;
  });
  svg.addEventListener('mouseleave', () => { hideTip(); onIndex?.(-1); });
}

const widthOf = (el) => Math.max(300, Math.round(el.clientWidth || el.getBoundingClientRect().width || 640));

export function barChart(el, { labels, series, stacked = false, height = 220, fmtV = (v) => v, short = (l) => l }) {
  const W = widthOf(el), H = height, padL = 32, padB = 26, padT = 8, padR = 4;
  const iw = W - padL - padR, ih = H - padT - padB;
  const totals = labels.map((_, i) => stacked ? series.reduce((a, s) => a + (s.values[i] || 0), 0) : Math.max(...series.map(s => s.values[i] || 0)));
  const max = niceMax(Math.max(...totals, 0));
  const band = iw / labels.length;
  const groupW = Math.min(band * 0.62, stacked ? 34 : 22 * series.length);
  const barW = stacked ? groupW : Math.max(4, (groupW - 2 * (series.length - 1)) / series.length);
  const y = (v) => padT + ih - (v / max) * ih;
  const every = Math.ceil(labels.length / Math.max(3, Math.floor(iw / 48)));
  let marks = '';
  labels.forEach((_, i) => {
    const x0 = padL + band * i + (band - groupW) / 2;
    let acc = 0;
    series.forEach((s, k) => {
      const v = s.values[i] || 0;
      if (!v) return;
      const color = s.color || SERIES[k];
      if (stacked) {
        const top = y(acc + v), bot = y(acc);
        const hgt = Math.max(0, bot - top - (acc > 0 ? 2 : 0));
        const isTop = k === series.length - 1 || series.slice(k + 1).every(ss => !(ss.values[i] || 0));
        marks += isTop ? `<path d="${roundTop(x0, top, barW, hgt)}" fill="${color}"/>` : `<rect x="${x0}" y="${top}" width="${barW}" height="${hgt}" fill="${color}"/>`;
        acc += v;
      } else {
        const x = x0 + k * (barW + 2);
        marks += `<path d="${roundTop(x, y(v), barW, ih + padT - y(v))}" fill="${color}"/>`;
      }
    });
    marks += `<rect class="hit" data-idx="${i}" x="${padL + band * i}" y="${padT}" width="${band}" height="${ih}"/>`;
  });
  const grid = ticks(max).map(t => `<line class="grid-line" x1="${padL}" x2="${W - padR}" y1="${y(t)}" y2="${y(t)}"/><text class="axis-text" x="${padL - 6}" y="${y(t) + 3.5}" text-anchor="end">${t}</text>`).join('');
  const xl = labels.map((l, i) => i % every ? '' : `<text class="axis-text" x="${padL + band * i + band / 2}" y="${H - 8}" text-anchor="middle">${esc(short(l))}</text>`).join('');
  el.innerHTML = String(h`${legend(series)}<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart">${raw(grid)}${raw(marks)}${raw(xl)}</svg></div>${tableView(labels, series, fmtV)}`);
  bindHover(el, el.querySelector('svg'), labels.length, (i) => labels[i], series, fmtV);
}
function roundTop(x, y, w, hgt) {
  if (hgt <= 0) return '';
  const r = Math.min(4, w / 2, hgt);
  return `M${x},${y + hgt} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + hgt} Z`;
}

export function lineChart(el, { labels, series, height = 220, fmtV = (v) => v, short = (l) => l, area = true, max: forcedMax }) {
  const W = widthOf(el), H = height, padL = 32, padB = 26, padT = 10, padR = 8;
  const iw = W - padL - padR, ih = H - padT - padB;
  const max = forcedMax || niceMax(Math.max(0, ...series.flatMap(s => s.values.filter(v => v !== null))));
  const x = (i) => padL + (labels.length === 1 ? iw / 2 : (iw * i) / (labels.length - 1));
  const y = (v) => padT + ih - (v / max) * ih;
  const every = Math.ceil(labels.length / Math.max(3, Math.floor(iw / 56)));
  let paths = '';
  series.forEach((s, k) => {
    const color = s.color || SERIES[k];
    const pts = s.values.map((v, i) => (v === null || v === undefined ? null : [x(i), y(v)]));
    const segs = []; let cur = [];
    pts.forEach(p => { if (p) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } });
    if (cur.length) segs.push(cur);
    for (const seg of segs) {
      const d = seg.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
      if (area && series.length === 1 && seg.length > 1) paths += `<path d="${d} L${seg.at(-1)[0]},${padT + ih} L${seg[0][0]},${padT + ih} Z" fill="${color}" opacity=".10"/>`;
      paths += `<path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    }
    pts.forEach((p, i) => { if (p) paths += `<circle data-dot="${i}" cx="${p[0]}" cy="${p[1]}" r="4" fill="${color}" stroke="var(--surface)" stroke-width="2" opacity="0"/>`; });
  });
  const hits = labels.map((_, i) => `<rect class="hit" data-idx="${i}" x="${x(i) - iw / labels.length / 2}" y="${padT}" width="${iw / Math.max(1, labels.length - 1)}" height="${ih}"/>`).join('');
  const grid = ticks(max).map(t => `<line class="grid-line" x1="${padL}" x2="${W - padR}" y1="${y(t)}" y2="${y(t)}"/><text class="axis-text" x="${padL - 6}" y="${y(t) + 3.5}" text-anchor="end">${t}</text>`).join('');
  const xl = labels.map((l, i) => i % every ? '' : `<text class="axis-text" x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(short(l))}</text>`).join('');
  el.innerHTML = String(h`${legend(series)}<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Line chart">${raw(grid)}<line class="hl" data-hl x1="0" x2="0" y1="${padT}" y2="${padT + ih}" opacity="0"/>${raw(paths)}${raw(hits)}${raw(xl)}</svg></div>${tableView(labels, series, fmtV)}`);
  const svg = el.querySelector('svg');
  const hl = svg.querySelector('[data-hl]');
  bindHover(el, svg, labels.length, (i) => labels[i], series, fmtV, (i) => {
    svg.querySelectorAll('[data-dot]').forEach(d => d.setAttribute('opacity', +d.dataset.dot === i ? '1' : '0'));
    if (i < 0) hl.setAttribute('opacity', '0'); else { hl.setAttribute('x1', x(i)); hl.setAttribute('x2', x(i)); hl.setAttribute('opacity', '1'); }
  });
}

export function donut(el, { items, center, sub = 'total', size = 150 }) {
  const total = items.reduce((a, b) => a + b.value, 0);
  const R = 60, r = 44, C = 75;
  let a0 = -Math.PI / 2, arcs = '';
  const gap = items.filter(i => i.value).length > 1 ? 0.03 : 0;
  items.forEach((it, i) => {
    if (!it.value) return;
    const a1 = a0 + (it.value / total) * Math.PI * 2;
    const s = a0 + gap / 2, e = Math.max(s + 0.001, a1 - gap / 2);
    const large = e - s > Math.PI ? 1 : 0;
    const p = (ang, rad) => `${C + rad * Math.cos(ang)},${C + rad * Math.sin(ang)}`;
    arcs += `<path data-idx="${i}" d="M${p(s, R)} A${R},${R} 0 ${large} 1 ${p(e, R)} L${p(e, r)} A${r},${r} 0 ${large} 0 ${p(s, r)} Z" fill="${it.color || SERIES[i]}" style="cursor:default"/>`;
    a0 = a1;
  });
  if (!total) arcs = `<circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="var(--surface-3)" stroke-width="${R - r}"/>`;
  el.innerHTML = String(h`<div class="donut-wrap"><svg viewBox="0 0 150 150" style="width:${size}px;height:${size}px;flex:none" role="img" aria-label="Donut chart">${raw(arcs)}
      <text x="75" y="73" text-anchor="middle" style="font-size:24px;font-weight:650;fill:var(--ink);font-family:var(--font)">${center ?? total}</text>
      <text x="75" y="92" text-anchor="middle" class="axis-text">${sub}</text></svg>
    <div class="donut-legend">${items.map((it, i) => h`<div><i style="background:${raw(it.color || SERIES[i])}"></i><span>${it.label}</span><b>${it.value}</b></div>`)}</div></div>`);
  const svg = el.querySelector('svg');
  svg.addEventListener('mousemove', (e) => {
    const t = e.target.closest('[data-idx]');
    if (!t) return hideTip();
    const it = items[+t.dataset.idx];
    showTip(e.clientX, e.clientY, h`<div class="tt-title">${it.label}</div><div class="tt-row"><span>${it.value} of ${total}</span><b>${Math.round((it.value / total) * 100)}%</b></div>`);
  });
  svg.addEventListener('mouseleave', hideTip);
}

export function hbars(items, { max, fmtV = (v) => v, color = 'var(--s1)' } = {}) {
  const m = max || Math.max(1, ...items.map(i => i.value || 0));
  return h`<div class="hbars">${items.map(it => h`<div class="hbar"><div class="lbl"><span class="truncate">${it.href ? h`<a href="${it.href}" data-link>${it.label}</a>` : it.label}</span><b>${it.display ?? fmtV(it.value)}</b></div>
    <div class="progress"><span style="width:${Math.round(((it.value || 0) / m) * 100)}%;background:${raw(it.color || color)}"></span></div></div>`)}</div>`;
}
