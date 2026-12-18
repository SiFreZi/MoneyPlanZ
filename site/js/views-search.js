import { app, acts, go, render, money, tagChips, accounts, today, typeName, accountOptions, options } from './ctx.js';
import { live, PERIODS } from './model.js';
import { esc, fmtDate, fmtDateShort, fmtMoney, parseMoney, addMonths } from './util.js';
import { allTags, scheduleDates, realizedKeys } from './engine.js';
import { freqText, planBadge } from './views-main.js';

const TYPES = {
  all: 'Alles', tx: 'Buchungen', schedule: 'Serien', budget: 'Budgets',
  goal: 'Sparziele', loan: 'Kredite', account: 'Konten', rule: 'Regeln',
};
const GROUPS = [
  ['tx', 'Buchungen'], ['schedule', 'Serien'], ['budget', 'Budgets'],
  ['goal', 'Sparziele'], ['loan', 'Kredite'], ['account', 'Konten'], ['rule', 'Import-Regeln'],
];
const LIMIT = 50;
const ICONS = { tx: '🧾', schedule: '🔁', budget: '💶', goal: '🎯', loan: '📉', account: '🏦', rule: '⚙️' };

const cfg = () => (app.ui.srch ||= { q: '', tag: '', account: '', type: 'all', from: '', to: '', min: '', max: '' });
const norm = (v) => String(v || '').toLowerCase();
const join = (parts) => parts.filter(Boolean).join(' ');
const accNames = (ids) => ids.filter(Boolean).map((id) => app.state.accounts[id]?.name || '').join(' ');
const amountText = (c) => (c == null ? '' : join([Math.abs(c) / 100, (Math.abs(c) / 100).toFixed(2), (Math.abs(c) / 100).toFixed(2).replace('.', ','), fmtMoney(Math.abs(c))]));

function searchTags() {
  const set = new Set(allTags(app.state));
  for (const coll of ['loans', 'rules']) for (const r of live(app.state, coll)) for (const t of r.tags || []) set.add(t);
  return [...set].sort((a, b) => a.localeCompare(b, 'de'));
}

