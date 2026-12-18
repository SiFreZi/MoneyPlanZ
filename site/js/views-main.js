import {
  app, acts, chart, money, tagChips, accName, accColor, accounts, today, savePrefs, render, typeName, accountOptions,
} from './ctx.js';
import { live } from './model.js';
import { esc, fmtDate, fmtDateShort, fmtMonth, fmtWeekday, fmtMoney, addDays, addMonths, sum, weekday } from './util.js';
import {
  balancesAt, ledgerBalances, forecast, planned, budgetStatus, history, totalOf, amortize, loanRemainingAt, allTags, valueAt,
} from './engine.js';
import { openTx } from './forms.js';

const HORIZONS = [[90, '3 M'], [182, '6 M'], [365, '1 J'], [730, '2 J'], [1826, '5 J'], [3652, '10 J']];

function occItem(o, showAcc = true) {
  const amt = o.kind === 'transfer' ? -Math.abs(o.amount) : o.amount;
  const where = o.kind === 'transfer' ? `${accName(o.accountId)} → ${accName(o.toAccountId)}` : accName(o.accountId);
  const clickable = o.source === 'schedule' || o.source === 'loan';
  return `<li class="item planned${o.overdue ? ' overdue' : ''}"${clickable ? ` data-act="occ" data-key="${esc(o.key)}"` : ''}>
    <div class="date">${fmtDateShort(o.origDate || o.date)}</div>
    <div class="main"><div class="title">${esc(o.label)}</div>
      <div class="sub">${showAcc ? where + ' · ' : ''}${o.overdue ? '<b class="warn">überfällig</b> · ' : ''}${o.source === 'budget' ? 'Budget-Reserve' : 'geplant'} ${tagChips(o.tags)}</div></div>
    <div class="amt">${money(amt)}</div></li>`;
}

export const planBadge = (planKey) => {
  if (!planKey) return '';
  if (planKey.startsWith('s:')) return ' <span class="badge" title="Wiederkehrende Buchung">🔁</span>';
  if (planKey.startsWith('l:') || planKey.startsWith('lx:')) return ' <span class="badge" title="Kreditrate">📉</span>';
  return ' <span class="badge">geplant</span>';
};

export function txItem(t, { showDate = true, accountId, balanceAfter } = {}) {
  let amt = t.amount, where = accName(t.accountId), title = t.payee || t.note || (t.kind === 'transfer' ? 'Umbuchung' : 'Buchung');
  if (t.kind === 'transfer') {
    amt = accountId === t.toAccountId ? Math.abs(t.amount) : -Math.abs(t.amount);
    where = `${accName(t.accountId)} → ${accName(t.toAccountId)}`;
  }
  return `<li class="item${t.kind === 'transfer' ? ' transfer' : ''}" data-act="editTx" data-id="${t.id}">
    ${showDate ? `<div class="date">${fmtDateShort(t.date)}</div>` : ''}
    <div class="main"><div class="title">${esc(title)}${planBadge(t.planKey)}${t.importHashes?.length ? ' <span class="badge">importiert</span>' : ''}</div>
      <div class="sub">${where} ${tagChips(t.tags)}${t.payee && t.note ? ` · <span class="muted">${esc(t.note.slice(0, 80))}</span>` : ''}</div></div>
    <div class="amt">${money(amt)}${balanceAfter != null ? `<div class="bal" title="Kontostand nach der Buchung">${money(balanceAfter)}</div>` : ''}</div></li>`;
}

export function budgetBar(st) {
  const pct = Math.max(0, Math.min(100, Math.round(st.ratio * 100)));
  const plannedPct = st.available > 0 ? Math.max(0, Math.min(100 - pct, Math.round((st.planned / st.available) * 100))) : 0;
  const cls = st.remaining < 0 ? 'bad' : st.free < 0 || st.ratio > 0.85 ? 'warn' : 'ok';
  const elapsedPct = Math.round((st.elapsed ?? 0) * 100);
  const tip = `Zeitraum zu ${elapsedPct} % vorbei · ${st.daysLeft} von ${st.daysTotal} Tagen übrig`;
  return `<div class="bar-wrap"><div class="bar ${cls}"><i style="width:${pct}%"></i><i class="pl" style="width:${plannedPct}%"></i></div>${st.elapsed != null ? `<span class="bar-mark" style="left:${elapsedPct}%" data-tip="${tip}" title="${tip}"></span>` : ''}</div>`;
}

