import { emptyState, upsert } from './model.js';
import { addDays, addMonths } from './util.js';

// Realistic sample data relative to `today`, so the forecast looks plausible on any date.
export function demoState(today) {
  const s = emptyState();
  const m0 = today.slice(0, 8) + '01';
  const day = (d, k = 0) => addMonths(m0, k).slice(0, 8) + String(d).padStart(2, '0');
  const giro = upsert(s, 'accounts', { name: 'Girokonto', type: 'giro', opening: 0, color: '#4f8cff', iban: 'DE02120300000000202051', order: 1 });
  const spar = upsert(s, 'accounts', { name: 'Tagesgeld', type: 'spar', opening: 420000, color: '#2bb673', order: 2 });
  const bar = upsert(s, 'accounts', { name: 'Bargeld', type: 'bar', opening: 8000, color: '#f5a623', order: 3 });
  const tag = (...t) => t;

  const sch = (name, amount, start, extra = {}) => upsert(s, 'schedules', {
    name, payee: name, kind: 'tx', amount, accountId: giro.id, start, freq: 'month', interval: 1, ...extra,
  });
  const gehalt = sch('Gehalt', 310000, day(25, -2), { tags: tag('gehalt') });
  const miete = sch('Miete', -105000, day(1, -2), { tags: tag('wohnen') });
  sch('Strom Abschlag', -8500, day(15, -2), { tags: tag('wohnen', 'energie') });
  sch('Handyvertrag', -1999, day(5, -2), { tags: tag('abo') });
  sch('Streaming', -1399, day(12, -2), { tags: tag('abo', 'freizeit') });
  sch('Kfz-Versicherung', -48000, addMonths(day(1), 3), { freq: 'year', tags: tag('auto', 'versicherung') });
  const sparrate = upsert(s, 'schedules', { name: 'Sparrate', payee: 'Sparrate', kind: 'transfer', amount: 30000, accountId: giro.id, toAccountId: spar.id, start: day(26, -2), freq: 'month', interval: 1, tags: [] });
  const weihnacht = upsert(s, 'schedules', { name: 'Weihnachtsgeld', payee: 'Arbeitgeber', kind: 'tx', amount: 150000, accountId: giro.id, start: `${Number(today.slice(0, 4)) - 1}-11-25`, freq: 'year', interval: 1, tags: ['gehalt'] });

  upsert(s, 'budgets', { name: 'Taschengeld', amount: 20000, period: 'month', startDay: 1, tags: ['taschengeld'], forecast: true, accountId: giro.id, start: day(1, -2), rollover: false });
  upsert(s, 'budgets', { name: 'Lebensmittel', amount: 45000, period: 'month', startDay: 1, tags: ['lebensmittel'], forecast: true, accountId: giro.id, start: day(1, -2) });
  upsert(s, 'goals', { name: 'Urlaub', target: 600000, targetDate: addMonths(m0, 8), accountId: spar.id });
  upsert(s, 'loans', { name: 'Autokredit', principal: 950000, rate: 4.9, payment: 28900, start: day(1, -6), fromAccountId: giro.id, tags: ['kredit', 'auto'] });
  upsert(s, 'rules', { match: 'REWE', tags: ['lebensmittel'] });
  upsert(s, 'rules', { match: '/edeka|aldi|lidl|netto/', tags: ['lebensmittel'] });

  // Booked history of the last two months, realizing the planned items.
  const loanId = Object.values(s.loans)[0].id;
  const opening = 180000;
  const tx = (date, amount, payee, tags, extra = {}) => {
    if (date > today) return;
    upsert(s, 'transactions', { date, amount, payee, tags, kind: 'tx', accountId: giro.id, ...extra });
  };
  for (const k of [-2, -1, 0]) {
    tx(day(1, k), -105000, 'Miete', ['wohnen'], { planKey: `s:${miete.id}@${day(1, k)}` });
    tx(day(1, k), -28900, 'Autokredit', ['kredit', 'auto'], { planKey: `l:${loanId}@${day(1, k)}` });
    tx(day(25, k), 310000, 'Gehalt', ['gehalt'], { planKey: `s:${gehalt.id}@${day(25, k)}` });
    if (day(26, k) <= today) upsert(s, 'transactions', { date: day(26, k), amount: 30000, kind: 'transfer', accountId: giro.id, toAccountId: spar.id, payee: 'Sparrate', tags: [], planKey: `s:${sparrate.id}@${day(26, k)}` });
    const shop = [[3, -4230, 'REWE'], [9, -2875, 'Aldi'], [16, -6120, 'REWE'], [22, -3390, 'Edeka']];
    for (const [d, a, p] of shop) tx(day(d, k), a, p, ['lebensmittel']);
    tx(day(6, k), -1450, 'Kino', ['taschengeld', 'freizeit']);
    tx(day(14, k), -2390, 'Buchhandlung', ['taschengeld']);
    tx(day(20, k), -890, 'Café', ['taschengeld']);
  }
  for (const k of [-2, -1, 0]) {
    for (const [name, amt, d, tags] of [['Strom Abschlag', -8500, 15, ['wohnen', 'energie']], ['Handyvertrag', -1999, 5, ['abo']], ['Streaming', -1399, 12, ['abo', 'freizeit']]]) {
      if (k === 0 && name === 'Strom Abschlag') continue; // left open on purpose: shows the "überfällig" list
      const sid = Object.values(s.schedules).find((x) => x.name === name).id;
      tx(day(d, k), amt, name, tags, { planKey: `s:${sid}@${day(d, k)}` });
    }
  }
  const xmas = `${today.slice(0, 4)}-11-25`;
  tx(xmas, 150000, 'Weihnachtsgeld', ['gehalt'], { planKey: `s:${weihnacht.id}@${xmas}` });
  upsert(s, 'transactions', { date: addDays(today, -3), amount: -4000, kind: 'transfer', accountId: giro.id, toAccountId: bar.id, payee: 'Geldautomat', tags: [] });
  s.accounts[giro.id].opening = opening;
  return s;
}
