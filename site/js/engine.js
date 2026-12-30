import { addDays, addMonths, diffDays, monthsBetween, weekday, toDays, sum } from './util.js';
import { live } from './model.js';

// ---------- recurrence ----------

export function scheduleDates(s, from, to) {
  const out = [];
  if (!s.start) return out;
  const end = s.end && s.end < to ? s.end : to;
  if (end < from) return out;
  const skip = new Set(s.skip || []);
  const n = Math.max(1, Math.floor(s.interval) || 1);
  if (s.freq === 'once' || !s.freq) {
    if (s.start >= from && s.start <= end && !skip.has(s.start)) out.push(s.start);
    return out;
  }
  const anchor = Number(s.start.slice(8, 10));
  let k = 0;
  if (s.freq === 'day' || s.freq === 'week') {
    const step = (s.freq === 'day' ? 1 : 7) * n;
    const gap = diffDays(s.start, from);
    if (gap > 0) k = Math.floor(gap / step);
  } else {
    const step = (s.freq === 'month' ? 1 : 12) * n;
    const gap = monthsBetween(s.start, from);
    if (gap > 0) k = Math.max(0, Math.floor(gap / step) - 1);
  }
  for (let guard = 0; guard < 50000; guard++, k++) {
    let d;
    if (s.freq === 'day') d = addDays(s.start, k * n);
    else if (s.freq === 'week') d = addDays(s.start, 7 * k * n);
    else if (s.freq === 'month') d = addMonths(s.start, k * n, anchor);
    else if (s.freq === 'year') d = addMonths(s.start, 12 * k * n, anchor);
    else return out;
    if (d > end) break;
    if (d >= from && !skip.has(d)) out.push(d);
  }
  return out;
}

// ---------- loans (annuity, monthly) ----------

export function amortize(loan) {
  const rows = [];
  const r = (Number(loan.rate) || 0) / 100 / 12;
  let rem = Math.round(loan.principal || 0);
  const pay = Math.round(loan.payment || 0);
  if (!loan.start || rem <= 0) return { rows, error: null, endDate: null, totalInterest: 0 };
  if (pay <= 0) return { rows, error: 'Keine Rate angegeben', endDate: null, totalInterest: 0 };
  const extras = [...(loan.extras || [])].filter((e) => e.date && e.amount > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
  let ei = 0;
  const anchor = Number(loan.start.slice(8, 10));
  for (let k = 0; k < 1200 && rem > 0; k++) {
    const date = addMonths(loan.start, k, anchor);
    while (ei < extras.length && extras[ei].date <= date) {
      const ex = extras[ei++];
      const amt = Math.min(ex.amount, rem);
      rem -= amt;
      rows.push({ date: ex.date, interest: 0, principal: amt, payment: amt, remaining: rem, extra: true });
      if (rem <= 0) break;
    }
    if (rem <= 0) break;
    const interest = Math.round(rem * r);
    if (pay <= interest) {
      return { rows, error: 'Die Rate deckt nicht einmal die Zinsen – der Kredit läuft nie aus.', endDate: null, totalInterest: sum(rows, (x) => x.interest) };
    }
    const principal = Math.min(pay - interest, rem);
    rem -= principal;
    rows.push({ date, interest, principal, payment: principal + interest, remaining: rem });
  }
  const last = rows[rows.length - 1];
  return {
    rows,
    error: rem > 0 ? 'Laufzeit über 100 Jahre' : null,
    endDate: rem > 0 ? null : last?.date || null,
    totalInterest: sum(rows, (x) => x.interest),
  };
}

// Monthly annuity for a given term in months.
export function annuityPayment(principal, ratePct, months) {
  const r = ratePct / 100 / 12;
  if (months <= 0) return 0;
  if (r === 0) return Math.ceil(principal / months);
  return Math.ceil((principal * r) / (1 - Math.pow(1 + r, -months)));
}

export function loanRemainingAt(loan, date, am = amortize(loan)) {
  let rem = Math.round(loan.principal || 0);
  for (const row of am.rows) {
    if (row.date > date) break;
    rem = row.remaining;
  }
  return rem;
}

// ---------- planned occurrences ----------

export function realizedKeys(state) {
  const set = new Set();
  for (const t of live(state, 'transactions')) if (t.planKey) set.add(t.planKey);
  return set;
}

export function planned(state, from, to, realized = realizedKeys(state)) {
  const out = [];
  for (const s of live(state, 'schedules')) {
    if (s.paused) continue;
    for (const date of scheduleDates(s, from, to)) {
      const key = `s:${s.id}@${date}`;
      if (realized.has(key)) continue;
      out.push({
        key, date, source: 'schedule', refId: s.id, label: s.name || s.payee || 'Geplant',
        kind: s.kind === 'transfer' ? 'transfer' : 'tx', amount: s.amount,
        accountId: s.accountId, toAccountId: s.toAccountId, tags: s.tags || [], payee: s.payee || s.name,
      });
    }
  }
  for (const l of live(state, 'loans')) {
    if (!l.fromAccountId) continue;
    const am = amortize(l);
    for (const row of am.rows) {
      if (row.date < from || row.date > to) continue;
      const key = `${row.extra ? 'lx' : 'l'}:${l.id}@${row.date}`;
      if (realized.has(key)) continue;
      out.push({
        key, date: row.date, source: 'loan', refId: l.id,
        label: (row.extra ? 'Sondertilgung ' : 'Rate ') + (l.name || 'Kredit'),
        kind: 'tx', amount: -row.payment, accountId: l.fromAccountId, tags: l.tags?.length ? l.tags : ['kredit'],
        payee: l.name, interest: row.interest, principal: row.principal,
      });
    }
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));
  return out;
}