// ---------- home ----------

app.views.home = {
  render() {
    const t = today();
    const accs = accounts();
    if (!accs.length) {
      return `<section class="card hero-empty"><h2>Willkommen 👋</h2>
        <p>Lege dein erstes Konto an – oder schau dir die App mit Beispieldaten an.</p>
        <div class="actions wrap"><button class="btn primary" data-act="newAccount">Konto anlegen</button>
        <button class="btn" data-act="loadDemo">Beispieldaten laden</button>
        <button class="btn ghost" data-act="go" data-view="settings">Mit Tresor verbinden</button></div></section>`;
    }
    const bal = balancesAt(app.state, t);
    const total = totalOf(app.state, bal);
    const loans = live(app.state, 'loans');
    const debt = sum(loans, (l) => loanRemainingAt(l, t));
    const fc = forecast(app.state, { today: t, to: addDays(t, 90), includeOverdue: app.prefs.fcOverdue, includeBudgets: app.prefs.fcBudgets });
    const in30 = addDays(t, 30);
    const realizedOverdue = planned(app.state, addDays(t, -30), addDays(t, -1));
    const upcoming = planned(app.state, t, addDays(t, 14));
    const budgets = live(app.state, 'budgets').map((b) => ({ b, st: budgetStatus(app.state, b, t) }));
    const hist = history(app.state, addDays(t, -60), t);
    const warn = accs.filter((a) => !a.excludeFromTotal && fc.min[a.id] && fc.min[a.id].v < 0);
    const recent = live(app.state, 'transactions').filter((x) => x.date <= t).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.updatedAt - a.updatedAt)).slice(0, 6);

    return `
    <section class="kpis">
      <div class="kpi"><span>Kontostand gesamt</span>${money(total, 'xl')}</div>
      ${debt ? `<div class="kpi"><span>Kredite</span>${money(-debt, 'xl')}</div><div class="kpi"><span>Netto</span>${money(total - debt, 'xl')}</div>` : ''}
      <div class="kpi"><span>in 30 Tagen (Prognose)</span>${money(valueAt(fc.total, in30), 'xl')}</div>
    </section>
    ${warn.map((a) => `<div class="alert bad">⚠ ${esc(a.name)} rutscht laut Prognose am <b>${fmtDate(fc.min[a.id].d)}</b> auf ${money(fc.min[a.id].v)}.</div>`).join('')}
    <section class="card">
      <div class="card-head"><h3>Verlauf & Prognose (90 Tage)</h3><button class="btn small ghost" data-act="go" data-view="forecast">Details →</button></div>
      ${chart({ today: t, height: 200, series: [{ name: 'Gesamt', color: 'var(--accent)', points: [...hist.total, ...fc.total.slice(1)], width: 2.5 }] })}
    </section>
    <div class="cols">
      <section class="card">
        <div class="card-head"><h3>Konten</h3><button class="btn small ghost" data-act="go" data-view="accounts">Verwalten</button></div>
        <ul class="list">${accs.map((a) => `<li class="item" data-act="go" data-view="tx" data-account="${a.id}">
          <div class="dot" style="background:${accColor(a.id)}"></div>
          <div class="main"><div class="title">${esc(a.name)}</div><div class="sub">${typeName(a.type)} · in 30 T.: ${fmtMoney(valueAt(fc.series[a.id], in30))}</div></div>
          <div class="amt">${money(bal[a.id])}</div></li>`).join('')}</ul>
      </section>
      <section class="card">
        <div class="card-head"><h3>Budgets</h3><button class="btn small ghost" data-act="go" data-view="budgets">Alle →</button></div>
        ${budgets.length ? `<ul class="list">${budgets.map(({ b, st }) => `<li class="item col" data-act="go" data-view="budgets">
          <div class="row"><b>${esc(b.name)}</b><span class="spacer"></span>noch ${money(st.remaining)} <span class="muted small">/ ${fmtMoney(st.available)}</span></div>
          ${budgetBar(st)}<div class="sub">${st.daysLeft} Tage übrig · ca. ${fmtMoney(st.perDay)}/Tag</div></li>`).join('')}</ul>`
          : '<p class="muted">Noch keine Budgets. <a href="#" data-act="newBudget">Budget anlegen</a></p>'}
      </section>
    </div>
    <div class="cols">
      <section class="card">
        <div class="card-head"><h3>Anstehend (14 Tage)</h3><button class="btn small ghost" data-act="go" data-view="plan">Kalender →</button></div>
        ${realizedOverdue.length ? `<h4 class="warn">Überfällig – buchen oder auslassen</h4><ul class="list">${realizedOverdue.map((o) => occItem({ ...o, overdue: true })).join('')}</ul>` : ''}
        ${upcoming.length ? `<ul class="list">${upcoming.map((o) => occItem(o)).join('')}</ul>` : '<p class="muted">Nichts geplant.</p>'}
      </section>
      <section class="card">
        <div class="card-head"><h3>Letzte Buchungen</h3><button class="btn small ghost" data-act="go" data-view="tx">Alle →</button></div>
        ${recent.length ? `<ul class="list">${recent.map((x) => txItem(x)).join('')}</ul>` : '<p class="muted">Noch keine Buchungen.</p>'}
      </section>
    </div>`;
  },
};

