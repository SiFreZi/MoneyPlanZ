import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTagExpr, compileTagFilter, formatTagExpr } from '../site/js/tagexpr.js';
import { emptyState, upsert } from '../site/js/model.js';
import { todayISO, addDays, addMonths, weekday } from '../site/js/util.js';
import {
  presetRange, previousRange, buckets, collect, aggregate, topN, stackSeries, sankeyModel, totals,
  salaryReceipts, salaryCycleStarts, salaryMonths,
} from '../site/js/analysis.js';

const m = (expr, tags) => compileTagFilter(expr).test(tags);

test('simplified views retain status and grouping filters without duplicate booking lists', async (t) => {
  const globals = ['window', 'document'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  globalThis.window = { matchMedia: () => ({ matches: false }), addEventListener() {} };
  globalThis.document = { getElementById: () => null, addEventListener() {} };
  const { app, tagPicker } = await import('../site/js/ctx.js');
  await import('../site/js/views-salary.js');
  await import('../site/js/views-analysis.js');

  const date = todayISO(), start = addDays(date, -10);
  app.state = emptyState();
  app.ui = {};
  app.prefs = {};
  const account = upsert(app.state, 'accounts', { name: 'Giro', opening: 0 });
  upsert(app.state, 'transactions', { date: start, amount: 300000, accountId: account.id, tags: ['gehalt'], payee: 'Salary' });
  const expense = upsert(app.state, 'transactions', { date, amount: -1200, accountId: account.id, tags: ['essen'], payee: 'Booked meal' });
  const other = upsert(app.state, 'transactions', { date: addDays(date, -1), amount: -500, accountId: account.id, tags: ['fahrt'], payee: 'Bus' });
  upsert(app.state, 'schedules', { start: addMonths(start, 1), freq: 'month', amount: 300000, accountId: account.id, tags: ['gehalt'], name: 'Salary' });
  const plan = upsert(app.state, 'schedules', { start: addDays(date, 1), freq: 'once', amount: -2300, accountId: account.id, tags: ['essen'], name: 'Planned meal' });
  const later = upsert(app.state, 'schedules', { start: addDays(date, 2), freq: 'once', amount: -900, accountId: account.id, tags: ['fahrt'], name: 'Planned trip' });
  upsert(app.state, 'budgets', { name: 'Food', amount: 10000, tags: ['essen'], period: 'month' });

  const picker = tagPicker('tags', [], ['zebra', 'äpfel']);
  assert.deepEqual([...picker.matchAll(/data-tag="([^"]+)"/g)].map((m) => m[1]), ['essen', 'fahrt', 'gehalt', 'äpfel', 'zebra']);

  const planKey = `data-key="s:${plan.id}@${plan.start}"`;
  const laterKey = `data-key="s:${later.id}@${later.start}"`;
  let html = app.views.salary.render();
  assert.equal(html.split(planKey).length - 1, 1);
  assert.equal(html.split(laterKey).length - 1, 1);
  assert.doesNotMatch(html, /<h3>Noch offen<|Stand im Gehaltsmonat/);
  assert.ok(html.indexOf(`data-id="${other.id}"`) < html.indexOf(`data-id="${expense.id}"`));
  assert.ok(html.indexOf(`data-id="${expense.id}"`) < html.indexOf(planKey), 'list runs chronologically');
  const kpis = html.match(/<section class="kpis">([\s\S]*?)<\/section>/)[1];
  assert.match(kpis, /gebucht 17,00.*geplant 32,00/s);

  app.prefs.sal.flow = 'planned';
  html = app.views.salary.render();
  assert.ok(html.includes(`data-id="${expense.id}"`), 'chart status must not hide booked list entries');

  app.ui.salListFlow = 'planned';
  html = app.views.salary.render();
  assert.ok(!html.includes(`data-id="${expense.id}"`));
  assert.ok(html.indexOf(planKey) < html.indexOf(laterKey), 'open bookings stay in upcoming order');
  app.prefs.sal.focus = 'tag|essen';
  html = app.views.salary.render();
  assert.ok(html.includes(planKey));
  assert.ok(!html.includes(laterKey));

  app.ui.salListFlow = 'booked';
  app.prefs.sal.focus = null;
  const list = app.views.salary.render().split('id="sal-list"')[1];
  assert.ok(list.includes(`data-id="${expense.id}"`));
  assert.ok(list.includes(`data-id="${other.id}"`));
  assert.ok(!list.includes(planKey));
  assert.ok(list.indexOf('Salary') < list.indexOf('Bus'));
  assert.ok(list.indexOf('Bus') < list.indexOf('Booked meal'), 'booked list runs chronologically');

  app.views.analysis.render();
  for (const [dim, focus, expected, hidden] of [
    ['payee', 'payee|booked meal', expense.id, other.id],
    ['weekday', `weekday|${weekday(date)}`, expense.id, other.id],
  ]) {
    Object.assign(app.ui.an, { dim, focus });
    html = app.views.analysis.render();
    assert.match(html, new RegExp(`<option value="${dim}" selected>`));
    assert.doesNotMatch(html, /<h3>(Top-Empfänger|Wochentage)<\/h3>/);
    const list = html.split('id="an-list"')[1];
    assert.ok(list.includes(`data-id="${expected}"`));
    assert.ok(!list.includes(`data-id="${hidden}"`));
  }
});

test('salary month options deduct budget reserves and transfers between non-savings accounts', async (t) => {
  const globals = ['window', 'document'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  t.after(() => {
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  globalThis.window = { matchMedia: () => ({ matches: false }), addEventListener() {} };
  globalThis.document = { getElementById: () => null, addEventListener() {} };
  const { app } = await import('../site/js/ctx.js');
  await import('../site/js/views-salary.js');
  const date = todayISO();
  app.state = emptyState();
  app.ui = {};
  app.prefs = { sal: { tags: ['gehalt'], accounts: [], payees: false, flow: 'all', period: null, focus: null } };
  const giro = upsert(app.state, 'accounts', { name: 'Giro', type: 'giro', opening: 0 });
  const saving = upsert(app.state, 'accounts', { name: 'Tagesgeld', type: 'spar', opening: 0 });
  const other = upsert(app.state, 'accounts', { name: 'Neben', type: 'giro', opening: 0 });
  upsert(app.state, 'transactions', { date, amount: 300000, accountId: giro.id, kind: 'tx', tags: ['gehalt'], payee: 'Gehalt' });
  upsert(app.state, 'transactions', { date, amount: 20000, accountId: giro.id, toAccountId: saving.id, kind: 'transfer' });
  upsert(app.state, 'transactions', { date, amount: 10000, accountId: giro.id, toAccountId: other.id, kind: 'transfer' });
  upsert(app.state, 'budgets', { name: 'Essen', amount: 50000, period: 'month', tags: ['essen'], forecast: true, accountId: giro.id, start: date });

  const norm = (s) => s.replace(/\u00a0/g, ' ');
  let html = norm(app.views.salary.render());
  assert.ok(html.includes('unverplant <tspan class="nval">2.800 €</tspan>'));
  assert.ok(!html.includes('Budgetreserve'));
  app.prefs.sal.budgets = true;
  html = norm(app.views.salary.render());
  // salary month spans into the next calendar month, so both budget periods are reserved
  assert.ok(html.includes('Budgetreserve <tspan class="nval">1.000 €</tspan>'));
  assert.ok(html.includes('unverplant <tspan class="nval">1.800 €</tspan>'));
  app.prefs.sal.transfers = true;
  html = norm(app.views.salary.render());
  assert.ok(html.includes('unverplant <tspan class="nval">1.700 €</tspan>'));
});

test('tag expressions: und / oder / nicht with German and symbolic operators', () => {
  assert.equal(m('kino und taschengeld', ['kino', 'taschengeld']), true);
  assert.equal(m('kino und taschengeld', ['kino']), false);
  assert.equal(m('kino oder essen', ['essen']), true);
  assert.equal(m('kino, essen', ['x']), false);
  assert.equal(m('kino & !urlaub', ['kino', 'urlaub']), false);
  assert.equal(m('lebensmittel ohne bio', ['lebensmittel']), true);
  assert.equal(m('#Kino', ['kino']), true);
});

test('precedence: nicht > und > oder, parentheses override, juxtaposition is und', () => {
  // a oder b und c == a oder (b und c)
  assert.equal(m('a oder b und c', ['a']), true);
  assert.equal(m('(a oder b) und c', ['a']), false);
  assert.equal(m('(a oder b) und c', ['b', 'c']), true);
  assert.equal(m('a b', ['a']), false);
  assert.equal(m('nicht a und b', ['b']), true);
  assert.equal(m('nicht (a und b)', ['a', 'b']), false);
  assert.equal(formatTagExpr(parseTagExpr('(a | b) & !c')), '(#a oder #b) und nicht #c');
  assert.equal(formatTagExpr(parseTagExpr('a oder b und c')), '#a oder #b und #c');
});

test('wildcards and untagged', () => {
  assert.equal(m('urlaub*', ['urlaub-2026']), true);
  assert.equal(m('urlaub*', ['reise']), false);
  assert.equal(m('nicht *', []), true);
  assert.equal(m('nicht *', ['x']), false);
  assert.equal(m('', ['x']), true);
});

test('invalid expressions report readable errors and do not filter', () => {
  for (const [expr, re] of [['(a oder b', /Klammer/], ['a oder', /endet/], ['und a', /erwartet/], ['a )', /Klammer/], ['a $ b', /Zeichen/]]) {
    const f = compileTagFilter(expr);
    assert.equal(f.ok, false, expr);
    assert.match(f.error, re);
    assert.equal(f.test(['zzz']), true);
  }
});

function data() {
  const s = emptyState();
  const g = upsert(s, 'accounts', { name: 'Giro', opening: 0 });
  const tx = (date, amount, tags, payee) => upsert(s, 'transactions', { date, amount, tags, payee, accountId: g.id, kind: 'tx' });
  tx('2026-10-03', 300000, ['gehalt'], 'Arbeitgeber');
  tx('2026-10-05', -4000, ['lebensmittel'], 'REWE');
  tx('2026-10-12', -2500, ['restaurant', 'urlaub'], 'Trattoria');
  tx('2026-11-02', -6000, ['lebensmittel'], 'REWE');
  tx('2026-11-08', -1500, ['restaurant'], 'Pizza');
  tx('2026-11-09', -900, [], 'Kiosk');
  upsert(s, 'transactions', { date: '2026-11-10', amount: 50000, kind: 'transfer', accountId: g.id, toAccountId: 'x', tags: ['lebensmittel'] });
  return { s, g };
}

test('collect filters by tag expression and ignores transfers', () => {
  const { s } = data();
  const items = collect(s, { from: '2026-10-01', to: '2026-11-30', test: compileTagFilter('(lebensmittel oder restaurant) und nicht urlaub').test, today: '2026-11-27' });
  assert.deepEqual(items.map((i) => i.amount).sort((a, b) => a - b), [-6000, -4000, -1500]);
  assert.equal(totals(items, 'out', { from: '2026-10-01', to: '2026-11-30' }).total, 11500);
});

test('aggregate by first tag vs. every tag, top-N folding', () => {
  const { s } = data();
  const items = collect(s, { from: '2026-10-01', to: '2026-11-30', today: '2026-11-27' });
  const first = aggregate(items, 'tag', 'out');
  assert.deepEqual(first.map((g) => [g.key, g.sum]), [['lebensmittel', 10000], ['restaurant', 4000], ['', 900]]);
  const every = aggregate(items, 'tagall', 'out');
  assert.equal(every.find((g) => g.key === 'urlaub').sum, 2500);
  assert.equal(every.find((g) => g.key === 'restaurant').sum, 4000);
  const folded = topN(first, 2);
  assert.equal(folded.length, 2);
  assert.equal(folded[1].rest, true);
  assert.equal(folded[1].sum, 4900);
  assert.equal(aggregate(items, 'tag', 'in')[0].sum, 300000);
});

test('periods, previous period and monthly buckets', () => {
  assert.deepEqual(presetRange('prev', '2026-11-27'), { from: '2026-10-01', to: '2026-10-31' });
  assert.deepEqual(presetRange('3m', '2026-11-27'), { from: '2026-09-01', to: '2026-11-27' });
  assert.deepEqual(previousRange({ from: '2026-11-01', to: '2026-11-30' }), { from: '2026-10-02', to: '2026-10-31' });
  const b = buckets({ from: '2026-10-15', to: '2026-12-03' }, 'month');
  assert.deepEqual(b.map((x) => [x.start, x.end]), [['2026-10-15', '2026-10-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-03']]);
  assert.equal(buckets({ from: '2026-11-25', to: '2026-12-02' }, 'week')[0].start, '2026-11-25');
});

test('stacked series sum per bucket and rest bucket', () => {
  const { s } = data();
  const items = collect(s, { from: '2026-10-01', to: '2026-11-30', today: '2026-11-27' });
  const bks = buckets({ from: '2026-10-01', to: '2026-11-30' }, 'month');
  const mtx = stackSeries(items, bks, 'tag', 'out', ['lebensmittel', '__rest']);
  assert.deepEqual(mtx, [[4000, 6000], [2500, 2400]]);
});

test('sankey model balances: income = expenses + saved, deficit when overspent', () => {
  const inc = [{ key: 'gehalt', label: 'Gehalt', sum: 3000 }];
  const out = [{ key: 'a', label: 'A', sum: 1000, items: [] }, { key: 'b', label: 'B', sum: 500, items: [] }];
  const mdl = sankeyModel({ incomeGroups: inc, expenseGroups: out, hubLabel: 'Einnahmen' });
  const saved = mdl.nodes.find((n) => n.kind === 'saved');
  assert.equal(saved.value, 1500);
  const hubIn = mdl.links.filter((l) => mdl.nodes[l.t].hub).reduce((x, l) => x + l.v, 0);
  const hubOut = mdl.links.filter((l) => mdl.nodes[l.s].hub).reduce((x, l) => x + l.v, 0);
  assert.equal(hubIn, hubOut);
  const over = sankeyModel({ incomeGroups: [{ key: 'g', label: 'G', sum: 1000 }], expenseGroups: out, hubLabel: 'E' });
  assert.equal(over.nodes.find((n) => n.kind === 'deficit').value, 500);
  const pay = sankeyModel({ incomeGroups: [], expenseGroups: [{ key: 'x', label: 'X', sum: 30, items: [
    { amount: -10, payee: 'P1', tags: [], date: '2026-01-01' }, { amount: -20, payee: 'P2', tags: [], date: '2026-01-02' }] }], hubLabel: 'Auswahl', withPayees: true });
  assert.deepEqual(pay.nodes.filter((n) => n.kind === 'payee').map((n) => [n.label, n.value]), [['P2', 20], ['P1', 10]]);
});

test('collect can include overdue planned items and flags them', () => {
  const s = emptyState();
  const g = upsert(s, 'accounts', { name: 'Giro', opening: 0 });
  upsert(s, 'transactions', { date: '2026-11-05', amount: -1000, tags: [], accountId: g.id, kind: 'tx' });
  upsert(s, 'schedules', { name: 'Miete', amount: -5000, tags: [], accountId: g.id, kind: 'tx', start: '2026-11-01', freq: 'month', interval: 1 });
  const base = { from: '2026-11-01', to: '2026-11-30', includePlanned: true, today: '2026-11-20' };
  assert.equal(collect(s, base).filter((i) => i.planned).length, 0);
  const planned = collect(s, { ...base, includeOverdue: true }).filter((i) => i.planned);
  assert.equal(planned.length, 1);
  assert.deepEqual([planned[0].date, planned[0].overdue], ['2026-11-01', true]);
});

test('salary cycles: one start per month, anchored at the largest receipt', () => {
  assert.deepEqual(salaryCycleStarts([
    { date: '2026-07-03', amount: 50000 },
    { date: '2026-07-25', amount: 300000 },
    { date: '2026-07-30', amount: 280000 },
    { date: '2026-08-25', amount: 300000 },
  ]), ['2026-07-25', '2026-08-25']);
});

test('old planned salary occurrences do not invent a cycle start', () => {
  assert.deepEqual(salaryCycleStarts([
    { date: '2025-11-25', amount: 150000, planned: true },
    { date: '2026-10-25', amount: 310000, planned: false },
    { date: '2026-11-25', amount: 310000, planned: false },
    { date: '2026-12-25', amount: 310000, planned: true },
  ]), ['2026-10-25', '2026-11-25', '2026-12-25']);
});

test('salary months run from receipt to the day before the next and are named by the majority month', () => {
  const starts = salaryCycleStarts([
    { date: '2026-07-25', amount: 300000 },
    { date: '2026-08-25', amount: 300000 },
    { date: '2026-09-25', amount: 300000 },
  ]);
  const months = salaryMonths(starts, { today: '2026-08-10' });
  const cur = months.find((m) => m.current);
  assert.deepEqual([cur.start, cur.end, cur.month], ['2026-07-25', '2026-08-24', '2026-08']);
  assert.equal(cur.estimated, false);
  const sep = months.find((m) => m.start === '2026-08-25');
  assert.equal(sep.month, '2026-09');
  assert.equal(sep.end, '2026-09-24');
  const aug = salaryMonths(['2026-08-01', '2026-09-01'], { today: '2026-08-15' }).find((m) => m.current);
  assert.equal(aug.month, '2026-08');
  assert.deepEqual([aug.start, aug.end], ['2026-08-01', '2026-08-31']);
});

test('monthly estimates keep the day of month across short months', () => {
  const months = salaryMonths(['2026-01-31', '2026-02-28', '2026-03-31'], { today: '2026-04-05' });
  const last = months.find((m) => m.start === '2026-03-31');
  assert.equal(last.end, '2026-04-29');
  assert.ok(months.some((m) => m.start === '2026-05-31'));
});

test('salary month ends are estimated when the next receipt is unknown', () => {
  const months = salaryMonths(['2026-05-25', '2026-06-25', '2026-07-25'], { today: '2026-08-10' });
  const jul = months.find((m) => m.start === '2026-07-25');
  assert.equal(jul.end, '2026-08-24');
  assert.equal(jul.estimated, true);
  assert.equal(months.find((m) => m.current).start, '2026-07-25');
  assert.ok(months.some((m) => m.start === '2026-10-25'));
});

test('salaryReceipts uses the chosen tag and includes planned salary', () => {
  const s = emptyState();
  const g = upsert(s, 'accounts', { name: 'Giro', opening: 0 });
  upsert(s, 'transactions', { date: '2026-07-25', amount: 300000, tags: ['gehalt'], accountId: g.id, kind: 'tx' });
  upsert(s, 'transactions', { date: '2026-07-10', amount: 2500, tags: ['gehalt'], accountId: g.id, kind: 'tx' });
  upsert(s, 'transactions', { date: '2026-07-28', amount: 50000, tags: ['bonus'], accountId: g.id, kind: 'tx' });
  upsert(s, 'schedules', { name: 'Gehalt', amount: 300000, tags: ['gehalt'], accountId: g.id, kind: 'tx', start: '2026-08-25', freq: 'month', interval: 1, paused: false });
  const rec = salaryReceipts(s, { tags: ['gehalt'], from: '2026-07-01', to: '2026-08-31' });
  assert.deepEqual(rec.map((x) => [x.date, x.amount]), [['2026-07-10', 2500], ['2026-07-25', 300000], ['2026-08-25', 300000]]);
  assert.deepEqual(salaryCycleStarts(rec), ['2026-07-25', '2026-08-25']);
});

test('sankey splits the saved rest into destinations and the unplanned remainder', () => {
  const incomeGroups = [{ key: 'g', label: 'Gehalt', sum: 3000 }];
  const expenseGroups = [{ key: 'a', label: 'A', sum: 1000, items: [] }];
  const mdl = sankeyModel({
    incomeGroups, expenseGroups, hubLabel: 'Einnahmen',
    savingGroups: [{ key: 'acc|x', label: 'Tagesgeld', sum: 500 }], leftoverLabel: 'unverplant',
  });
  assert.equal(mdl.nodes.find((n) => n.label === 'Tagesgeld').value, 500);
  assert.equal(mdl.nodes.find((n) => n.kind === 'unplanned').value, 1500);
  assert.equal(mdl.nodes.find((n) => n.kind === 'unplanned').label, 'unverplant');
  const hubIn = mdl.links.filter((l) => mdl.nodes[l.t].hub).reduce((x, l) => x + l.v, 0);
  const hubOut = mdl.links.filter((l) => mdl.nodes[l.s].hub).reduce((x, l) => x + l.v, 0);
  assert.equal(hubIn, hubOut);
});

test('sankey caps savings at what is left and keeps the plain label without groups', () => {
  const incomeGroups = [{ key: 'g', label: 'Gehalt', sum: 3000 }];
  const expenseGroups = [{ key: 'a', label: 'A', sum: 1000, items: [] }];
  const cap = sankeyModel({ incomeGroups, expenseGroups, hubLabel: 'E', savingGroups: [{ key: 'k', label: 'Depot', sum: 5000 }], leftoverLabel: 'u' });
  assert.equal(cap.nodes.find((n) => n.label === 'Depot').value, 2000);
  assert.equal(cap.nodes.some((n) => n.kind === 'unplanned'), false);
  const none = sankeyModel({ incomeGroups, expenseGroups, hubLabel: 'E', savingGroups: [], leftoverLabel: 'u' });
  assert.equal(none.nodes.find((n) => n.kind === 'unplanned').value, 2000);
  const plain = sankeyModel({ incomeGroups, expenseGroups, hubLabel: 'E' });
  assert.equal(plain.nodes.find((n) => n.kind === 'saved').label, 'Gespart');
});

test('salary months reach back when the first receipt is still ahead', () => {
  const months = salaryMonths(['2026-12-27'], { today: '2026-12-08' });
  const cur = months.find((m) => m.current);
  assert.ok(cur, 'today must fall into a salary month');
  assert.deepEqual([cur.start, cur.end, cur.month], ['2026-11-27', '2026-12-26', '2026-12']);
  assert.equal(cur.startKnown, false);
  assert.equal(cur.endKnown, true);
  assert.equal(months.find((m) => m.start === '2026-12-27').startKnown, true);
});
