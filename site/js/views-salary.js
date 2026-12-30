import {
  app, acts, render, savePrefs, money, accName, accColor, accounts, today, downloadBlob,
} from './ctx.js';
import { live, PERIODS } from './model.js';
import { esc, fmtMoney, fmtDate, fmtDateShort, fmtMonth, sum, addMonths, diffDays } from './util.js';
import { matchesBudget, planned, budgetReserves } from './engine.js';
import {
  collect, aggregate, topN, sankeyModel, groupKeys, salaryReceipts, salaryCycleStarts, salaryMonths,
} from './analysis.js';
import { COLORS, REST_COLOR, sankey } from './viz.js';
import { txItem } from './views-main.js';

const FLOWS = { all: 'Alles', booked: 'Nur gebucht', planned: 'Nur geplant' };
const LIST_FLOWS = { all: 'Alle', booked: 'Gebucht', planned: 'Noch offen' };
const plainAcc = (id) => app.state.accounts[id]?.name || '–';
const pct = (v, total) => (total ? (Math.round((v / total) * 1000) / 10).toLocaleString('de-DE') : '0') + ' %';

function cfg() {
  if (!app.prefs.sal) app.prefs.sal = { tags: ['gehalt'], accounts: [], payees: true, flow: 'all', period: null, focus: null, budgets: false, transfers: false };
  const c = app.prefs.sal;
  if (!Array.isArray(c.tags)) c.tags = ['gehalt'];
  if (!Array.isArray(c.accounts)) c.accounts = [];
  if (!c.flow || !FLOWS[c.flow]) c.flow = 'all';
  if (c.payees == null) c.payees = true;
  if (c.budgets == null) c.budgets = false;
  if (c.transfers == null) c.transfers = false;
  return c;
}
function persist() {
  const { focus, ...rest } = cfg();
  app.prefs.sal = rest;
  savePrefs();
}

function incomeTags() {
  const tags = new Set();
  for (const coll of ['transactions', 'schedules']) {
    for (const item of live(app.state, coll)) {
      if (item.kind !== 'transfer' && item.amount > 0) for (const tag of item.tags || []) tags.add(tag);
    }
  }
  return [...tags].sort((a, b) => a.localeCompare(b, 'de'));
}

function periodsFor(t) {
  const c = cfg();
  // 13 months back is enough for the picker; salaryMonths extends both ends from the pattern.
  const from = addMonths(t, -13);
  const receipts = salaryReceipts(app.state, { tags: c.tags, from, to: addMonths(t, 13), includePlanned: true });
  return { receipts, periods: salaryMonths(salaryCycleStarts(receipts), { today: t }) };
}

const SAVINGS_TYPES = new Set(['spar', 'depot']);

