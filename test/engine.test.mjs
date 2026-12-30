import test from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, parseMoney, activeTagToken, rankTags, insertTagToken, suggestTags } from '../site/js/util.js';
import { emptyState, upsert, remove, merge, fingerprint } from '../site/js/model.js';
import {
  scheduleDates, amortize, annuityPayment, loanRemainingAt, planned, forecast, budgetStatus, budgetPeriod,
  goalStatus, balancesAt, ledgerBalances, valueAt, allTags, tagLastUsed, budgetReserves,
} from '../site/js/engine.js';

test('addMonths clamps to month end and keeps the anchor day', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-02-28', 1, 31), '2026-03-31');
  assert.equal(addMonths('2026-12-15', 1), '2027-01-15');
  assert.equal(addMonths('2026-01-15', -1), '2025-12-15');
});

test('parseMoney understands German and English notation', () => {
  assert.equal(parseMoney('12,50'), 1250);
  assert.equal(parseMoney('1.234,56'), 123456);
  assert.equal(parseMoney('1,234.56'), 123456);
  assert.equal(parseMoney('-5'), -500);
  assert.equal(parseMoney('3,2-'), -320);
  assert.equal(parseMoney('1.000'), 100000);
  assert.equal(parseMoney('12.5'), 1250);
  assert.ok(Number.isNaN(parseMoney('abc')));
});

test('tag suggestions rank contiguous matches before position, then earlier matches first', () => {
  const tags = ['axb', 'xxab', 'ab', 'azb', 'other'];
  assert.deepEqual(rankTags(tags, '#AB').map((m) => m.tag), ['ab', 'xxab', 'axb', 'azb', 'other']);
  assert.deepEqual(rankTags(tags, '').map((m) => m.tag), tags);
  assert.deepEqual(rankTags(tags, 'missing').map((m) => m.tag), tags);
  assert.equal(rankTags(['bac'], 'abc')[0].indices.length, 0);
});

test('tag choices are alphabetical regardless of frequency, including German umlauts', () => {
  const s = emptyState();
  upsert(s, 'transactions', { tags: ['zoo', 'zoo', 'öl', 'äpfel', 'auto'] });
  upsert(s, 'schedules', { tags: ['zoo', 'apfel', 'urlaub'] });
  upsert(s, 'budgets', { tags: ['zoo', 'auto'] });
  const deleted = upsert(s, 'transactions', { tags: ['entfernt'] });
  remove(s, 'transactions', deleted.id);
  assert.deepEqual(allTags(s), ['apfel', 'äpfel', 'auto', 'öl', 'urlaub', 'zoo']);
  const ranked = rankTags(allTags(s), 'au');
  assert.equal(ranked[0].tag, 'auto');
  assert.deepEqual(rankTags(allTags(s), '').map((m) => m.tag), allTags(s));
});

test('tag suggestions use the best alignment and return exactly the letters to highlight', () => {
  assert.deepEqual(rankTags(['axab'], 'ab')[0].indices, [2, 3]);
  assert.deepEqual(rankTags(['axbc', 'axbxc', 'xxabc'], 'abc').map((m) => m.tag), ['xxabc', 'axbc', 'axbxc']);
  assert.deepEqual(rankTags(['aabb'], 'aab')[0].indices, [0, 1, 2]);
  const tags = [...Array.from({ length: 30 }, (_, i) => `tag-${i}`), 'urlaub'];
  assert.equal(rankTags(tags, 'url')[0].tag, 'urlaub');
});

test('tag completion isolates the token at the caret without including preceding tags', () => {
  assert.deepEqual(activeTagToken('simone, kol'), { start: 8, end: 11, query: 'kol' });
  assert.deepEqual(activeTagToken('simone, '), { start: 8, end: 8, query: '' });
  assert.deepEqual(activeTagToken('simone; #URL'), { start: 8, end: 12, query: 'url' });
  assert.deepEqual(activeTagToken('simone, kollegen, auto', 11), { start: 8, end: 16, query: 'kol' });
});

