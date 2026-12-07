import { addDays, addMonths, diffDays, weekday, sum } from './util.js';
import { live } from './model.js';
import { planned } from './engine.js';

// ---------- periods ----------

export const PRESETS = {
  month: 'Dieser Monat', prev: 'Letzter Monat', '3m': 'Letzte 3 Monate', '6m': 'Letzte 6 Monate',
  '12m': 'Letzte 12 Monate', ytd: 'Dieses Jahr', lastyear: 'Letztes Jahr', next3: 'Nächste 3 Monate (Plan)',
  all: 'Alles', custom: 'Eigener Zeitraum',
};

export function presetRange(preset, today, custom = {}, firstDate = today) {
  const m0 = today.slice(0, 8) + '01';
  const y = today.slice(0, 4);
  switch (preset) {
    case 'month': return { from: m0, to: addDays(addMonths(m0, 1), -1) };
    case 'prev': return { from: addMonths(m0, -1), to: addDays(m0, -1) };
    case '3m': return { from: addMonths(m0, -2), to: today };
    case '6m': return { from: addMonths(m0, -5), to: today };
    case '12m': return { from: addMonths(m0, -11), to: today };
    case 'ytd': return { from: `${y}-01-01`, to: today };
    case 'lastyear': return { from: `${Number(y) - 1}-01-01`, to: `${Number(y) - 1}-12-31` };
    case 'next3': return { from: today, to: addDays(addMonths(m0, 3), -1) };
    case 'all': return { from: firstDate < today ? firstDate : addMonths(m0, -11), to: today };
    default: {
      const from = custom.from || m0, to = custom.to || today;
      return from <= to ? { from, to } : { from: to, to: from };
    }
  }
}

export function previousRange({ from, to }) {
  const len = diffDays(from, to) + 1;
  return { from: addDays(from, -len), to: addDays(from, -1) };
}

export function autoGranularity({ from, to }) {
  const d = diffDays(from, to);
  return d <= 35 ? 'day' : d <= 130 ? 'week' : 'month';
}

const MON = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
export const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

export function buckets({ from, to }, gran) {
  const out = [];
  let s;
  if (gran === 'day') s = from;
  else if (gran === 'week') s = addDays(from, -(weekday(from) - 1));
  else s = from.slice(0, 8) + '01';
  for (let i = 0; i < 1000 && s <= to; i++) {
    const e = gran === 'day' ? s : gran === 'week' ? addDays(s, 6) : addDays(addMonths(s, 1), -1);
    const label = gran === 'month' ? `${MON[Number(s.slice(5, 7)) - 1]} ${s.slice(2, 4)}`
      : gran === 'week' ? `${s.slice(8, 10)}.${s.slice(5, 7)}.` : `${s.slice(8, 10)}.`;
    out.push({ start: s < from ? from : s, end: e > to ? to : e, label });
    s = addDays(e, 1);
  }
  return out;
}

// ---------- data ----------