// ---------- balances ----------

export function effects(item) {
  const amt = item.amount || 0;
  if (item.kind === 'transfer') {
    const a = Math.abs(amt);
    return [[item.accountId, -a], [item.toAccountId, a]];
  }
  return [[item.accountId, amt]];
}

export function balancesAt(state, date) {
  const bal = {};
  for (const a of live(state, 'accounts')) bal[a.id] = a.opening || 0;
  for (const t of live(state, 'transactions')) {
    if (t.date > date) continue;
    for (const [acc, d] of effects(t)) if (acc in bal) bal[acc] += d;
  }
  return bal;
}

// Running balances over the whole ledger (unfiltered), for one account or the total of all
// accounts that count toward it. `after` maps a transaction id to the balance right after that
// booking, `dayEnd` maps a date to the balance at the end of that day.
export function ledgerBalances(state, accountId = null) {
  const accs = live(state, 'accounts');
  const included = new Set();
  let bal = 0;
  for (const a of accs) {
    if (accountId ? a.id === accountId : !a.excludeFromTotal) {
      included.add(a.id);
      bal += a.opening || 0;
    }
  }
  const txs = live(state, 'transactions').slice().sort((a, b) =>
    (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
    ((a.updatedAt || 0) - (b.updatedAt || 0)) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const after = new Map();
  const dayEnd = new Map();
  for (const t of txs) {
    for (const [acc, d] of effects(t)) if (included.has(acc)) bal += d;
    after.set(t.id, bal);
    dayEnd.set(t.date, bal);
  }
  return { after, dayEnd };
}

export function totalOf(state, bal) {
  let s = 0;
  for (const a of live(state, 'accounts')) if (!a.excludeFromTotal && a.id in bal) s += bal[a.id];
  return s;
}

// Daily end-of-day balances for [from, to] (realized transactions only).
export function history(state, from, to) {
  const accounts = live(state, 'accounts');
  const bal = balancesAt(state, addDays(from, -1));
  const byDay = new Map();
  for (const t of live(state, 'transactions')) {
    if (t.date < from || t.date > to) continue;
    if (!byDay.has(t.date)) byDay.set(t.date, []);
    byDay.get(t.date).push(t);
  }
  const series = Object.fromEntries(accounts.map((a) => [a.id, []]));
  const total = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    for (const t of byDay.get(d) || []) for (const [acc, x] of effects(t)) if (acc in bal) bal[acc] += x;
    for (const a of accounts) series[a.id].push({ d, v: bal[a.id] });
    total.push({ d, v: totalOf(state, bal) });
  }
  return { series, total };
}

// ---------- budgets ----------

export function budgetPeriod(date, b) {
  const [y, m, d] = date.split('-').map(Number);
  const mm = String(m).padStart(2, '0');
  switch (b.period) {
    case 'week': {
      const start = addDays(date, -(weekday(date) - 1));
      return { start, end: addDays(start, 6) };
    }
    case 'quarter': {
      const qm = Math.floor((m - 1) / 3) * 3 + 1;
      const start = `${y}-${String(qm).padStart(2, '0')}-01`;
      return { start, end: addDays(addMonths(start, 3), -1) };
    }
    case 'year':
      return { start: `${y}-01-01`, end: `${y}-12-31` };
    default: {
      const sd = Math.min(Math.max(1, b.startDay || 1), 31);
      let start = addMonths(`${y}-${mm}-01`, 0, sd);
      if (date < start) start = addMonths(start, -1, sd);
      return { start, end: addDays(addMonths(start, 1, sd), -1) };
    }
  }
}

export function matchesBudget(b, item) {
  if (item.kind === 'transfer') return false;
  if (b.accountIds?.length && !b.accountIds.includes(item.accountId)) return false;
  if (!b.tags?.length) return item.amount < 0;
  const tags = item.tags || [];
  return b.tags.some((t) => tags.includes(t));
}

export function budgetStatus(state, b, today, realized = realizedKeys(state)) {
  const p = budgetPeriod(today, b);
  const txs = live(state, 'transactions').filter((t) => matchesBudget(b, t));
  const spentIn = (s, e) => -sum(txs.filter((t) => t.date >= s && t.date <= e), (t) => t.amount);
  const spent = spentIn(p.start, p.end);
  const plannedItems = planned(state, today, p.end, realized).filter((o) => matchesBudget(b, o));
  const plannedAmt = -sum(plannedItems, (o) => o.amount);
  let rollover = 0;
  if (b.rollover && b.start && b.start < p.start) {
    let q = budgetPeriod(b.start, b);
    for (let i = 0; i < 600 && q.start < p.start; i++) {
      rollover += b.amount - spentIn(q.start, q.end);
      q = budgetPeriod(addDays(q.end, 1), b);
    }
  }
  const available = b.amount + rollover;
  const remaining = available - spent;
  const daysLeft = diffDays(today, p.end) + 1;
  const daysTotal = diffDays(p.start, p.end) + 1;
  const elapsed = daysTotal > 0 ? Math.max(0, Math.min(1, (daysTotal - daysLeft + 1) / daysTotal)) : 0;
  return {
    period: p, spent, planned: plannedAmt, plannedItems, rollover, available, remaining,
    free: remaining - plannedAmt, daysLeft, daysTotal, elapsed, perDay: daysLeft > 0 ? Math.floor(remaining / daysLeft) : 0,
    ratio: available > 0 ? spent / available : spent > 0 ? 1 : 0,
  };
}

// Projected spending of a budget that is not already covered by planned items.
export function budgetForecastEvents(state, b, today, to, occ, realized) {
  if (!b.forecast || !b.accountId || !(b.amount > 0)) return [];
  const out = [];
  const st = budgetStatus(state, b, today, realized);
  if (st.free > 0) {
    out.push({ key: `b:${b.id}@${today}`, date: today, source: 'budget', refId: b.id, label: `Restbudget ${b.name}`,
      kind: 'tx', amount: -st.free, accountId: b.accountId, tags: [] });
  }
  let p = budgetPeriod(addDays(st.period.end, 1), b);
  for (let i = 0; i < 600 && p.start <= to; i++) {
    const covered = -sum(occ.filter((o) => o.date >= p.start && o.date <= p.end && matchesBudget(b, o)), (o) => o.amount);
    const amt = b.amount - covered;
    if (amt > 0) {
      out.push({ key: `b:${b.id}@${p.start}`, date: p.start, source: 'budget', refId: b.id, label: `Budget ${b.name}`,
        kind: 'tx', amount: -amt, accountId: b.accountId, tags: [] });
    }
    p = budgetPeriod(addDays(p.end, 1), b);
  }
  return out;
}

// Budget reserves that fall into [from, to] the same way the forecast deducts them.
export function budgetReserves(state, { from, to, today, accountIds = [] } = {}) {
  if (!from || !to || from > to || to < today) return [];
  const realized = realizedKeys(state);
  const occ = planned(state, today, to, realized).filter((o) => o.date >= today);
  const out = [];
  for (const b of live(state, 'budgets')) {
    if (accountIds.length && !accountIds.includes(b.accountId)) continue;
    for (const e of budgetForecastEvents(state, b, today, to, occ, realized)) {
      if (e.date >= from && e.date <= to) out.push(e);
    }
  }
  return out;
}

// ---------- forecast ----------

export function forecast(state, { today, to, includeOverdue = true, overdueDays = 30, includeBudgets = true }) {
  const realized = realizedKeys(state);
  const start = balancesAt(state, today);
  const events = [];
  for (const t of live(state, 'transactions')) {
    if (t.date > today && t.date <= to) events.push({ ...t, key: `t:${t.id}`, source: 'booked', label: t.payee || t.note || 'Buchung' });
  }
  const occ = planned(state, addDays(today, -overdueDays), to, realized);
  for (const o of occ) {
    if (o.date < today) {
      if (includeOverdue) events.push({ ...o, origDate: o.date, date: today, overdue: true });
    } else events.push(o);
  }
  if (includeBudgets) {
    const future = occ.filter((o) => o.date >= today);
    for (const b of live(state, 'budgets')) events.push(...budgetForecastEvents(state, b, today, to, future, realized));
  }
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (b.amount || 0) - (a.amount || 0)));

  const accounts = live(state, 'accounts');
  const bal = { ...start };
  const series = Object.fromEntries(accounts.map((a) => [a.id, [{ d: today, v: bal[a.id] }]]));
  const total = [{ d: today, v: totalOf(state, bal) }];
  const min = Object.fromEntries(accounts.map((a) => [a.id, { d: today, v: bal[a.id] }]));
  let totalMin = { ...total[0] };
  for (const e of events) {
    for (const [acc, x] of effects(e)) {
      if (!(acc in bal)) continue;
      bal[acc] += x;
      series[acc].push({ d: e.date, v: bal[acc] });
      if (bal[acc] < min[acc].v) min[acc] = { d: e.date, v: bal[acc] };
    }
    e.balances = { ...bal };
    const tv = totalOf(state, bal);
    e.total = tv;
    total.push({ d: e.date, v: tv });
    if (tv < totalMin.v) totalMin = { d: e.date, v: tv };
  }
  return { today, to, start, end: bal, events, series, total, min, totalMin };
}

