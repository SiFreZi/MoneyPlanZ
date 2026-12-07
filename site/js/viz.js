import { esc, fmtMoney, fmtDate, toDays, fromDays, addDays, weekday } from './util.js';

// SVG visualisations for the analysis view. Elements with data-tip show a floating tooltip;
// elements with data-act / data-key are clickable through the global action handler.

export const COLORS = ['#4f8cff', '#2bb673', '#f5a623', '#e5534b', '#a970ff', '#14b8c4', '#ef6eb1', '#8bc34a', '#ff8a4c', '#5c6bc0', '#26a69a', '#c0ca33'];
export const REST_COLOR = '#8d99ae';
const COMPACT = new Intl.NumberFormat('de-DE', { notation: 'compact', maximumFractionDigits: 1 });
const pct = (v, t) => (t ? Math.round((v / t) * 1000) / 10 : 0).toLocaleString('de-DE') + ' %';
const tip = (s) => `data-tip="${esc(s)}"`;

// ---------- tooltip ----------

let tipEl = null;
function showTip(ev, text) {
  if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'viz-tip'; document.body.appendChild(tipEl); }
  tipEl.innerHTML = esc(text).replace(/\n/g, '<br>');
  tipEl.hidden = false;
  const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  tipEl.style.left = Math.min(innerWidth - w - 6, Math.max(6, ev.clientX + 14)) + 'px';
  tipEl.style.top = Math.max(6, ev.clientY - h - 12) + 'px';
}
if (typeof document !== 'undefined') {
  document.addEventListener('pointermove', (ev) => {
    const el = ev.target.closest?.('[data-tip]');
    if (el) showTip(ev, el.dataset.tip);
    else if (tipEl) tipEl.hidden = true;
  });
  document.addEventListener('scroll', () => { if (tipEl) tipEl.hidden = true; }, true);
}

// ---------- donut ----------

export function donut(groups, { total, center = '', size = 220, act = 'anFocus', focus } = {}) {
  const r = size / 2, ir = r * 0.62;
  const t = total || groups.reduce((s, g) => s + g.sum, 0);
  if (!t) return '<div class="muted chart-empty">Keine Daten</div>';
  let a0 = -Math.PI / 2;
  const arcs = groups.map((g) => {
    const frac = g.sum / t;
    const a1 = a0 + frac * Math.PI * 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad, a) => `${r + rad * Math.cos(a)},${r + rad * Math.sin(a)}`;
    const d = frac >= 0.9999
      ? `M${p(r, 0)}A${r},${r} 0 1 1 ${p(r, Math.PI)}A${r},${r} 0 1 1 ${p(r, 0)}M${p(ir, 0)}A${ir},${ir} 0 1 0 ${p(ir, Math.PI)}A${ir},${ir} 0 1 0 ${p(ir, 0)}Z`
      : `M${p(r, a0)}A${r},${r} 0 ${large} 1 ${p(r, a1)}L${p(ir, a1)}A${ir},${ir} 0 ${large} 0 ${p(ir, a0)}Z`;
    a0 = a1;
    const dim = focus && focus !== g.key ? ' dim' : '';
    return `<path class="slice${dim}" d="${d}" style="fill:${g.color}" fill-rule="evenodd" data-act="${act}" data-key="${esc(g.key)}" ${tip(`${g.label}\n${fmtMoney(g.sum)} · ${pct(g.sum, t)} · ${g.count}×`)}/>`;
  }).join('');
  return `<svg class="donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">${arcs}
    <text x="${r}" y="${r - 4}" text-anchor="middle" class="donut-total">${esc(fmtMoney(t, true))}</text>
    <text x="${r}" y="${r + 16}" text-anchor="middle" class="donut-label">${esc(center)}</text></svg>`;
}

export function legend(groups, total, { act = 'anFocus', focus } = {}) {
  return `<ul class="legend">${groups.map((g) => `<li class="${focus === g.key ? 'on' : ''}" data-act="${act}" data-key="${esc(g.key)}">
    <i style="background:${g.color}"></i><span class="l">${esc(g.label)}</span><span class="v">${fmtMoney(g.sum)}</span><span class="p">${pct(g.sum, total)}</span></li>`).join('')}</ul>`;
}