// Where the unspent salary went: net transfers into savings accounts (spar / depot) from the
// selected accounts, capped at what is actually left over. The rest stays unplanned. With
// allTransfers, transfers between other accounts (e.g. Giro -> Giro) count as well.
function savingsSplit({ from, to, accountIds, today, overdue, includeRealized, includePlanned, limit, allTransfers = false }) {
  if (!(limit > 0)) return { groups: [], left: 0 };
  const savings = new Set(live(app.state, 'accounts').filter((a) => SAVINGS_TYPES.has(a.type)).map((a) => a.id));
  if (!savings.size && !allTransfers) return { groups: [], left: limit };
  const scope = (id) => !accountIds.length || accountIds.includes(id);
  const moves = [];
  if (includeRealized) {
    for (const x of live(app.state, 'transactions')) {
      if (x.kind === 'transfer' && x.date >= from && x.date <= to) moves.push(x);
    }
  }
  if (includePlanned) {
    const start = overdue ? from : from > today ? from : today;
    if (start <= to) {
      for (const o of planned(app.state, start, to)) {
        if (o.kind === 'transfer' && o.date >= from && o.date <= to) moves.push(o);
      }
    }
  }
  const net = new Map();
  for (const m of moves) {
    const amt = Math.abs(m.amount) || 0;
    const fromSav = savings.has(m.accountId), toSav = savings.has(m.toAccountId);
    if (!amt || fromSav === toSav) continue;
    if (toSav && scope(m.accountId)) net.set(m.toAccountId, (net.get(m.toAccountId) || 0) + amt);
    else if (fromSav && scope(m.toAccountId)) net.set(m.accountId, (net.get(m.accountId) || 0) - amt);
  }
  if (allTransfers) {
    for (const m of moves) {
      const amt = Math.abs(m.amount) || 0;
      if (!amt || m.accountId === m.toAccountId) continue;
      if (savings.has(m.accountId) || savings.has(m.toAccountId)) continue;
      if (!scope(m.accountId) && !scope(m.toAccountId)) continue;
      net.set(m.toAccountId, (net.get(m.toAccountId) || 0) + amt);
      net.set(m.accountId, (net.get(m.accountId) || 0) - amt);
    }
  }
  let left = limit;
  const groups = [];
  for (const [id, sum] of [...net].sort((a, b) => b[1] - a[1])) {
    const v = Math.min(sum, left);
    if (v <= 0) continue;
    left -= v;
    groups.push({ key: 'acc|' + id, label: plainAcc(id), sum: v });
  }
  return { groups, left };
}

function pickIndex(periods, t, key) {
  if (key) {
    const i = periods.findIndex((p) => p.key === key);
    if (i >= 0) return i;
  }
  const cur = periods.findIndex((p) => p.current);
  if (cur >= 0) return cur;
  let last = -1;
  for (let i = 0; i < periods.length; i++) if (periods[i].start <= t) last = i;
  return last >= 0 ? last : 0;
}

const prefixed = (groups, dim) => groups.map((g) => ({ ...g, key: `${dim}|${g.key}` }));
const colorize = (groups) => groups.map((g, i) => ({ ...g, color: g.rest ? REST_COLOR : COLORS[i % COLORS.length] }));

function focusItems(items, focus) {
  if (!focus) return items;
  const i = focus.indexOf('|');
  const dim = focus.slice(0, i), key = focus.slice(i + 1);
  if (dim === 'tagin') return items.filter((x) => (x.tags[0] || '') === key && x.amount > 0);
  return items.filter((x) => groupKeys(x, dim).includes(key));
}

function focusLabel(focus, groups) {
  return groups.find((g) => g.key === focus)?.label || focus.split('|')[1] || '';
}

function innerWidth() {
  const v = document.getElementById('view');
  if (!v) return 800;
  const cs = getComputedStyle(v);
  return Math.max(280, v.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 34);
}