test('tag completion replaces the active token and leaves the caret after the tag', () => {
  assert.deepEqual(insertTagToken('simone, kol', 8, 11, 'kollegen'), { value: 'simone, kollegen, ', caret: 18 });
  assert.deepEqual(insertTagToken('simone, kol, auto', 8, 11, 'kollegen'), { value: 'simone, kollegen, auto', caret: 16 });
  assert.deepEqual(insertTagToken('', 0, 0, 'essen'), { value: 'essen, ', caret: 7 });
});

test('tag keyboard suggestions only include matches once a query is typed', () => {
  const tags = ['urlaub', 'auto', 'essen', 'kollegen'];
  assert.deepEqual(suggestTags(tags, ''), tags);
  assert.deepEqual(suggestTags(tags, 'ko'), ['kollegen']);
  assert.deepEqual(suggestTags(tags, 'a'), ['auto', 'urlaub']);
  assert.deepEqual(suggestTags(tags, 'zz'), []);
});

test('tagLastUsed keeps the newest booking date per tag', () => {
  const s = emptyState();
  upsert(s, 'transactions', { date: '2026-01-05', tags: ['essen', 'auto'] });
  upsert(s, 'transactions', { date: '2026-02-10', tags: ['essen'] });
  upsert(s, 'schedules', { start: '2026-03-01', tags: ['urlaub'] });
  const last = tagLastUsed(s);
  assert.equal(last.get('essen'), '2026-02-10');
  assert.equal(last.get('auto'), '2026-01-05');
  assert.equal(last.has('urlaub'), false);
});