// ---------- axis helper ----------

function niceMax(v) {
  if (v <= 0) return 1000;
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * mag >= v) return m * mag;
  return 10 * mag;
}
function yAxis(max, Y, x0, x1, steps = 4) {
  let s = '';
  for (let i = 0; i <= steps; i++) {
    const v = (max / steps) * i;
    s += `<line class="grid" x1="${x0}" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}"/><text class="axis" x="${x0 - 6}" y="${Y(v) + 4}" text-anchor="end">${COMPACT.format(v / 100)}</text>`;
  }
  return s;
}

// ---------- stacked bars ----------

export function stackedBars(bks, stacks, { width = 640, height = 240, act = 'anFocus' } = {}) {
  const pad = { l: 46, r: 8, t: 10, b: 24 };
  const totals = bks.map((_, i) => stacks.reduce((s, st) => s + st.values[i], 0));
  const max = niceMax(Math.max(...totals, 0));
  const iw = width - pad.l - pad.r, ih = height - pad.t - pad.b;
  const bw = iw / Math.max(1, bks.length);
  const Y = (v) => pad.t + ih - (v / max) * ih;
  let g = yAxis(max, Y, pad.l, width - pad.r);
  const every = Math.ceil(bks.length / Math.max(1, Math.floor(iw / 46)));
  bks.forEach((b, i) => {
    let acc = 0;
    const x = pad.l + i * bw + bw * 0.14, w = Math.max(1, bw * 0.72);
    for (const st of stacks) {
      const v = st.values[i];
      if (!v) continue;
      const y1 = Y(acc), y0 = Y(acc + v);
      g += `<rect class="seg" x="${x}" y="${y0}" width="${w}" height="${Math.max(0.5, y1 - y0)}" style="fill:${st.color}" data-act="${act}" data-key="${esc(st.key)}" ${tip(`${b.label} · ${st.label}\n${fmtMoney(v)} (${pct(v, totals[i])})`)}/>`;
      acc += v;
    }
    if (totals[i]) g += `<rect class="hit" x="${x}" y="${Y(totals[i]) - 14}" width="${w}" height="12" ${tip(`${b.label} gesamt: ${fmtMoney(totals[i])}`)}/>`;
    if (i % every === 0) g += `<text class="axis" x="${x + w / 2}" y="${height - 7}" text-anchor="middle">${esc(b.label)}</text>`;
  });
  return `<svg class="viz" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${g}</svg>`;
}

// ---------- income vs. expense ----------

export function incomeExpenseBars(bks, rows, { width = 640, height = 220 } = {}) {
  const pad = { l: 46, r: 8, t: 10, b: 24 };
  const max = niceMax(Math.max(0, ...rows.map((r) => Math.max(r.inc, r.out))));
  const iw = width - pad.l - pad.r, ih = height - pad.t - pad.b;
  const bw = iw / Math.max(1, bks.length);
  const Y = (v) => pad.t + ih - (v / max) * ih;
  let g = yAxis(max, Y, pad.l, width - pad.r);
  const every = Math.ceil(bks.length / Math.max(1, Math.floor(iw / 46)));
  let line = '';
  bks.forEach((b, i) => {
    const r = rows[i];
    const x = pad.l + i * bw + bw * 0.12, w = Math.max(1, bw * 0.36);
    const net = r.inc - r.out;
    g += `<rect x="${x}" y="${Y(r.inc)}" width="${w}" height="${Y(0) - Y(r.inc)}" class="inc" ${tip(`${b.label} Einnahmen: ${fmtMoney(r.inc)}`)}/>`;
    g += `<rect x="${x + w + 2}" y="${Y(r.out)}" width="${w}" height="${Y(0) - Y(r.out)}" class="out" ${tip(`${b.label} Ausgaben: ${fmtMoney(r.out)}`)}/>`;
    const cx = x + w + 1, cy = Y(Math.max(0, Math.min(max, net)));
    line += `${i ? 'L' : 'M'}${cx},${cy}`;
    g += `<circle cx="${cx}" cy="${cy}" r="3.5" class="${net >= 0 ? 'netpos' : 'netneg'}" ${tip(`${b.label} Saldo: ${fmtMoney(net)}${r.inc ? ` · Sparquote ${pct(net, r.inc)}` : ''}`)}/>`;
    if (i % every === 0) g += `<text class="axis" x="${x + w}" y="${height - 7}" text-anchor="middle">${esc(b.label)}</text>`;
  });
  return `<svg class="viz" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${g}<path d="${line}" class="netline"/></svg>`;
}