// ---------- transactions ----------

app.views.tx = {
  render(p) {
    const f = (app.ui.txf ||= { q: '', account: '', tag: '', month: today().slice(0, 7), type: '' });
    if (p.account) { f.account = p.account; p.account = undefined; }
    const months = [...new Set(live(app.state, 'transactions').map((t) => t.date.slice(0, 7)))].sort().reverse();
    if (!months.includes(today().slice(0, 7))) months.unshift(today().slice(0, 7));
    const q = f.q.trim().toLowerCase();
    const list = live(app.state, 'transactions').filter((t) => {
      if (f.month && !t.date.startsWith(f.month)) return false;
      if (f.account && t.accountId !== f.account && t.toAccountId !== f.account) return false;
      if (f.tag && !(t.tags || []).includes(f.tag)) return false;
      if (f.type === 'in' && !(t.kind !== 'transfer' && t.amount > 0)) return false;
      if (f.type === 'out' && !(t.kind !== 'transfer' && t.amount < 0)) return false;
      if (f.type === 'transfer' && t.kind !== 'transfer') return false;
      if (q && !`${t.payee} ${t.note} ${(t.tags || []).join(' ')} ${(t.amount / 100).toFixed(2)}`.toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.updatedAt - a.updatedAt));
    const income = sum(list.filter((t) => t.kind !== 'transfer' && t.amount > 0), (t) => t.amount);
    const spend = sum(list.filter((t) => t.kind !== 'transfer' && t.amount < 0), (t) => t.amount);
    const groups = new Map();
    for (const t of list.slice(0, 1500)) { if (!groups.has(t.date)) groups.set(t.date, []); groups.get(t.date).push(t); }
    // Balances come from the whole ledger, so filters only change which bookings are listed.
    const led = ledgerBalances(app.state, f.account || null);
    const balNow = balancesAt(app.state, today());
    const todayBal = f.account ? (balNow[f.account] ?? 0) : totalOf(app.state, balNow);
    return `
    <div class="toolbar">
      <input type="search" placeholder="Suchen …" value="${esc(f.q)}" data-filter="q">
      <select data-filter="month"><option value="">alle Monate</option>${months.map((m) => `<option value="${m}"${m === f.month ? ' selected' : ''}>${fmtMonth(m + '-01')}</option>`).join('')}</select>
      <select data-filter="account">${accountOptions(f.account, { blank: 'alle Konten', withArchived: true })}</select>
      <select data-filter="tag"><option value="">alle Tags</option>${allTags(app.state).map((t) => `<option${t === f.tag ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
      <select data-filter="type">${[['', 'alle Arten'], ['out', 'Ausgaben'], ['in', 'Einnahmen'], ['transfer', 'Umbuchungen']].map(([v, l]) => `<option value="${v}"${v === f.type ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <button class="btn" data-act="go" data-view="import">Import</button>
    </div>
    <section class="kpis">
      <div class="kpi"><span>Kontostand heute${f.account ? ` · ${accName(f.account)}` : ' · alle Konten'}</span>${money(todayBal, 'xl')}</div>
    </section>
    <div class="sumline"><span>Einnahmen ${money(income)}</span><span>Ausgaben ${money(spend)}</span><span>Saldo ${money(income + spend)}</span><span class="muted">${list.length} Buchungen</span></div>
    ${list.length ? [...groups].map(([d, items]) => `<section class="day"><h4><span>${fmtWeekday(d)}, ${fmtDate(d)}${d > today() ? ' <span class="badge">Zukunft</span>' : ''}</span><span class="day-bal" title="Kontostand am Ende dieses Tages">Kontostand ${money(led.dayEnd.get(d) ?? todayBal)}</span></h4>
      <ul class="list">${items.map((t) => txItem(t, { showDate: false, accountId: f.account, balanceAfter: led.after.get(t.id) })).join('')}</ul></section>`).join('')
      : '<div class="card muted">Keine Buchungen für diesen Filter.</div>'}`;
  },
};

// ---------- planning ----------

app.views.plan = {
  render() {
    const tab = app.ui.planTab || 'cal';
    return `<div class="tabs">
      <button class="${tab === 'cal' ? 'on' : ''}" data-act="planTab" data-tab="cal">Kalender</button>
      <button class="${tab === 'list' ? 'on' : ''}" data-act="planTab" data-tab="list">Wiederkehrend</button>
      <span class="spacer"></span>
      <button class="btn primary small" data-act="newSchedule">+ Planen</button></div>
      ${tab === 'cal' ? calendar() : scheduleList()}`;
  },
};
acts.planTab = (d) => { app.ui.planTab = d.tab; render(); };

function calendar() {
  const t = today();
  const month = app.ui.calMonth || t.slice(0, 7);
  const first = month + '-01';
  const last = addDays(addMonths(first, 1), -1);
  const gridStart = addDays(first, -(weekday(first) - 1));
  const gridEnd = addDays(last, 7 - weekday(last));
  const occ = planned(app.state, gridStart < addDays(t, -30) ? addDays(t, -30) : gridStart, gridEnd).filter((o) => o.date >= gridStart);
  const txs = live(app.state, 'transactions').filter((x) => x.date >= gridStart && x.date <= gridEnd);
  const byDay = new Map();
  const add = (d, kind, item) => { if (!byDay.has(d)) byDay.set(d, { tx: [], occ: [] }); byDay.get(d)[kind].push(item); };
  for (const x of txs) add(x.date, 'tx', x);
  for (const o of occ) add(o.date, 'occ', o);
  const sel = app.ui.calDay && app.ui.calDay >= gridStart && app.ui.calDay <= gridEnd ? app.ui.calDay : null;
  const net = (items) => sum(items.filter((x) => x.kind !== 'transfer'), (x) => x.amount);
  let cells = '';
  for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) {
    const e = byDay.get(d) || { tx: [], occ: [] };
    const cls = [d.slice(0, 7) !== month ? 'other' : '', d === t ? 'today' : '', d === sel ? 'sel' : '', d < t ? 'past' : ''].join(' ');
    const bookedNet = net(e.tx);
    const planNet = net(e.occ);
    cells += `<button class="cal-day ${cls}" data-act="calDay" data-day="${d}">
      <span class="n">${Number(d.slice(8))}</span>
      ${e.tx.length ? `<span class="c-tx ${bookedNet < 0 ? 'neg' : 'pos'}">${fmtMoney(bookedNet, true)}</span>` : ''}
      ${e.occ.length ? `<span class="c-occ ${planNet < 0 ? 'neg' : 'pos'}">${e.occ.length > 1 ? e.occ.length + '× ' : ''}${esc(e.occ[0].label.slice(0, 14))}</span>` : ''}
    </button>`;
  }
  const monthOcc = occ.filter((o) => o.date >= first && o.date <= last && o.kind !== 'transfer');
  const monthTx = txs.filter((x) => x.date >= first && x.date <= last && x.kind !== 'transfer');
  const dayList = sel ? byDay.get(sel) || { tx: [], occ: [] } : null;
  return `<section class="card">
    <div class="cal-head"><button class="btn small" data-act="calMove" data-d="-1">‹</button><h3>${fmtMonth(first)}</h3><button class="btn small" data-act="calMove" data-d="1">›</button>
      <button class="btn small ghost" data-act="calMove" data-d="0">Heute</button></div>
    <div class="cal-grid">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((x) => `<div class="cal-wd">${x}</div>`).join('')}${cells}</div>
    <div class="sumline"><span>gebucht ${money(sum(monthTx, (x) => x.amount))}</span><span>noch geplant ${money(sum(monthOcc.filter((o) => o.date >= t), (o) => o.amount))}</span></div>
  </section>
  ${dayList ? `<section class="card"><div class="card-head"><h3>${fmtWeekday(sel)}, ${fmtDate(sel)}</h3>
    <button class="btn small" data-act="newTxOn" data-day="${sel}">+ Buchung</button></div>
    <ul class="list">${dayList.occ.map((o) => occItem(o)).join('')}${dayList.tx.map((x) => txItem(x, { showDate: false })).join('')}</ul>
    ${!dayList.occ.length && !dayList.tx.length ? '<p class="muted">Keine Einträge.</p>' : ''}</section>` : ''}`;
}
acts.calMove = (d) => {
  const cur = (app.ui.calMonth || today().slice(0, 7)) + '-01';
  app.ui.calMonth = d.d === '0' ? today().slice(0, 7) : addMonths(cur, Number(d.d)).slice(0, 7);
  app.ui.calDay = d.d === '0' ? today() : null;
  render();
};
acts.calDay = (d) => { app.ui.calDay = app.ui.calDay === d.day ? null : d.day; render(); };
acts.newTxOn = (d) => openTx({ date: d.day });

export function freqText(s) {
  const n = s.interval || 1;
  const map = { day: ['täglich', 'Tage'], week: ['wöchentlich', 'Wochen'], month: ['monatlich', 'Monate'], year: ['jährlich', 'Jahre'] };
  if (s.freq === 'once') return 'einmalig';
  const [one, many] = map[s.freq] || ['', ''];
  return n === 1 ? one : `alle ${n} ${many}`;
}

function scheduleList() {
  const t = today();
  const list = live(app.state, 'schedules').map((s) => {
    const next = planned(app.state, t, addMonths(t, 36)).find((o) => o.refId === s.id);
    return { s, next };
  }).sort((a, b) => (a.next?.date || '9999') < (b.next?.date || '9999') ? -1 : 1);
  const monthly = (s) => {
    if (s.kind === 'transfer' || s.paused || (s.end && s.end < t)) return 0;
    const n = s.interval || 1;
    const f = { day: 30.44 / n, week: 4.345 / n, month: 1 / n, year: 1 / (12 * n) }[s.freq] || 0;
    return s.amount * f;
  };
  const inc = sum(list, ({ s }) => Math.max(0, monthly(s)));
  const out = sum(list, ({ s }) => Math.min(0, monthly(s)));
  const loans = live(app.state, 'loans').filter((l) => l.fromAccountId);
  return `<div class="sumline"><span>Ø pro Monat: Einnahmen ${money(Math.round(inc))}</span><span>Ausgaben ${money(Math.round(out))}</span><span>Rest ${money(Math.round(inc + out))}</span></div>
  <section class="card">${list.length ? `<ul class="list">${list.map(({ s, next }) => {
    const amt = s.kind === 'transfer' ? -Math.abs(s.amount) : s.amount;
    const startNote = s.start > t && next && next.date !== s.start ? `Start ${fmtDate(s.start)} · ` : '';
    return `<li class="item${s.paused ? ' paused' : ''}" data-act="editSchedule" data-id="${s.id}">
      <div class="main"><div class="title">${esc(s.name)}${s.paused ? ' <span class="badge">pausiert</span>' : ''}</div>
      <div class="sub">${freqText(s)} · ${s.kind === 'transfer' ? `${accName(s.accountId)} → ${accName(s.toAccountId)}` : accName(s.accountId)} · ${startNote}${next ? 'nächster ' + fmtDate(next.date) : 'keine weiteren'} ${tagChips(s.tags)}</div></div>
      <div class="amt">${money(amt)}</div></li>`;
  }).join('')}</ul>` : '<p class="muted">Noch keine wiederkehrenden Buchungen. Lege Gehalt, Miete, Abos, Versicherungen usw. an – daraus entsteht die Prognose.</p>'}</section>
  ${loans.length ? `<section class="card"><h3>Kreditraten</h3><ul class="list">${loans.map((l) => {
    const am = amortize(l);
    const nx = am.rows.find((r) => r.date >= t && !r.extra);
    return `<li class="item" data-act="editLoan" data-id="${l.id}"><div class="main"><div class="title">${esc(l.name)}</div>
      <div class="sub">monatlich · ${accName(l.fromAccountId)} · ${nx ? 'nächste ' + fmtDate(nx.date) : 'abbezahlt'}${am.endDate ? ' · bis ' + fmtDate(am.endDate) : ''}</div></div>
      <div class="amt">${money(-(l.payment || 0))}</div></li>`;
  }).join('')}</ul></section>` : ''}`;
}

// ---------- forecast ----------

app.views.forecast = {
  render() {
    const t = today();
    const accs = accounts();
    if (!accs.length) return '<div class="card muted">Noch keine Konten.</div>';
    const horizon = app.prefs.horizon || 365;
    const to = addDays(t, horizon);
    const fc = forecast(app.state, { today: t, to, includeOverdue: app.prefs.fcOverdue, includeBudgets: app.prefs.fcBudgets });
    const histDays = Math.min(180, Math.max(30, Math.round(horizon / 4)));
    const hist = history(app.state, addDays(t, -histDays), t);
    let sel = (app.prefs.fcAccounts || ['total']).filter((x) => x === 'total' || app.state.accounts[x]);
    if (!sel.length) sel = ['total'];
    const series = sel.map((id) => id === 'total'
      ? { name: 'Gesamt', color: 'var(--text)', width: 2.5, points: [...hist.total, ...fc.total.slice(1)] }
      : { name: app.state.accounts[id].name, color: accColor(id), points: [...hist.series[id], ...fc.series[id].slice(1)] });
    const markers = sel.filter((id) => id !== 'total' && fc.min[id].v < 0).map((id) => ({ d: fc.min[id].d, v: fc.min[id].v, label: `Tiefpunkt ${app.state.accounts[id].name}` }));
    if (sel.includes('total') && fc.totalMin.v < 0) markers.push({ d: fc.totalMin.d, v: fc.totalMin.v, label: 'Tiefpunkt gesamt' });

    // month summary
    const months = [];
    let m = t.slice(0, 7) + '-01';
    while (m <= to) {
      const end = addDays(addMonths(m, 1), -1);
      const ev = fc.events.filter((e) => e.date >= (m < t ? t : m) && e.date <= end && e.kind !== 'transfer');
      months.push({ m, inc: sum(ev.filter((e) => e.amount > 0), (e) => e.amount), out: sum(ev.filter((e) => e.amount < 0), (e) => e.amount), end: valueAt(fc.total, end < to ? end : to), acc: Object.fromEntries(accs.map((a) => [a.id, valueAt(fc.series[a.id], end < to ? end : to)])) });
      m = addMonths(m, 1);
    }
    const shown = app.ui.fcAll ? fc.events : fc.events.slice(0, 120);
    return `
    <div class="toolbar">
      <div class="seg small">${HORIZONS.map(([d, l]) => `<button class="${d === horizon ? 'on' : ''}" data-act="fcHorizon" data-d="${d}">${l}</button>`).join('')}</div>
      <label class="check"><input type="checkbox" data-pref="fcBudgets"${app.prefs.fcBudgets ? ' checked' : ''}> Budgets einplanen</label>
      <label class="check"><input type="checkbox" data-pref="fcOverdue"${app.prefs.fcOverdue ? ' checked' : ''}> Überfällige einrechnen</label>
    </div>
    <div class="chips">${[['total', 'Gesamt', 'var(--text)'], ...accs.map((a) => [a.id, a.name, accColor(a.id)])].map(([id, name, c]) =>
      `<button class="chip${sel.includes(id) ? ' on' : ''}" data-act="fcToggle" data-id="${id}"><i class="dot" style="background:${c}"></i>${esc(name)}</button>`).join('')}</div>
    <section class="card">${chart({ today: t, to, height: 300, series, markers })}
      <p class="muted small">Durchgezogen = gebucht, gestrichelt = geplant. Antippen/Hovern zeigt den Stand an einem Tag.</p></section>
    <section class="kpis">${accs.map((a) => `<div class="kpi"><span>${esc(a.name)}</span>${money(fc.end[a.id])}
      <small>Tiefpunkt ${fmtMoney(fc.min[a.id].v)} am ${fmtDateShort(fc.min[a.id].d)}</small></div>`).join('')}
      <div class="kpi"><span>Gesamt am ${fmtDate(to)}</span>${money(valueAt(fc.total, to))}<small>Veränderung ${fmtMoney(valueAt(fc.total, to) - fc.total[0].v)}</small></div></section>
    <section class="card"><h3>Monate</h3><div class="table-wrap"><table class="table">
      <thead><tr><th>Monat</th><th class="r">Einnahmen</th><th class="r">Ausgaben</th>${accs.map((a) => `<th class="r">${esc(a.name)}</th>`).join('')}<th class="r">Gesamt (Monatsende)</th></tr></thead>
      <tbody>${months.map((r) => `<tr><td>${fmtMonth(r.m)}</td><td class="r">${money(r.inc)}</td><td class="r">${money(r.out)}</td>
        ${accs.map((a) => `<td class="r">${money(r.acc[a.id])}</td>`).join('')}<td class="r"><b>${money(r.end)}</b></td></tr>`).join('')}</tbody></table></div></section>
    <section class="card"><h3>Kommende Bewegungen</h3><div class="table-wrap"><table class="table">
      <thead><tr><th>Datum</th><th>Was</th><th>Konto</th><th class="r">Betrag</th><th class="r">Stand Konto</th><th class="r">Gesamt</th></tr></thead>
      <tbody>${shown.map((e) => {
        const amt = e.kind === 'transfer' ? Math.abs(e.amount) : e.amount;
        const click = e.source === 'booked' ? `data-act="editTx" data-id="${e.id}"` : e.source === 'budget' ? '' : `data-act="occ" data-key="${esc(e.key)}"`;
        return `<tr ${click} class="${e.overdue ? 'overdue' : ''} ${click ? 'click' : ''}"><td>${fmtDateShort(e.date)}${e.overdue ? ' ⚠' : ''}</td><td>${esc(e.label)} ${e.source === 'booked' ? '<span class="badge">gebucht</span>' : ''}</td>
        <td>${e.kind === 'transfer' ? `${accName(e.accountId)} → ${accName(e.toAccountId)}` : accName(e.accountId)}</td>
        <td class="r">${e.kind === 'transfer' ? `<span class="money">${fmtMoney(amt)}</span>` : money(amt)}</td>
        <td class="r">${money(e.balances[e.kind === 'transfer' ? e.toAccountId : e.accountId] ?? 0)}</td><td class="r">${money(e.total)}</td></tr>`;
      }).join('')}</tbody></table></div>
      ${fc.events.length > shown.length ? `<button class="btn" data-act="fcAll">Alle ${fc.events.length} anzeigen</button>` : ''}</section>`;
  },
};
acts.fcHorizon = (d) => { app.prefs.horizon = Number(d.d); app.ui.fcAll = false; savePrefs(); render(); };
acts.fcAll = () => { app.ui.fcAll = true; render(); };
acts.fcToggle = (d) => {
  const sel = new Set(app.prefs.fcAccounts || ['total']);
  if (sel.has(d.id)) sel.delete(d.id); else sel.add(d.id);
  app.prefs.fcAccounts = [...sel];
  savePrefs();
  render();
};

export { occItem };