function collect(f) {
  const s = app.state;
  const tokens = norm(f.q).split(/\s+/).filter(Boolean);
  const rangeOn = !!(f.from || f.to);
  const min = f.min.trim() ? parseMoney(f.min) : NaN;
  const max = f.max.trim() ? parseMoney(f.max) : NaN;
  const amountOn = Number.isFinite(min) || Number.isFinite(max);
  const realized = realizedKeys(s);
  const hits = [];

  const add = (h) => {
    if (f.type !== 'all' && f.type !== h.type) return;
    if (f.tag && !(h.tags || []).includes(f.tag)) return;
    if (f.account && !(h.accIds || []).includes(f.account)) return;
    if (rangeOn) {
      if (h.dates) {
        if (!h.dates.some((d) => (!f.from || d >= f.from) && (!f.to || d <= f.to))) return;
      } else if (f.type === 'all') return;
    }
    if (amountOn) {
      if (h.amount == null) return;
      const a = Math.abs(h.amount);
      if (Number.isFinite(min) && a < min) return;
      if (Number.isFinite(max) && a > max) return;
    }
    if (tokens.length && !tokens.every((t) => h.hay.includes(t))) return;
    hits.push(h);
  };

  for (const t of live(s, 'transactions')) {
    const where = t.kind === 'transfer'
      ? `${s.accounts[t.accountId]?.name || '–'} → ${s.accounts[t.toAccountId]?.name || '–'}`
      : s.accounts[t.accountId]?.name || '–';
    const title = t.payee || t.note || (t.kind === 'transfer' ? 'Umbuchung' : 'Buchung');
    add({
      type: 'tx', id: t.id, act: 'editTx', date: t.date, dates: [t.date], amount: t.amount,
      tags: t.tags || [], accIds: [t.accountId, t.toAccountId].filter(Boolean),
      title, badge: planBadge(t.planKey),
      sub: `${esc(where)} ${tagChips(t.tags)}${t.payee && t.note ? ` · <span class="muted">${esc(t.note.slice(0, 60))}</span>` : ''}`,
      amt: t.kind === 'transfer' ? `⇄ ${fmtMoney(Math.abs(t.amount))}` : money(t.amount),
      hay: norm(join([title, t.note, where, join(t.tags), amountText(t.amount)])),
    });
  }

  for (const sc of live(s, 'schedules')) {
    const next = scheduleDates(sc, today(), addMonths(today(), 120)).find((d) => !realized.has(`s:${sc.id}@${d}`)) || null;
    const datesInRange = rangeOn ? scheduleDates(sc, f.from || sc.start, f.to || addMonths(today(), 240)) : null;
    const shown = datesInRange?.length ? datesInRange[0] : next;
    const where = sc.kind === 'transfer'
      ? `${s.accounts[sc.accountId]?.name || '–'} → ${s.accounts[sc.toAccountId]?.name || '–'}`
      : s.accounts[sc.accountId]?.name || '–';
    const title = sc.name || sc.payee || 'Serie';
    const when = datesInRange?.length ? 'im Zeitraum ' + fmtDate(datesInRange[0]) : next ? 'nächster ' + fmtDate(next) : 'beendet';
    add({
      type: 'schedule', id: sc.id, act: 'editSchedule', date: shown || sc.start, amount: sc.amount,
      dates: datesInRange, tags: sc.tags || [], accIds: [sc.accountId, sc.toAccountId].filter(Boolean),
      title, badge: sc.paused ? ' <span class="badge">pausiert</span>' : '',
      sub: `${esc(freqText(sc))} · ${esc(where)} · ${esc(when)} ${tagChips(sc.tags)}`,
      amt: money(sc.amount),
      hay: norm(join([title, sc.payee, freqText(sc), where, join(sc.tags), amountText(sc.amount)])),
    });
  }

  for (const b of live(s, 'budgets')) {
    add({
      type: 'budget', id: b.id, act: 'editBudget', amount: b.amount, tags: b.tags || [],
      accIds: [b.accountId].filter(Boolean), title: b.name,
      sub: `${fmtMoney(b.amount)} ${PERIODS[b.period] || PERIODS.month} · ${b.tags?.length ? tagChips(b.tags) : 'alle Ausgaben'}`,
      hay: norm(join([b.name, join(b.tags), accNames([b.accountId]), amountText(b.amount)])),
    });
  }

  for (const g of live(s, 'goals')) {
    add({
      type: 'goal', id: g.id, act: 'editGoal', amount: g.target, tags: [], accIds: [g.accountId].filter(Boolean),
      title: g.name,
      sub: `Ziel ${fmtMoney(g.target)} · ${esc(s.accounts[g.accountId]?.name || '–')}${g.targetDate ? ' · bis ' + fmtDate(g.targetDate) : ''}`,
      hay: norm(join([g.name, accNames([g.accountId]), amountText(g.target)])),
    });
  }

  for (const l of live(s, 'loans')) {
    add({
      type: 'loan', id: l.id, act: 'editLoan', amount: l.payment, tags: l.tags || [],
      accIds: [l.fromAccountId].filter(Boolean), title: l.name,
      sub: `${fmtMoney(l.payment)}/Monat · ${String(l.rate).replace('.', ',')} %${l.fromAccountId ? ' · ' + esc(accNames([l.fromAccountId])) : ''} ${tagChips(l.tags)}`,
      hay: norm(join([l.name, join(l.tags), accNames([l.fromAccountId]), amountText(l.payment)])),
    });
  }

  for (const a of accounts(true)) {
    add({
      type: 'account', id: a.id, act: 'editAccount', tags: [], accIds: [a.id], title: a.name,
      sub: `${esc(typeName(a.type))}${a.iban ? ' · ' + esc(a.iban) : ''}${a.archived ? ' · <span class="badge">archiviert</span>' : ''}`,
      hay: norm(join([a.name, typeName(a.type), a.iban, a.iban?.replace(/\s+/g, '')])),
    });
  }

  for (const r of live(s, 'rules')) {
    add({
      type: 'rule', id: r.id, act: 'editRule', tags: r.tags || [], accIds: [r.accountId].filter(Boolean),
      title: `Wenn „${r.match}“`,
      sub: `${r.payee ? 'Umbenennen in ' + esc(r.payee) + ' · ' : ''}${r.accountId ? esc(accNames([r.accountId])) + ' · ' : ''}Tags ${tagChips(r.tags) || '–'}`,
      hay: norm(join([r.match, r.payee, join(r.tags), accNames([r.accountId])])),
    });
  }

  const order = { tx: 0, schedule: 1, budget: 2, goal: 3, loan: 4, account: 5, rule: 6 };
  hits.sort((a, b) => {
    if (a.type !== b.type) return order[a.type] - order[b.type];
    if (a.type === 'tx') return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
    if (a.type === 'schedule') return String(a.date).localeCompare(String(b.date));
    return a.title.localeCompare(b.title, 'de');
  });
  return hits;
}