// ---------- calendar heatmap ----------

export function heatmap(daily, { from, to }, { act = 'anFocus', focus } = {}) {
  const start = addDays(from, -(weekday(from) - 1));
  const weeks = Math.ceil((toDays(to) - toDays(start) + 1) / 7);
  const cell = 14, gap = 3, left = 22, top = 16;
  const vals = [...daily.values()].sort((a, b) => a - b);
  const q = (p) => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))] || 0;
  const th = [q(0.2), q(0.4), q(0.6), q(0.8)];
  const level = (v) => (!v ? 0 : v <= th[0] ? 1 : v <= th[1] ? 2 : v <= th[2] ? 3 : v <= th[3] ? 4 : 5);
  let g = '';
  ['Mo', '', 'Mi', '', 'Fr', '', 'So'].forEach((l, i) => { if (l) g += `<text class="axis" x="0" y="${top + i * (cell + gap) + 11}">${l}</text>`; });
  let lastMonth = '';
  for (let w = 0; w < weeks; w++) {
    for (let d = 0; d < 7; d++) {
      const date = fromDays(toDays(start) + w * 7 + d);
      if (date < from || date > to) continue;
      if (d === 0 || date === from) {
        const m = date.slice(0, 7);
        if (m !== lastMonth && Number(date.slice(8)) <= 7) {
          g += `<text class="axis" x="${left + w * (cell + gap)}" y="10">${['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'][Number(date.slice(5, 7)) - 1]}</text>`;
          lastMonth = m;
        }
      }
      const v = daily.get(date) || 0;
      const key = 'day|' + date;
      g += `<rect class="hm l${level(v)}${focus === key ? ' sel' : ''}" x="${left + w * (cell + gap)}" y="${top + d * (cell + gap)}" width="${cell}" height="${cell}" rx="3"
        ${v ? `data-act="${act}" data-key="${key}"` : ''} ${tip(`${fmtDate(date)}: ${v ? fmtMoney(v) : 'nichts'}`)}/>`;
    }
  }
  const W = left + weeks * (cell + gap), H = top + 7 * (cell + gap);
  return `<div class="hm-wrap"><svg class="viz heat" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${g}</svg></div>
    <div class="hm-legend muted small">weniger ${[1, 2, 3, 4, 5].map((l) => `<i class="hm l${l}"></i>`).join('')} mehr</div>`;
}

// ---------- horizontal bars ----------

export function hbars(groups, { act = 'anFocus', max, fmt = fmtMoney, extra } = {}) {
  const m = max || Math.max(1, ...groups.map((g) => g.sum));
  return `<ul class="hbars">${groups.map((g) => `<li data-act="${act}" data-key="${esc(g.key)}" ${tip(`${g.label}: ${fmtMoney(g.sum)} · ${g.count}× · Ø ${fmtMoney(Math.round(g.sum / Math.max(1, g.count)))}`)}>
    <span class="l">${esc(g.label)}</span><span class="b"><i style="width:${Math.max(1, (g.sum / m) * 100)}%;background:${g.color || 'var(--accent)'}"></i></span>
    <span class="v">${fmt(g.sum)}${extra ? ` <small>${extra(g)}</small>` : ''}</span></li>`).join('')}</ul>`;
}

// ---------- sankey ----------

export const SAVED_COLOR = '#14b8c4';
const SANKEY_COLORS = { in: '#2bb673', deficit: '#f5a623', saved: SAVED_COLOR, unplanned: REST_COLOR };