// Income/expense items in the range (transfers never count). `test` is a tag predicate.
// With includeOverdue, planned occurrences before today are included too (still flagged planned).
export function collect(state, { from, to, accountIds = [], test = () => true, includePlanned = false, includeOverdue = false, today }) {
  const accOk = (id) => !accountIds.length || accountIds.includes(id);
  const out = [];
  for (const t of live(state, 'transactions')) {
    if (t.kind === 'transfer' || t.date < from || t.date > to || !accOk(t.accountId) || !t.amount) continue;
    if (!test(t.tags || [])) continue;
    out.push({ key: 't:' + t.id, id: t.id, date: t.date, amount: t.amount, tags: t.tags || [], payee: t.payee || '', note: t.note || '', accountId: t.accountId, planned: false });
  }
  if (includePlanned) {
    const start = includeOverdue ? from : from > today ? from : today;
    if (start <= to) {
      for (const o of planned(state, start, to)) {
        if (o.kind === 'transfer' || !accOk(o.accountId) || !test(o.tags || [])) continue;
        out.push({ key: o.key, occKey: o.key, date: o.date, amount: o.amount, tags: o.tags || [], payee: o.payee || o.label, note: '', accountId: o.accountId, planned: true, overdue: o.date < today });
      }
    }
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export const DIMS = {
  tag: 'Tag (erster)', tagall: 'Tag (jeder, mehrfach)', payee: 'Empfänger', account: 'Konto', weekday: 'Wochentag', month: 'Monat',
};

const normPayee = (p) => String(p || '').trim().replace(/\s+/g, ' ');

export function groupKeys(item, dim) {
  switch (dim) {
    case 'tagall': return item.tags.length ? item.tags : [''];
    case 'payee': return [normPayee(item.payee).toLowerCase()];
    case 'account': return [item.accountId];
    case 'weekday': return [String(weekday(item.date))];
    case 'month': return [item.date.slice(0, 7)];
    default: return [item.tags[0] || ''];
  }
}

export function groupLabel(key, dim, accName = (x) => x, sample) {
  switch (dim) {
    case 'tag': case 'tagall': return key ? '#' + key : 'ohne Tag';
    case 'payee': return normPayee(sample?.payee) || '(ohne Empfänger)';
    case 'account': return accName(key);
    case 'weekday': return WEEKDAYS[Number(key) - 1];
    case 'month': return `${MON[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
    default: return key;
  }
}

// value() is positive: expenses for kind 'out', income for kind 'in'.
export const valueOf = (kind) => (kind === 'in' ? (i) => (i.amount > 0 ? i.amount : 0) : (i) => (i.amount < 0 ? -i.amount : 0));

export function aggregate(items, dim, kind, accName) {
  const v = valueOf(kind);
  const map = new Map();
  for (const it of items) {
    const val = v(it);
    if (!val) continue;
    for (const k of groupKeys(it, dim)) {
      let g = map.get(k);
      if (!g) { g = { key: k, sum: 0, count: 0, items: [], sample: it }; map.set(k, g); }
      g.sum += val; g.count++; g.items.push(it);
    }
  }
  const list = [...map.values()].map((g) => ({ ...g, label: groupLabel(g.key, dim, accName, g.sample) }));
  if (dim === 'weekday' || dim === 'month') return list.sort((a, b) => (a.key < b.key ? -1 : 1));
  return list.sort((a, b) => b.sum - a.sum);
}

// Keeps the `n` largest groups and folds the rest into "Sonstige".
export function topN(groups, n) {
  if (groups.length <= n) return groups;
  const head = groups.slice(0, n - 1);
  const rest = groups.slice(n - 1);
  return [...head, { key: '__rest', label: `Sonstige (${rest.length})`, sum: sum(rest, (g) => g.sum), count: sum(rest, (g) => g.count), items: rest.flatMap((g) => g.items), rest: true }];
}

export function stackSeries(items, bks, dim, kind, keys) {
  const v = valueOf(kind);
  const idx = new Map(keys.map((k, i) => [k, i]));
  const restIdx = idx.get('__rest');
  const matrix = keys.map(() => bks.map(() => 0));
  for (const it of items) {
    const val = v(it);
    if (!val) continue;
    const b = bks.findIndex((x) => it.date >= x.start && it.date <= x.end);
    if (b < 0) continue;
    for (const k of groupKeys(it, dim)) {
      const i = idx.has(k) ? idx.get(k) : restIdx;
      if (i !== undefined) matrix[i][b] += val;
    }
  }
  return matrix;
}

export function incomeExpense(items, bks) {
  return bks.map((b) => {
    const xs = items.filter((i) => i.date >= b.start && i.date <= b.end);
    return { inc: sum(xs.filter((i) => i.amount > 0), (i) => i.amount), out: -sum(xs.filter((i) => i.amount < 0), (i) => i.amount) };
  });
}

export function dailyTotals(items, kind) {
  const v = valueOf(kind);
  const m = new Map();
  for (const it of items) { const val = v(it); if (val) m.set(it.date, (m.get(it.date) || 0) + val); }
  return m;
}

export function totals(items, kind, range) {
  const v = valueOf(kind);
  const vals = items.map(v).filter(Boolean);
  const total = sum(vals);
  const months = Math.max(1, (diffDays(range.from, range.to) + 1) / 30.44);
  const max = items.reduce((m, i) => (v(i) > (m ? v(m) : 0) ? i : m), null);
  return { total, count: vals.length, avg: vals.length ? Math.round(total / vals.length) : 0, perMonth: Math.round(total / months), max };
}

// ---------- salary months ----------

// Salary receipts in [from, to] that carry one of `tags`: realized transactions plus, if
// wanted, planned income occurrences (so future salary months exist before the money arrives).
export function salaryReceipts(state, { tags = [], from, to, includePlanned = true } = {}) {
  if (!tags.length || !from || !to) return [];
  const match = (x) => x.kind !== 'transfer' && x.amount > 0 && (x.tags || []).some((t) => tags.includes(t));
  const out = [];
  for (const t of live(state, 'transactions')) {
    if (t.date >= from && t.date <= to && match(t)) out.push({ date: t.date, amount: t.amount, planned: false });
  }
  if (includePlanned) {
    for (const o of planned(state, from, to)) {
      if (o.date >= from && o.date <= to && match(o)) out.push({ date: o.date, amount: o.amount, planned: true });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));
}

// One cycle start per month: the largest receipt anchors the cycle, so a bonus or a second
// earner in the same month does not split it. Starts a few days apart (salary slipping over
// a month end) are merged.
export function salaryCycleStarts(receipts, { mergeDays = 8 } = {}) {
  // A past planned occurrence that never arrived (e.g. a yearly bonus schedule) must not
  // invent a cycle start; future planned salary still extends the current month.
  const lastRealized = receipts.reduce((m, r) => (!r.planned && r.date > m ? r.date : m), '');
  const usable = lastRealized ? receipts.filter((r) => !r.planned || r.date >= lastRealized) : receipts;
  const byMonth = new Map();
  for (const r of usable) {
    const m = r.date.slice(0, 7);
    const cur = byMonth.get(m);
    if (!cur || r.amount > cur.amount || (r.amount === cur.amount && r.date < cur.date)) byMonth.set(m, r);
  }
  const out = [];
  for (const date of [...byMonth.values()].map((r) => r.date).sort()) {
    if (!out.length || diffDays(out[out.length - 1], date) > mergeDays) out.push(date);
  }
  return out;
}

// A salary month runs from one receipt to the day before the next one. It is named after the
// month that holds most of its days (salary on 25 July -> "August"). Missing edges are
// estimated from the usual gap so today always falls into a salary month.
export function salaryMonths(starts, { today, horizonDays = 400, maxPeriods = 400 } = {}) {
  const ds = [...new Set(starts)].filter(Boolean).sort();
  if (!ds.length) return [];
  const gaps = [];
  for (let i = 1; i < ds.length; i++) gaps.push(diffDays(ds[i - 1], ds[i]));
  gaps.sort((a, b) => a - b);
  const gap = gaps.length ? Math.max(1, gaps[Math.floor(gaps.length / 2)]) : 30;
  // Monthly salaries keep their day of month (31st -> 28th/29th/30th instead of drifting).
  // A 4-weekly cycle also has ~28-day gaps but wanders through the month, so check the days too.
  const days = ds.map((d) => Number(d.slice(8, 10)));
  const monthly = gap >= 26 && gap <= 35 && Math.max(...days) - Math.min(...days) <= 7;
  const anchorDay = monthly ? Math.max(...days) : 0;
  const nextPoint = (d) => (monthly ? addMonths(d, 1, anchorDay) : addDays(d, gap));
  const prevPoint = (d) => (monthly ? addMonths(d, -1, anchorDay) : addDays(d, -gap));
  const points = [...ds];
  // The first tagged salary can lie in the future (tag added recently, salary paid early):
  // extend backwards so today still has a month instead of everything starting in the future.
  for (let i = 0; i < 24 && points[0] > today; i++) points.unshift(prevPoint(points[0]));
  const target = addDays(today, horizonDays);
  for (let i = 0; i < maxPeriods && points[points.length - 1] <= target; i++) {
    points.push(nextPoint(points[points.length - 1]));
  }
  const known = new Set(ds);
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const start = points[i];
    const nextStart = points[i + 1] || nextPoint(start);
    const end = addDays(nextStart, -1);
    const mid = addDays(start, Math.floor(diffDays(start, end) / 2));
    const startKnown = known.has(start), endKnown = known.has(nextStart);
    out.push({
      key: start, start, end, nextStart, month: mid.slice(0, 7),
      startKnown, endKnown, estimated: !startKnown || !endKnown,
      current: start <= today && today <= end,
    });
  }
  return out;
}

// ---------- sankey ----------

// Builds layered nodes/links: [income groups] -> hub -> [expense groups] (-> [payees]).
// With savingGroups the "Gespart" rest is split into those destinations plus a leftover node
// (e.g. money moved to savings accounts vs. money that is still unplanned).
export function sankeyModel({ incomeGroups, expenseGroups, hubLabel, withPayees, payeesPer = 3, accName, savingGroups = null, leftoverLabel = 'Gespart' }) {
  const nodes = [];
  const links = [];
  const add = (n) => { nodes.push(n); return nodes.length - 1; };
  const incTotal = sum(incomeGroups, (g) => g.sum);
  const outTotal = sum(expenseGroups, (g) => g.sum);
  const hub = add({ label: hubLabel, col: incomeGroups.length ? 1 : 0, value: Math.max(incTotal, outTotal), hub: true });
  const off = incomeGroups.length ? 1 : 0;
  for (const g of incomeGroups) links.push({ s: add({ label: g.label, col: 0, value: g.sum, kind: 'in', key: g.key }), t: hub, v: g.sum, kind: 'in' });
  if (incomeGroups.length && outTotal > incTotal) {
    links.push({ s: add({ label: 'aus Rücklagen', col: 0, value: outTotal - incTotal, kind: 'deficit' }), t: hub, v: outTotal - incTotal, kind: 'deficit' });
  }
  for (const g of expenseGroups) {
    const n = add({ label: g.label, col: off + 1, value: g.sum, kind: 'out', key: g.key, rest: g.rest });
    links.push({ s: hub, t: n, v: g.sum, kind: 'out', key: g.key });
    if (withPayees && !g.rest) {
      const payees = topN(aggregate(g.items, 'payee', 'out', accName), payeesPer + 1);
      for (const p of payees) {
        const pn = add({ label: p.label, col: off + 2, value: p.sum, kind: 'payee', parentKey: g.key });
        links.push({ s: n, t: pn, v: p.sum, kind: 'payee', key: g.key });
      }
    }
  }
  if (incomeGroups.length && incTotal > outTotal) {
    let rest = incTotal - outTotal;
    if (savingGroups) {
      for (const g of savingGroups) {
        const v = Math.min(g.sum, rest);
        if (v <= 0) continue;
        rest -= v;
        links.push({ s: hub, t: add({ label: g.label, col: off + 1, value: v, kind: 'saved', key: g.key }), v, kind: 'saved', key: g.key });
      }
    }
    if (rest > 0) {
      const leftover = savingGroups ? leftoverLabel : 'Gespart';
      links.push({ s: hub, t: add({ label: leftover, col: off + 1, value: rest, kind: savingGroups ? 'unplanned' : 'saved' }), v: rest, kind: 'saved' });
    }
  }
  return { nodes, links, incTotal, outTotal };
}
