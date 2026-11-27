import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTagExpr, compileTagFilter, formatTagExpr } from '../site/js/tagexpr.js';
import { emptyState, upsert } from '../site/js/model.js';
import {
  presetRange, previousRange, buckets, collect, aggregate, topN, stackSeries, sankeyModel, totals,
} from '../site/js/analysis.js';

const m = (expr, tags) => compileTagFilter(expr).test(tags);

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