function tagChips(c, list) {
  return [...list].sort((a, b) => a.localeCompare(b, 'de')).map((x) => `<button class="chip${c.tags.includes(x) ? ' on' : ''}" data-act="salTag" data-tag="${esc(x)}">#${esc(x)}</button>`).join('');
}
function accChips(c) {
  return accounts(true).map((x) => `<button class="chip${c.accounts.includes(x.id) ? ' on' : ''}" data-act="salAcc" data-id="${x.id}"><i class="dot" style="background:${accColor(x.id)}"></i>${esc(x.name)}</button>`).join('');
}
function planItem(i) {
  return `<li class="item planned${i.overdue ? ' overdue' : ''}" data-act="occ" data-key="${esc(i.occKey)}">
    <div class="date">${fmtDateShort(i.date)}</div>
    <div class="main"><div class="title">${esc(i.payee || i.note || 'Geplant')} <span class="badge">${i.overdue ? 'überfällig' : 'geplant'}</span></div>
    <div class="sub">${accName(i.accountId)} ${(i.tags || []).map((x) => `<span class="tag">#${esc(x)}</span>`).join('')}</div></div>
    <div class="amt">${money(i.amount)}</div></li>`;
}

function setupCard(c) {
  const list = [...new Set([...c.tags, 'gehalt', ...incomeTags()])].slice(0, 30);
  return `<section class="card sal-filter">
    <div class="chips"><span class="muted small">Gehalt:</span>${tagChips(c, list)}</div>
    <div class="chips"><span class="muted small">Konten:</span>${accChips(c)}${c.accounts.length ? '<button class="chip" data-act="salAccAll">alle Konten</button>' : '<span class="muted small">alle</span>'}</div>
    <p class="muted small">Der Gehaltsmonat beginnt mit dem Gehaltseingang und endet am Tag vor dem nächsten. Die Kontenauswahl filtert nur die Buchungen.</p>
  </section>`;
}

// ---------- view ----------

app.views.salary = {
  nav: 'salary',
  render() {
    const t = today();
    const c = cfg();
    const hasData = live(app.state, 'transactions').length || live(app.state, 'schedules').length;
    if (!hasData) {
      return `<h2>Gehaltsmonat</h2><section class="card muted">Noch keine Buchungen. Erfasse dein Gehalt als Einnahme – dann zeigt diese Ansicht Monat für Monat, was schon passiert ist und was noch ansteht.</section>`;
    }

    const { receipts, periods } = periodsFor(t);
    if (!c.tags.length || !periods.length) {
      const title = !c.tags.length ? 'Gehalt auswählen' : 'Kein Gehaltseingang gefunden';
      const text = !c.tags.length
        ? 'Wähle oben aus, mit welchem Tag deine Gehaltseingänge markiert sind.'
        : 'Markiere deine Gehaltseingänge als Einnahme mit dem Tag <b>#gehalt</b> oder wähle oben einen anderen Tag. Geplante Gehaltseingänge aus einer Wiederholung zählen auch.';
      return `<div class="toolbar"><h2 class="grow">Gehaltsmonat</h2></div>
        ${setupCard(c)}
        <section class="card"><h3>${title}</h3><p>${text}</p>
        <div class="actions wrap"><button class="btn primary" data-act="newTx" data-kind="income">+ Einnahme erfassen</button>
        <button class="btn" data-act="newSchedule" data-kind="income">+ Gehalt als Serie</button></div></section>`;
    }

    const idx = pickIndex(periods, t, c.period);
    const period = periods[idx];
    const openPeriod = period.end >= t;
    const range = { from: period.start, to: period.end };
    const allItems = collect(app.state, { ...range, accountIds: c.accounts, includePlanned: true, includeOverdue: openPeriod, today: t });
    const bookedItems = allItems.filter((i) => !i.planned);
    const plannedItems = allItems.filter((i) => i.planned);
    const flowItems = c.flow === 'booked' ? bookedItems : c.flow === 'planned' ? plannedItems : allItems;

    const income = {
      booked: sum(bookedItems.filter((i) => i.amount > 0), (i) => i.amount),
      planned: sum(plannedItems.filter((i) => i.amount > 0), (i) => i.amount),
    };
    const expense = {
      booked: -sum(bookedItems.filter((i) => i.amount < 0), (i) => i.amount),
      planned: -sum(plannedItems.filter((i) => i.amount < 0), (i) => i.amount),
    };
    const incTotal = income.booked + income.planned;
    const outTotal = expense.booked + expense.planned;
    const saldo = incTotal - outTotal;

    const len = diffDays(period.start, period.end) + 1;
    const dayNo = Math.max(0, Math.min(len, diffDays(period.start, t) + 1));
    const running = period.start <= t && t <= period.end;
    const future = period.start > t;
    const daysLeft = running ? diffDays(t, period.end) + 1 : 0;
    const elapsedPct = Math.round(((running ? dayNo : future ? 0 : len) / Math.max(1, len)) * 100);
    const perDay = running && daysLeft > 0 ? Math.floor(saldo / daysLeft) : null;
    const salaryIn = receipts.filter((r) => r.date >= period.start && r.date <= period.end);
    const salaryTotal = sum(salaryIn, (r) => r.amount);
    const status = running ? `läuft · Tag ${dayNo} von ${len} · noch ${daysLeft} Tage`
      : future ? `beginnt in ${diffDays(t, period.start)} Tagen · ${len} Tage`
        : `abgeschlossen · ${len} Tage`;

    const tagList = [...new Set([...c.tags, 'gehalt', ...incomeTags()])].slice(0, 30);

    const incGroups = prefixed(topN(aggregate(flowItems, 'tag', 'in', plainAcc), 6), 'tagin');
    const outGroups = colorize(prefixed(topN(aggregate(flowItems, 'tag', 'out', plainAcc), 10), 'tag'));
    const catColor = new Map(outGroups.map((g) => [g.key, g.color]));
    const flowSaldo = Math.max(0, sum(incGroups, (g) => g.sum) - sum(outGroups, (g) => g.sum));
    const savings = savingsSplit({
      from: period.start, to: period.end, accountIds: c.accounts, today: t, overdue: openPeriod,
      includeRealized: c.flow !== 'planned', includePlanned: c.flow !== 'booked', limit: flowSaldo,
      allTransfers: !!c.transfers,
    });
    const budgetReserve = c.budgets && c.flow !== 'booked'
      ? -sum(budgetReserves(app.state, { from: period.start, to: period.end, today: t, accountIds: c.accounts }), (e) => e.amount)
      : 0;
    const savingGroups = [...savings.groups];
    if (budgetReserve > 0) savingGroups.push({ key: 'budget|reserve', label: 'Budgetreserve', sum: budgetReserve });
    const model = sankeyModel({
      incomeGroups: incGroups, expenseGroups: outGroups,
      hubLabel: incGroups.length ? 'Einnahmen' : 'Ausgaben',
      withPayees: c.payees, accName: plainAcc,
      savingGroups, leftoverLabel: 'unverplant',
    });

    const allOutGroups = colorize(prefixed(topN(aggregate(allItems, 'tag', 'out', plainAcc), 10), 'tag'));
    const tableRows = allOutGroups.map((g) => ({
      ...g,
      booked: -sum(g.items.filter((i) => !i.planned && i.amount < 0), (i) => i.amount),
      planned: -sum(g.items.filter((i) => i.planned && i.amount < 0), (i) => i.amount),
    }));

    const budgets = live(app.state, 'budgets')
      .filter((b) => !c.accounts.length || !b.accountIds?.length || b.accountIds.some((id) => c.accounts.includes(id)))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((b) => {
        const items = allItems.filter((i) => matchesBudget(b, i));
        const booked = -sum(items.filter((i) => !i.planned && i.amount < 0), (i) => i.amount);
        const plannedAmt = -sum(items.filter((i) => i.planned && i.amount < 0), (i) => i.amount);
        const total = booked + plannedAmt;
        return { b, booked, planned: plannedAmt, total, ratio: b.amount ? total / b.amount : 0 };
      });
    const budgetTotal = sum(budgets, (r) => r.total);
    const budgetLimit = sum(budgets, (r) => r.b.amount || 0);

    const listFlow = app.ui.salListFlow || 'all';
    const listItems = (listFlow === 'booked' ? bookedItems : listFlow === 'planned' ? plannedItems : allItems)
      .slice().sort((a, b) => a.date.localeCompare(b.date));
    const focusList = focusItems(listItems, c.focus);
    const list = focusList.slice(0, app.ui.salAll ? 2000 : 60);
    const focusName = c.focus ? focusLabel(c.focus, [...outGroups, ...allOutGroups, ...incGroups]) : '';

    const flowText = c.flow === 'booked' ? 'Nur bereits gebuchte Buchungen.'
      : c.flow === 'planned' ? 'Nur geplante und noch offene Buchungen.'
        : 'Gebuchte und geplante Buchungen zusammen.';

    return `<div class="toolbar"><h2 class="grow">Gehaltsmonat</h2><button class="btn small" data-act="salCsv">CSV</button></div>

    <section class="card sal-filter">
      <div class="sal-nav">
        <button class="btn small" data-act="salMove" data-d="-1"${idx === 0 ? ' disabled' : ''} aria-label="Voriger Gehaltsmonat">‹</button>
        <div class="sal-title"><select data-change="salPick" aria-label="Gehaltsmonat wählen">${periods.map((p, i) => `<option value="${p.key}"${i === idx ? ' selected' : ''}>${esc(fmtMonth(p.month + '-01'))}${p.estimated ? ' ≈' : ''}</option>`).join('')}</select>
          <span class="muted small">${fmtDate(period.start)} – ${fmtDate(period.end)}</span></div>
        <button class="btn small" data-act="salMove" data-d="1"${idx === periods.length - 1 ? ' disabled' : ''} aria-label="Nächster Gehaltsmonat">›</button>
        <button class="btn small ghost" data-act="salToday">Aktuell</button>
      </div>
      <div class="sal-days"><i style="width:${elapsedPct}%"></i></div>
      <div class="sal-status">
        <span>${status}</span>
        ${salaryTotal ? `<span>${c.accounts.length ? 'Gehaltseingänge (alle Konten)' : 'Gehaltseingänge'}: <b>${fmtMoney(salaryTotal)}</b>${salaryIn.length > 1 ? ` · ${salaryIn.length} Eingänge` : ''}${salaryIn[0] ? ` · ab ${fmtDate(salaryIn[0].date)}` : ''}</span>` : ''}
        ${!period.startKnown ? '<span class="warn">Beginn geschätzt – vor dem ersten erfassten Gehaltseingang</span>'
          : !period.endKnown ? '<span class="warn">Ende geschätzt – nächster Gehaltseingang unbekannt</span>' : ''}
      </div>
      <div class="chips"><span class="muted small">Gehalt:</span>${tagChips(c, tagList)}</div>
      <div class="chips"><span class="muted small">Konten:</span>${accChips(c)}${c.accounts.length ? '<button class="chip" data-act="salAccAll">alle Konten</button>' : '<span class="muted small">alle</span>'}</div>
    </section>

    <section class="kpis">
      <div class="kpi"><span>Einnahmen</span>${money(incTotal, 'xl')}<small>gebucht ${fmtMoney(income.booked)} · geplant ${fmtMoney(income.planned)}</small></div>
      <div class="kpi"><span>Ausgaben</span>${money(-outTotal, 'xl')}<small>gebucht ${fmtMoney(expense.booked)} · geplant ${fmtMoney(expense.planned)}</small></div>
      <div class="kpi"><span>Übrig</span>${money(saldo, 'xl')}<small>${saldo < 0 ? 'mehr ausgegeben als eingenommen' : `Sparquote ${pct(saldo, incTotal)}`}</small></div>
      ${perDay != null ? `<div class="kpi"><span>Pro Tag übrig</span>${money(perDay, 'xl')}<small>bis ${fmtDate(period.end)}</small></div>` : ''}
    </section>

    <section class="card">
      <div class="card-head"><h3>💸 Geldfluss</h3><span class="spacer"></span>
        <label class="check small"><input type="checkbox" data-change="salPayees"${c.payees ? ' checked' : ''}> Empfänger</label>
      </div>
      <div class="seg small">${Object.entries(FLOWS).map(([k, l]) => `<button class="${c.flow === k ? 'on' : ''}" data-act="salFlow" data-k="${k}">${l}</button>`).join('')}</div>
      <div class="chips">
        <label class="check small"><input type="checkbox" data-change="salBudgets"${c.budgets ? ' checked' : ''}${c.flow === 'booked' ? ' disabled' : ''}> Budgets einrechnen</label>
        <label class="check small"><input type="checkbox" data-change="salTransfers"${c.transfers ? ' checked' : ''}> Umbuchungen einrechnen</label>
      </div>
      <p class="muted small">${flowText} Breite = Betrag${c.payees ? ', rechts die Empfänger' : ''}. Antippen filtert die Liste.</p>
      ${sankey(model, { width: Math.max(innerWidth(), c.payees ? 560 : 340), colorOf: (k) => catColor.get(k) || COLORS[0], focus: c.focus, act: 'salFocus' })}
      ${flowSaldo > 0 ? `<p class="muted small">„gespart“ = Umbuchungen auf Spar- und Depotkonten${c.transfers ? ' bzw. auf sonstige Konten' : ''} im Zeitraum, „unverplant“ = der Rest, der einfach auf dem Konto bleibt.${budgetReserve > 0 ? ' Offene Budgetreserven sind wie in der Prognose abgezogen.' : ''}</p>` : ''}
    </section>

    <section class="card">
      <div class="card-head"><h3>Ausgaben nach Kategorie</h3><span class="muted small">gebucht + geplant</span></div>
      ${tableRows.length ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>Kategorie</th><th class="r">gebucht</th><th class="r">geplant</th><th class="r">gesamt</th></tr></thead>
        <tbody>${tableRows.map((g) => `<tr class="click" data-act="salFocus" data-key="${esc(g.key)}">
          <td><i class="dot" style="background:${g.color};margin-right:.4rem"></i>${esc(g.label)}</td>
          <td class="r">${fmtMoney(g.booked)}</td><td class="r">${fmtMoney(g.planned)}</td><td class="r"><b>${fmtMoney(g.sum)}</b></td></tr>`).join('')}</tbody>
      </table></div>` : '<p class="muted">Keine Ausgaben in diesem Gehaltsmonat.</p>'}
    </section>

    <section class="card">
      <div class="card-head"><h3>Budgets</h3><span class="muted small">${budgets.length ? `ausgegeben ${fmtMoney(budgetTotal)} von ${fmtMoney(budgetLimit)}` : ''}</span></div>
      ${budgets.length ? `<ul class="list">${budgets.map(({ b, booked, planned: plannedAmt, total, ratio }) => {
        const cls = b.amount && total > b.amount ? 'bad' : ratio > 0.85 ? 'warn' : 'ok';
        const left = (b.amount || 0) - total;
        return `<li class="item col">
          <div class="row"><b>${esc(b.name)}</b><span class="spacer"></span>
            <span>${money(total)} <span class="muted small">/ ${fmtMoney(b.amount)}</span></span></div>
          <div class="bar ${cls}"><i style="width:${Math.min(100, Math.round(ratio * 100))}%"></i></div>
          <div class="sub">${b.tags?.length ? b.tags.map((x) => `<span class="tag">#${esc(x)}</span>`).join('') : 'alle Ausgaben'} · ${PERIODS[b.period] || PERIODS.month} · gebucht ${fmtMoney(booked)}${plannedAmt ? ` · offen ${fmtMoney(plannedAmt)}` : ''} · ${left >= 0 ? `noch ${fmtMoney(left)}` : `<b class="bad">${fmtMoney(-left)} über</b>`}</div>
        </li>`;
      }).join('')}</ul>` : '<p class="muted">Keine Budgets angelegt.</p>'}
      <p class="muted small">Ein Budget gilt für seinen eigenen Zeitraum. Hier steht, wie viel davon in diesem Gehaltsmonat ausgegeben ist – die Option „Budgets einrechnen“ zieht offene Reserven stattdessen im Geldfluss von „unverplant“ ab.</p>
    </section>

    <section class="card" id="sal-list">
      <div class="card-head"><h3>${c.focus ? `Buchungen: ${esc(focusName)}` : 'Buchungen'}</h3>
        <span class="muted small">${focusList.length}</span><span class="spacer"></span>
        ${c.focus ? '<button class="btn small" data-act="salFocus" data-key="">Filter aufheben</button>' : ''}</div>
      <div class="seg small" aria-label="Buchungsstatus">${Object.entries(LIST_FLOWS).map(([k, l]) => `<button class="${listFlow === k ? 'on' : ''}" data-act="salListFlow" data-k="${k}">${l}</button>`).join('')}</div>
      <ul class="list">${list.map((i) => (i.planned ? planItem(i) : txItem(i))).join('') || '<li class="muted">Keine Buchungen für diesen Filter.</li>'}</ul>
      ${focusList.length > list.length ? `<button class="btn" data-act="salAll">Alle ${focusList.length} anzeigen</button>` : ''}
    </section>`;
  },
};

// ---------- actions ----------

const rerender = () => { persist(); render(); };

acts.salMove = (d) => {
  const t = today();
  const c = cfg();
  const { periods } = periodsFor(t);
  if (!periods.length) return;
  const idx = pickIndex(periods, t, c.period);
  const next = Math.max(0, Math.min(periods.length - 1, idx + Number(d.d)));
  c.period = periods[next].key;
  c.focus = null;
  app.ui.salAll = false;
  rerender();
};
acts.salToday = () => {
  const c = cfg();
  c.period = null;
  c.focus = null;
  app.ui.salAll = false;
  rerender();
};
acts.salPick = (d, el) => {
  const c = cfg();
  c.period = el.value || null;
  c.focus = null;
  app.ui.salAll = false;
  rerender();
};
acts.salTag = (d) => {
  const c = cfg();
  c.tags = c.tags.includes(d.tag) ? c.tags.filter((x) => x !== d.tag) : [...c.tags, d.tag];
  c.period = null;
  c.focus = null;
  app.ui.salAll = false;
  rerender();
};
acts.salAcc = (d) => {
  const c = cfg();
  c.accounts = c.accounts.includes(d.id) ? c.accounts.filter((x) => x !== d.id) : [...c.accounts, d.id];
  c.focus = null;
  app.ui.salAll = false;
  rerender();
};
acts.salAccAll = () => {
  const c = cfg();
  c.accounts = [];
  c.focus = null;
  rerender();
};
acts.salPayees = (d, el) => { cfg().payees = el.checked; rerender(); };
acts.salBudgets = (d, el) => { cfg().budgets = el.checked; rerender(); };
acts.salTransfers = (d, el) => { cfg().transfers = el.checked; rerender(); };
acts.salFlow = (d) => {
  const c = cfg();
  c.flow = d.k;
  c.focus = null;
  app.ui.salAll = false;
  rerender();
};
acts.salFocus = (d) => {
  const c = cfg();
  c.focus = d.key && c.focus !== d.key ? d.key : null;
  app.ui.salAll = false;
  render();
  if (c.focus) document.getElementById('sal-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};
acts.salAll = () => { app.ui.salAll = true; render(); };
acts.salListFlow = (d) => {
  app.ui.salListFlow = d.k;
  app.ui.salAll = false;
  render();
};

acts.salCsv = () => {
  const t = today();
  const c = cfg();
  const { periods } = periodsFor(t);
  if (!periods.length) return;
  const p = periods[pickIndex(periods, t, c.period)];
  const items = collect(app.state, { from: p.start, to: p.end, accountIds: c.accounts, includePlanned: true, includeOverdue: p.end >= t, today: t });
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = [['Datum', 'Betrag', 'Konto', 'Empfänger', 'Tags', 'Notiz', 'Status'].join(';')];
  for (const i of [...items].reverse()) {
    rows.push([fmtDate(i.date), (i.amount / 100).toFixed(2).replace('.', ','), q(plainAcc(i.accountId)), q(i.payee), q((i.tags || []).join(', ')), q(i.note), i.planned ? 'geplant' : 'gebucht'].join(';'));
  }
  downloadBlob(new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv' }), `gehaltsmonat-${p.month}.csv`);
};

let resizeTimer = null;
window.addEventListener('resize', () => {
  if (app.view !== 'salary') return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(render, 200);
});