export function sankey(model, { width = 900, colorOf = () => COLORS[0], act = 'anFocus', focus } = {}) {
  const { nodes, links } = model;
  if (!links.length) return '<div class="muted chart-empty">Keine Daten</div>';
  const cols = Math.max(...nodes.map((n) => n.col)) + 1;
  const perCol = Array.from({ length: cols }, (_, c) => nodes.filter((n) => n.col === c));
  const maxN = Math.max(...perCol.map((c) => c.length));
  const gap = 10, nodeW = 12, padT = 6, padB = 6;
  const height = Math.max(260, Math.min(1400, maxN * 30 + 40));
  const avail = height - padT - padB;
  const scale = Math.min(...perCol.map((c) => (avail - gap * (c.length - 1)) / Math.max(1, c.reduce((s, n) => s + n.value, 0))));
  const colX = (c) => (cols === 1 ? 0 : (c * (width - nodeW)) / (cols - 1));
  perCol.forEach((list, c) => {
    const used = list.reduce((s, n) => s + n.value * scale, 0) + gap * (list.length - 1);
    let y = padT + Math.max(0, (avail - used) / 2);
    for (const n of list) {
      n.x = colX(c); n.y = y; n.h = Math.max(1.5, n.value * scale); y += n.h + gap;
      n.out = []; n.in = [];
      if (n.hub) n.color = 'var(--accent)';
      else if (SANKEY_COLORS[n.kind]) n.color = SANKEY_COLORS[n.kind];
      else n.color = colorOf(n.kind === 'payee' ? n.parentKey : n.key, n);
    }
  });
  for (const l of links) { nodes[l.s].out.push(l); nodes[l.t].in.push(l); }
  for (const n of nodes) {
    let so = 0, to = 0;
    n.out.sort((a, b) => nodes[a.t].y - nodes[b.t].y).forEach((l) => { l.sy = n.y + so; so += l.v * scale; });
    n.in.sort((a, b) => nodes[a.s].y - nodes[b.s].y).forEach((l) => { l.ty = n.y + to; to += l.v * scale; });
  }
  const total = nodes.find((n) => n.hub)?.value || 1;
  let bands = '';
  for (const l of links) {
    const s = nodes[l.s], t = nodes[l.t];
    const th = Math.max(1, l.v * scale);
    const x0 = s.x + nodeW, x1 = t.x, xm = (x0 + x1) / 2;
    const d = `M${x0},${l.sy}C${xm},${l.sy} ${xm},${l.ty} ${x1},${l.ty}L${x1},${l.ty + th}C${xm},${l.ty + th} ${xm},${l.sy + th} ${x0},${l.sy + th}Z`;
    const color = l.kind === 'in' || l.kind === 'deficit' ? s.color : t.color;
    const dim = focus && l.key !== focus && !(l.kind === 'in' || l.kind === 'deficit' || l.kind === 'saved') ? ' dim' : '';
    const click = l.key && (l.kind === 'out' || l.kind === 'payee') ? `data-act="${act}" data-key="${esc(l.key)}"` : '';
    bands += `<path class="band${dim}" d="${d}" style="fill:${color}" ${click} ${tip(`${s.label} → ${t.label}\n${fmtMoney(l.v)} · ${pct(l.v, total)}`)}/>`;
  }
  let boxes = '';
  for (const n of nodes) {
    const last = n.col === cols - 1 && cols > 1;
    const lx = last ? n.x - 6 : n.x + nodeW + 6;
    const anchor = last ? 'end' : 'start';
    const click = n.key && (n.kind === 'out') ? `data-act="${act}" data-key="${esc(n.key)}"` : '';
    boxes += `<rect class="node" x="${n.x}" y="${n.y}" width="${nodeW}" height="${n.h}" rx="2" style="fill:${n.color}" ${click} ${tip(`${n.label}\n${fmtMoney(n.value)} · ${pct(n.value, total)}`)}/>`;
    if (n.h >= 9 || n.hub) {
      boxes += `<text class="nlabel" x="${lx}" y="${n.y + n.h / 2 + 4}" text-anchor="${anchor}">${esc(n.label.length > 26 ? n.label.slice(0, 25) + '…' : n.label)} <tspan class="nval">${esc(fmtMoney(n.value, true))}</tspan></text>`;
    }
  }
  return `<div class="sankey-wrap"><svg class="viz sankey" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${bands}${boxes}</svg></div>`;
}