// Step-function lookup: value valid at the end of `date`.
export function valueAt(points, date) {
  let v = points.length ? points[0].v : 0;
  for (const p of points) {
    if (p.d > date) break;
    v = p.v;
  }
  return v;
}

// ---------- goals ----------

export function goalStatus(state, g, fc, today) {
  const current = fc.start[g.accountId] ?? 0;
  const target = g.target || 0;
  const pts = fc.series[g.accountId] || [];
  let reachDate = current >= target ? today : null;
  if (!reachDate) for (const p of pts) if (p.v >= target) { reachDate = p.d; break; }
  let monthlyNeeded = null;
  let projectedAtTarget = null;
  if (g.targetDate && g.targetDate > today) {
    const months = Math.max(1, monthsBetween(today, g.targetDate) || 1);
    monthlyNeeded = Math.max(0, Math.ceil((target - current) / months));
    projectedAtTarget = valueAt(pts, g.targetDate);
  }
  return {
    current, target, ratio: target > 0 ? Math.max(0, Math.min(1, current / target)) : 0,
    reachDate, monthlyNeeded, projectedAtTarget,
    onTrack: g.targetDate ? !!reachDate && reachDate <= g.targetDate : null,
  };
}

// ---------- import matching ----------

export function findPlanMatch(state, row, used, realized = realizedKeys(state)) {
  const cands = planned(state, addDays(row.date, -6), addDays(row.date, 6), realized);
  let best = null;
  for (const o of cands) {
    if (used.has(o.key)) continue;
    let amt;
    if (o.kind === 'transfer') {
      if (o.accountId === row.accountId) amt = -Math.abs(o.amount);
      else if (o.toAccountId === row.accountId) amt = Math.abs(o.amount);
      else continue;
    } else {
      if (o.accountId !== row.accountId) continue;
      amt = o.amount;
    }
    if (Math.sign(amt) !== Math.sign(row.amount)) continue;
    const rel = Math.abs(row.amount - amt) / Math.max(1, Math.abs(amt));
    if (rel > 0.1) continue;
    const score = Math.abs(toDays(row.date) - toDays(o.date)) + rel * 60;
    if (!best || score < best.score) best = { occ: o, score };
  }
  return best?.occ || null;
}

// ---------- tags ----------

export function allTags(state) {
  const tags = new Set();
  for (const coll of ['transactions', 'schedules', 'budgets']) {
    for (const item of live(state, coll)) for (const tag of item.tags || []) tags.add(tag);
  }
  return [...tags].sort((a, b) => a.localeCompare(b, 'de'));
}

export function tagLastUsed(state) {
  const last = new Map();
  for (const tx of live(state, 'transactions')) {
    for (const tag of tx.tags || []) {
      const date = tx.date || '';
      if (!last.has(tag) || date > last.get(tag)) last.set(tag, date);
    }
  }
  return last;
}