const itemHtml = (h) => `<li class="item" data-act="${h.act}" data-id="${esc(h.id)}">
  ${h.date ? `<div class="date">${fmtDateShort(h.date)}</div>` : `<div class="date ico">${ICONS[h.type]}</div>`}
  <div class="main"><div class="title">${esc(h.title)}${h.badge || ''}</div>
  <div class="sub">${h.sub}</div></div>
  <div class="amt">${h.amt || ''}</div></li>`;

app.views.search = {
  // Focus the search box when the view is shown, without stealing focus from an
  // input the user is already working in (filters, or an open dialog).
  onRender() {
    if (!document.getElementById('modal').hidden) return;
    const ae = document.activeElement;
    if (ae && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) return;
    document.querySelector('[data-filter="q"][data-scope="srch"]')?.focus({ preventScroll: true });
  },
  render() {
    const f = cfg();
    const hits = collect(f);
    const total = hits.length;
    const active = [f.q.trim(), f.tag, f.account, f.type !== 'all', f.from, f.to, f.min.trim(), f.max.trim()].some(Boolean);
    const head = `
    <div class="toolbar">
      <input type="search" placeholder="Suchen: Empfänger, Notiz, Tag, Konto, Betrag …" value="${esc(f.q)}" data-filter="q" data-scope="srch">
      <select data-filter="type" data-scope="srch" aria-label="Art">${options(TYPES, f.type)}</select>
    </div>
    <div class="toolbar">
      <select data-filter="tag" data-scope="srch" aria-label="Tag"><option value="">alle Tags</option>${searchTags().map((t) => `<option value="${esc(t)}"${t === f.tag ? ' selected' : ''}>#${esc(t)}</option>`).join('')}</select>
      <select data-filter="account" data-scope="srch" aria-label="Konto">${accountOptions(f.account, { blank: 'alle Konten', withArchived: true })}</select>
      <input type="date" data-filter="from" data-scope="srch" value="${esc(f.from)}" aria-label="Zeitraum von" title="Zeitraum von">
      <input type="date" data-filter="to" data-scope="srch" value="${esc(f.to)}" aria-label="Zeitraum bis" title="Zeitraum bis">
      <input class="num" inputmode="decimal" data-filter="min" data-scope="srch" value="${esc(f.min)}" placeholder="Betrag ab" aria-label="Betrag ab">
      <input class="num" inputmode="decimal" data-filter="max" data-scope="srch" value="${esc(f.max)}" placeholder="bis" aria-label="Betrag bis">
      ${active ? '<button class="btn small ghost" data-act="searchReset">✕ Zurücksetzen</button>' : ''}
    </div>
    <div class="sumline"><span><b>${total}</b> Treffer</span>${active ? '' : '<span class="muted">tippe, um einzugrenzen · max. ' + LIMIT + ' je Art</span>'}</div>`;

    const sections = GROUPS.map(([type, label]) => {
      const list = hits.filter((h) => h.type === type);
      if (!list.length) return '';
      return `<section class="card">
        <div class="card-head"><h3>${ICONS[type]} ${label}</h3><span class="muted small">${list.length}</span></div>
        <ul class="list">${list.slice(0, LIMIT).map(itemHtml).join('')}</ul>
        ${list.length > LIMIT ? `<p class="muted small">… und ${list.length - LIMIT} weitere – Suche eingrenzen</p>` : ''}
      </section>`;
    }).join('');

    return head + (sections || '<section class="card muted">Nichts gefunden. Suchbegriff oder Filter ändern.</section>');
  },
};

const focusSearch = () => setTimeout(() => document.querySelector('[data-filter="q"][data-scope="srch"]')?.focus(), 20);

acts.search = () => { go('search'); focusSearch(); };
acts.searchReset = () => {
  app.ui.srch = { q: '', tag: '', account: '', type: 'all', from: '', to: '', min: '', max: '' };
  render();
  focusSearch();
};