test('monthly schedule on the 31st does not drift after February', () => {
  const s = { start: '2026-01-31', freq: 'month', interval: 1 };
  assert.deepEqual(scheduleDates(s, '2026-01-01', '2026-05-31'), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
});

test('schedules honour interval, end, skip and a late window start', () => {
  const s = { start: '2026-01-05', freq: 'week', interval: 2, end: '2026-03-01', skip: ['2026-02-02'] };
  assert.deepEqual(scheduleDates(s, '2026-01-10', '2026-12-31'), ['2026-01-19', '2026-02-16']);
  const y = { start: '2020-02-29', freq: 'year', interval: 1 };
  assert.deepEqual(scheduleDates(y, '2027-01-01', '2028-12-31'), ['2027-02-28', '2028-02-29']);
  assert.deepEqual(scheduleDates({ start: '2026-03-01', freq: 'once' }, '2026-01-01', '2026-12-31'), ['2026-03-01']);
});

test('annuity loan amortizes to zero and reports the end date', () => {
  const pay = annuityPayment(1200000, 6, 48);
  const loan = { principal: 1200000, rate: 6, payment: pay, start: '2026-01-15' };
  const am = amortize(loan);
  assert.equal(am.error, null);
  assert.equal(am.rows.length, 48);
  assert.equal(am.rows.at(-1).remaining, 0);
  assert.equal(am.endDate, '2029-12-15');
  assert.equal(am.rows[0].interest, 6000);
  assert.ok(am.totalInterest > 150000 && am.totalInterest < 155000);
  assert.equal(loanRemainingAt(loan, '2026-01-14', am), 1200000);
});

test('loan with too low a payment is reported, extra payment shortens the term', () => {
  assert.match(amortize({ principal: 1000000, rate: 12, payment: 10000, start: '2026-01-01' }).error, /Zinsen/);
  const base = { principal: 1000000, rate: 5, payment: 50000, start: '2026-01-01' };
  const a = amortize(base);
  const b = amortize({ ...base, extras: [{ date: '2026-06-10', amount: 300000 }] });
  assert.ok(b.rows.length < a.rows.length);
  assert.ok(b.totalInterest < a.totalInterest);
  assert.ok(b.rows.some((r) => r.extra && r.date === '2026-06-10'));
});

function demo() {
  const s = emptyState();
  const giro = upsert(s, 'accounts', { name: 'Giro', type: 'giro', opening: 100000 });
  const spar = upsert(s, 'accounts', { name: 'Spar', type: 'spar', opening: 0 });
  upsert(s, 'schedules', { name: 'Gehalt', kind: 'tx', amount: 300000, accountId: giro.id, start: '2026-01-25', freq: 'month', interval: 1, tags: ['gehalt'] });
  upsert(s, 'schedules', { name: 'Miete', kind: 'tx', amount: -100000, accountId: giro.id, start: '2026-01-01', freq: 'month', interval: 1, tags: ['wohnen'] });
  upsert(s, 'schedules', { name: 'Sparen', kind: 'transfer', amount: 50000, accountId: giro.id, toAccountId: spar.id, start: '2026-01-26', freq: 'month', interval: 1 });
  return { s, giro, spar };
}

test('forecast applies schedules, transfers and realized occurrences', () => {
  const { s, giro, spar } = demo();
  // January rent already booked as the realized occurrence.
  upsert(s, 'transactions', { date: '2026-01-01', amount: -100000, accountId: giro.id, kind: 'tx', planKey: Object.values(s.schedules).find((x) => x.name === 'Miete').id && `s:${Object.values(s.schedules).find((x) => x.name === 'Miete').id}@2026-01-01` });
  const fc = forecast(s, { today: '2026-01-10', to: '2026-03-31', includeBudgets: false });
  assert.equal(fc.start[giro.id], 0);
  // Jan 25 +3000, Jan 26 -500, Feb 1 -1000, Feb 25 +3000, Feb 26 -500, Mar 1 -1000, Mar 25 +3000, Mar 26 -500
  assert.equal(fc.end[giro.id], 0 + 3 * 300000 - 3 * 50000 - 2 * 100000);
  assert.equal(fc.end[spar.id], 150000);
  assert.equal(valueAt(fc.series[spar.id], '2026-02-27'), 100000);
  assert.equal(fc.events.filter((e) => e.label === 'Miete').length, 2);
});

test('overdue occurrences are counted today and can be excluded', () => {
  const { s, giro } = demo();
  const withOverdue = forecast(s, { today: '2026-01-10', to: '2026-01-20', includeBudgets: false });
  assert.equal(withOverdue.end[giro.id], 0); // rent of Jan 1 not booked -> counted today
  assert.ok(withOverdue.events[0].overdue);
  const without = forecast(s, { today: '2026-01-10', to: '2026-01-20', includeBudgets: false, includeOverdue: false });
  assert.equal(without.end[giro.id], 100000);
});

test('budget remaining is reduced by tagged expenses of the current period only', () => {
  const s = emptyState();
  const a = upsert(s, 'accounts', { name: 'Giro', opening: 0 });
  const b = upsert(s, 'budgets', { name: 'Taschengeld', amount: 20000, period: 'month', tags: ['taschengeld'], start: '2026-01-01' });
  upsert(s, 'transactions', { date: '2026-02-03', amount: -1250, accountId: a.id, kind: 'tx', tags: ['taschengeld'] });
  upsert(s, 'transactions', { date: '2026-02-10', amount: -3000, accountId: a.id, kind: 'tx', tags: ['taschengeld', 'kino'] });
  upsert(s, 'transactions', { date: '2026-01-28', amount: -9999, accountId: a.id, kind: 'tx', tags: ['taschengeld'] });
  upsert(s, 'transactions', { date: '2026-02-11', amount: -5000, accountId: a.id, kind: 'tx', tags: ['lebensmittel'] });
  const st = budgetStatus(s, b, '2026-02-15');
  assert.equal(st.spent, 4250);
  assert.equal(st.remaining, 15750);
  assert.equal(st.period.start, '2026-02-01');
  assert.equal(st.period.end, '2026-02-28');
  assert.equal(st.daysLeft, 14);
});

test('budget rollover carries unused and overspent amounts', () => {
  const s = emptyState();
  const a = upsert(s, 'accounts', { name: 'Giro', opening: 0 });
  const b = upsert(s, 'budgets', { name: 'T', amount: 20000, period: 'month', tags: ['t'], rollover: true, start: '2026-01-01' });
  upsert(s, 'transactions', { date: '2026-01-05', amount: -5000, accountId: a.id, kind: 'tx', tags: ['t'] });
  upsert(s, 'transactions', { date: '2026-02-05', amount: -30000, accountId: a.id, kind: 'tx', tags: ['t'] });
  const st = budgetStatus(s, b, '2026-03-02');
  assert.equal(st.rollover, 15000 - 10000);
  assert.equal(st.available, 25000);
});

test('budget periods: custom month start, week, quarter', () => {
  assert.deepEqual(budgetPeriod('2026-02-10', { period: 'month', startDay: 25 }), { start: '2026-01-25', end: '2026-02-24' });
  assert.deepEqual(budgetPeriod('2026-02-25', { period: 'month', startDay: 25 }), { start: '2026-02-25', end: '2026-03-24' });
  assert.deepEqual(budgetPeriod('2026-11-27', { period: 'week' }), { start: '2026-11-23', end: '2026-11-29' });
  assert.deepEqual(budgetPeriod('2026-11-27', { period: 'quarter' }), { start: '2026-10-01', end: '2026-12-31' });
});

test('budgets with forecast reserve the remaining amount and future periods', () => {
  const s = emptyState();
  const a = upsert(s, 'accounts', { name: 'Giro', opening: 100000 });
  upsert(s, 'budgets', { name: 'T', amount: 20000, period: 'month', tags: ['t'], forecast: true, accountId: a.id, start: '2026-01-01' });
  upsert(s, 'transactions', { date: '2026-01-05', amount: -5000, accountId: a.id, kind: 'tx', tags: ['t'] });
  const fc = forecast(s, { today: '2026-01-10', to: '2026-03-15' });
  // 95000 now; reserve 15000 rest of Jan, 20000 Feb, 20000 Mar
  assert.equal(fc.end[a.id], 95000 - 15000 - 20000 - 20000);
});

test('budget reserves pick the forecast deductions that fall into a range', () => {
  const s = emptyState();
  const a = upsert(s, 'accounts', { name: 'Giro', opening: 0 });
  upsert(s, 'budgets', { name: 'T', amount: 20000, period: 'month', tags: ['t'], forecast: true, accountId: a.id, start: '2026-01-01' });
  const feb = budgetReserves(s, { from: '2026-02-01', to: '2026-02-28', today: '2026-02-10' });
  assert.deepEqual(feb.map((e) => [e.date, e.amount]), [['2026-02-10', -20000]]);
  const mar = budgetReserves(s, { from: '2026-03-01', to: '2026-03-31', today: '2026-02-10' });
  assert.deepEqual(mar.map((e) => [e.date, e.amount]), [['2026-03-01', -20000]]);
  assert.deepEqual(budgetReserves(s, { from: '2026-01-01', to: '2026-01-31', today: '2026-02-10' }), []);
});

test('goal status: projected reach date and monthly need', () => {
  const { s, spar } = demo();
  const g = upsert(s, 'goals', { name: 'Urlaub', target: 150000, accountId: spar.id, targetDate: '2026-12-31' });
  const fc = forecast(s, { today: '2026-01-10', to: '2027-12-31', includeBudgets: false });
  const st = goalStatus(s, g, fc, '2026-01-10');
  assert.equal(st.reachDate, '2026-03-26');
  assert.equal(st.onTrack, true);
  assert.equal(st.monthlyNeeded, Math.ceil(150000 / 11));
});

test('loan payments show up as planned expenses until booked', () => {
  const s = emptyState();
  const a = upsert(s, 'accounts', { name: 'Giro', opening: 0 });
  const l = upsert(s, 'loans', { name: 'Auto', principal: 100000, rate: 0, payment: 25000, start: '2026-02-01', fromAccountId: a.id });
  const occ = planned(s, '2026-01-01', '2026-12-31');
  assert.equal(occ.length, 4);
  upsert(s, 'transactions', { date: '2026-02-01', amount: -25000, accountId: a.id, kind: 'tx', planKey: `l:${l.id}@2026-02-01` });
  assert.equal(planned(s, '2026-01-01', '2026-12-31').length, 3);
  assert.equal(balancesAt(s, '2026-12-31')[a.id], -25000);
});

test('ledger balances: running balance per booking and per day across the whole ledger', () => {
  const s = emptyState();
  const giro = upsert(s, 'accounts', { name: 'Giro', opening: 100000 });
  const spar = upsert(s, 'accounts', { name: 'Spar', opening: 5000 });
  const extra = upsert(s, 'accounts', { name: 'Extern', opening: 7000, excludeFromTotal: true });
  upsert(s, 'transactions', { date: '2026-01-02', amount: -2000, accountId: giro.id, kind: 'tx' });
  upsert(s, 'transactions', { date: '2026-01-02', amount: 3000, accountId: giro.id, kind: 'tx' });
  upsert(s, 'transactions', { date: '2026-01-05', amount: 20000, accountId: giro.id, toAccountId: spar.id, kind: 'transfer' });
  upsert(s, 'transactions', { date: '2026-01-06', amount: -500, accountId: extra.id, kind: 'tx' });
  const all = ledgerBalances(s);
  // Total starts from both openings, ignores the excluded account and transfers cancel out.
  assert.equal(all.dayEnd.get('2026-01-02'), 106000);
  assert.equal(all.dayEnd.get('2026-01-05'), 106000);
  assert.equal(all.dayEnd.get('2026-01-06'), 106000);
  assert.equal(all.after.get(Object.values(s.transactions).find((t) => t.date === '2026-01-02' && t.amount === -2000).id), 103000);
  assert.equal(all.after.get(Object.values(s.transactions).find((t) => t.date === '2026-01-02' && t.amount === 3000).id), 106000);
  const giroOnly = ledgerBalances(s, giro.id);
  assert.equal(giroOnly.dayEnd.get('2026-01-05'), 81000);
  assert.equal(giroOnly.after.get(Object.values(s.transactions).find((t) => t.kind === 'transfer').id), 81000);
  const sparOnly = ledgerBalances(s, spar.id);
  assert.equal(sparOnly.after.get(Object.values(s.transactions).find((t) => t.kind === 'transfer').id), 25000);
  // Bookings on the excluded account do not move the total, but the day is still reported.
  assert.equal(ledgerBalances(s, extra.id).after.get(Object.values(s.transactions).find((t) => t.date === '2026-01-06').id), 6500);
});

test('merge is last-writer-wins per record, keeps tombstones and is order independent', async () => {
  const a = emptyState();
  const acc = upsert(a, 'accounts', { name: 'Giro', opening: 0 });
  const b = structuredClone(a);
  await new Promise((r) => setTimeout(r, 2));
  upsert(a, 'accounts', { id: acc.id, name: 'Giro neu' });
  const t = upsert(b, 'transactions', { date: '2026-01-01', amount: -100, accountId: acc.id });
  await new Promise((r) => setTimeout(r, 2));
  remove(b, 'transactions', t.id);
  const m1 = merge(a, b), m2 = merge(b, a);
  assert.equal(fingerprint(m1), fingerprint(m2));
  assert.equal(m1.accounts[acc.id].name, 'Giro neu');
  assert.equal(m1.transactions[t.id].deleted, true);
  assert.equal(fingerprint(merge(m1, m1)), fingerprint(m1));
});
