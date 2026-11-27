import { toDays, fromDays, fmtMoney, fmtDate, esc } from './util.js';
import { valueAt } from './engine.js';

// Dependency-free SVG step chart. Each series: { name, color, points: [{ d, v }] }.
// Segments after `today` are drawn dashed (planned), before solid (booked).

const COMPACT = new Intl.NumberFormat('de-DE', { notation: 'compact', maximumFractionDigits: 1 });
const MONTH = new Intl.DateTimeFormat('de-DE', { month: 'short', timeZone: 'UTC' });
const YEAR = new Intl.DateTimeFormat('de-DE', { month: 'short', year: '2-digit', timeZone: 'UTC' });

function niceStep(range, target) {
  const raw = range / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}

export function mountChart(el, cfg) {
  const draw = () => {
    const W = Math.max(280, el.clientWidth || 600);
    const H = cfg.height || 240;
    const pad = { l: 52, r: 12, t: 12, b: 26 };
    const series = cfg.series.filter((s) => s.points.length);
    if (!series.length) { el.innerHTML = '<div class="muted chart-empty">Keine Daten</div>'; return; }
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const s of series) for (const p of s.points) {
      const x = toDays(p.d);
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (p.v < y0) y0 = p.v; if (p.v > y1) y1 = p.v;
    }
    if (cfg.from) x0 = Math.min(x0, toDays(cfg.from));
    if (cfg.to) x1 = Math.max(x1, toDays(cfg.to));
    if (x1 === x0) x1 = x0 + 1;
    if (cfg.zero !== false && y0 > 0 && y0 < (y1 - y0) * 0.6) y0 = 0;
    if (y1 === y0) { y1 += 10000; y0 -= 10000; }
    const step = niceStep(y1 - y0, 4);
    y0 = Math.floor(y0 / step) * step;
    y1 = Math.ceil(y1 / step) * step;
    const X = (d) => pad.l + ((d - x0) / (x1 - x0)) * (W - pad.l - pad.r);
    const Y = (v) => pad.t + (1 - (v - y0) / (y1 - y0)) * (H - pad.t - pad.b);
    const today = cfg.today ? toDays(cfg.today) : null;

    let g = '';
    for (let v = y0; v <= y1 + 1e-6; v += step) {
      g += `<line class="grid${v === 0 ? ' zero' : ''}" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v)}" y2="${Y(v)}"/>`;
      g += `<text class="axis" x="${pad.l - 6}" y="${Y(v) + 4}" text-anchor="end">${COMPACT.format(v / 100)}</text>`;
    }
    const spanDays = x1 - x0;
    const monthStep = spanDays > 1500 ? 12 : spanDays > 750 ? 6 : spanDays > 370 ? 3 : spanDays > 120 ? 1 : 0;
    if (monthStep) {
      let [yy, mm] = fromDays(x0).split('-').map(Number);
      for (let i = 0; i < 1000; i++) {
        mm++;
        if (mm > 12) { mm = 1; yy++; }
        const d = `${yy}-${String(mm).padStart(2, '0')}-01`;
        const x = toDays(d);
        if (x > x1) break;
        if ((mm - 1) % monthStep) continue;
        const label = (monthStep >= 6 || mm === 1 ? YEAR : MONTH).format(new Date(x * 86400000));
        g += `<line class="tick" x1="${X(x)}" x2="${X(x)}" y1="${H - pad.b}" y2="${H - pad.b + 4}"/><text class="axis" x="${X(x)}" y="${H - 8}" text-anchor="middle">${label}</text>`;
      }
    } else {
      for (let x = x0; x <= x1; x += Math.max(1, Math.round(spanDays / 6))) {
        g += `<text class="axis" x="${X(x)}" y="${H - 8}" text-anchor="middle">${fmtDate(fromDays(x)).slice(0, 6)}</text>`;
      }
    }
    if (today !== null && today >= x0 && today <= x1) {
      g += `<line class="today" x1="${X(today)}" x2="${X(today)}" y1="${pad.t}" y2="${H - pad.b}"/>`;
    }

    let paths = '';
    const endX = X(x1);
    for (const s of series) {
      const pts = [...s.points].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0)).map((p) => ({ x: toDays(p.d), v: p.v }));
      const split = today === null ? Infinity : today;
      const past = pts.filter((p) => p.x <= split);
      const fut = pts.filter((p) => p.x > split);
      const stepPath = (list, startX, startV, stopX) => {
        let d = `M${X(startX)},${Y(startV)}`;
        for (const p of list) d += `H${X(p.x)}V${Y(p.v)}`;
        return d + `H${stopX}`;
      };
      const w = s.width || 2;
      if (past.length) {
        const stop = fut.length || (today !== null && today < x1) ? X(Math.min(split, x1)) : endX;
        paths += `<path d="${stepPath(past.slice(1), past[0].x, past[0].v, stop)}" stroke="${s.color}" stroke-width="${w}" fill="none"/>`;
      }
      if (fut.length || (past.length && today !== null && today < x1)) {
        const sx = past.length ? split : fut[0].x;
        const sv = past.length ? past[past.length - 1].v : fut[0].v;
        paths += `<path d="${stepPath(past.length ? fut : fut.slice(1), sx, sv, endX)}" stroke="${s.color}" stroke-width="${w}" stroke-dasharray="5 4" fill="none"/>`;
      }
    }
    for (const m of cfg.markers || []) {
      const x = X(toDays(m.d)), y = Y(m.v);
      paths += `<circle cx="${x}" cy="${y}" r="4" fill="${m.color || 'var(--bad)'}"><title>${esc(m.label || '')}</title></circle>`;
    }

    el.innerHTML = `<svg class="chart-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${g}${paths}<line class="cursor" x1="0" x2="0" y1="${pad.t}" y2="${H - pad.b}" visibility="hidden"/></svg><div class="chart-tip" hidden></div>`;
    const svg = el.firstChild, tip = el.lastChild, cursor = svg.lastChild;
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ev.clientX - r.left;
      if (px < pad.l || px > W - pad.r) { hide(); return; }
      const day = Math.round(x0 + ((px - pad.l) / (W - pad.l - pad.r)) * (x1 - x0));
      const d = fromDays(day);
      cursor.setAttribute('x1', X(day)); cursor.setAttribute('x2', X(day)); cursor.setAttribute('visibility', 'visible');
      const rows = series.map((s) => `<div><i style="background:${s.color}"></i>${esc(s.name)}: <b>${fmtMoney(valueAt([...s.points].sort((a, b) => (a.d < b.d ? -1 : 1)), d))}</b></div>`).join('');
      tip.innerHTML = `<div class="muted">${fmtDate(d)}${today !== null && day > today ? ' · geplant' : ''}</div>${rows}`;
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = Math.min(W - tw - 4, Math.max(4, px + 12)) + 'px';
      tip.style.top = '6px';
    };
    const hide = () => { tip.hidden = true; cursor.setAttribute('visibility', 'hidden'); };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerdown', move);
    svg.addEventListener('pointerleave', hide);
  };
  draw();
  return draw;
}

export const PALETTE = ['#4f8cff', '#2bb673', '#f5a623', '#e5534b', '#a970ff', '#14b8c4', '#ef6eb1', '#8d9aaf'];
