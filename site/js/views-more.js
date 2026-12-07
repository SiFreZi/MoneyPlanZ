import { app, acts, chart, money, tagChips, accName, accColor, accounts, today, typeName, render, APP_VERSION } from './ctx.js';
import { live } from './model.js';
import { esc, fmtDate, fmtDateShort, fmtMoney, addDays, addMonths, sum } from './util.js';
import {
  budgetStatus, budgetPeriod, matchesBudget, forecast, goalStatus, amortize, loanRemainingAt, balancesAt,
} from './engine.js';
import { budgetBar, txItem } from './views-main.js';
import { openTx } from './forms.js';

const PERIOD_NAME = { week: 'Woche', month: 'Monat', quarter: 'Quartal', year: 'Jahr' };

// ---------- budgets ----------

app.views.budgets = {
  render() {
    const t = today();
    const list = live(app.state, 'budgets').sort((a, b) => a.name.localeCompare(b.name));
    const head = `<div class="toolbar"><h2 class="grow">Budgets</h2><button class="btn primary" data-act="newBudget">+ Budget</button></div>`;
    if (!list.length) {
      return head + `<section class="card"><p>Ein Budget ist ein Betrag pro Zeitraum für bestimmte Tags – z. B. <b>Taschengeld 200 € pro Monat</b> für alles mit <span class="tag">#taschengeld</span>.
        Jede Ausgabe mit dem Tag verringert das Restbudget des laufenden Zeitraums.</p></section>`;
    }
    return head + list.map((b) => {
      const st = budgetStatus(app.state, b, t);
      const txs = live(app.state, 'transactions').filter((x) => matchesBudget(b, x) && x.date >= st.period.start && x.date <= st.period.end)
        .sort((a, c) => (a.date < c.date ? 1 : -1));
      const open = app.ui.budgetOpen === b.id;
      const prev = [];
      let p = budgetPeriod(addDays(st.period.start, -1), b);
      for (let i = 0; i < 6 && (!b.start || p.end >= b.start); i++) {
        const s = budgetStatus(app.state, { ...b, rollover: false }, p.start);
        prev.push({ p, spent: s.spent });
        p = budgetPeriod(addDays(p.start, -1), b);
      }
      return `<section class="card budget">
        <div class="card-head"><h3>${esc(b.name)}</h3><span class="muted">${fmtMoney(b.amount)} pro ${PERIOD_NAME[b.period] || 'Monat'}</span>
          <span class="spacer"></span><button class="btn small ghost" data-act="editBudget" data-id="${b.id}">Bearbeiten</button></div>
        <div class="sub">${fmtDate(st.period.start)} – ${fmtDate(st.period.end)} · ${tagChips(b.tags) || 'alle Ausgaben'}${b.forecast && b.accountId ? ` · eingeplant auf ${accName(b.accountId)}` : ''}</div>
        <div class="budget-big">${money(st.remaining, 'xl')}<span class="muted"> übrig von ${fmtMoney(st.available)}</span></div>
        ${budgetBar(st)}
        <div class="stats">
          <div><span>ausgegeben</span>${fmtMoney(st.spent)}</div>
          ${st.planned ? `<div><span>noch geplant</span>${fmtMoney(st.planned)}</div><div><span>frei</span>${money(st.free)}</div>` : ''}
          ${b.rollover ? `<div><span>Übertrag</span>${money(st.rollover)}</div>` : ''}
          <div><span>${st.daysLeft} Tage übrig</span>${fmtMoney(st.perDay)} / Tag</div>
        </div>
        <button class="btn small ghost" data-act="budgetOpen" data-id="${b.id}">${open ? '▾' : '▸'} ${txs.length} Buchungen im Zeitraum</button>
        ${open ? `<ul class="list">${txs.map((x) => txItem(x)).join('') || '<li class="muted">Keine</li>'}</ul>
          ${prev.length ? `<h4>Frühere Zeiträume</h4><div class="hist">${prev.map((h) => {
            const r = b.amount ? Math.min(1.5, h.spent / b.amount) : 0;
            return `<div class="hist-row"><span>${fmtDateShort(h.p.start)}–${fmtDateShort(h.p.end)}</span><div class="bar ${h.spent > b.amount ? 'bad' : 'ok'}"><i style="width:${Math.min(100, r * 100)}%"></i></div><span class="r">${fmtMoney(h.spent)}</span></div>`;
          }).join('')}</div>` : ''}` : ''}
        <div class="actions"><button class="btn small primary" data-act="budgetSpend" data-id="${b.id}">+ Ausgabe für ${esc(b.name)}</button></div>
      </section>`;
    }).join('');
  },
};
acts.budgetOpen = (d) => { app.ui.budgetOpen = app.ui.budgetOpen === d.id ? null : d.id; render(); };
acts.budgetSpend = (d) => {
  const b = app.state.budgets[d.id];
  openTx({ accountId: b.accountId });
  const f = document.querySelector('#modal form');
  if (f && b.tags?.length) {
    f.elements.tags.value = b.tags.join(', ');
    f.elements.tags.dispatchEvent(new Event('input', { bubbles: true }));
  }
};

// ---------- goals & loans ----------

app.views.goals = {
  render() {
    const t = today();
    const goals = live(app.state, 'goals');
    const loans = live(app.state, 'loans');
    const far = goals.reduce((m, g) => (g.targetDate && g.targetDate > m ? g.targetDate : m), addMonths(t, 60));
    const to = far > addMonths(t, 240) ? addMonths(t, 240) : addDays(far, 31);
    const fc = goals.length ? forecast(app.state, { today: t, to, includeOverdue: app.prefs.fcOverdue, includeBudgets: app.prefs.fcBudgets }) : null;
    const goalCards = goals.map((g) => {
      const st = goalStatus(app.state, g, fc, t);
      const pts = fc.series[g.accountId] || [];
      const end = g.targetDate && g.targetDate > t ? g.targetDate : addMonths(t, 24);
      const shown = pts.filter((p) => p.d <= end);
      return `<section class="card goal">
        <div class="card-head"><h3>🎯 ${esc(g.name)}</h3><span class="spacer"></span><button class="btn small ghost" data-act="editGoal" data-id="${g.id}">Bearbeiten</button></div>
        <div class="budget-big">${money(st.current, 'xl')}<span class="muted"> von ${fmtMoney(st.target)} · ${Math.round(st.ratio * 100)} %</span></div>
        <div class="bar ok"><i style="width:${Math.round(st.ratio * 100)}%"></i></div>
        <div class="stats">
          <div><span>Konto</span>${accName(g.accountId)}</div>
          <div><span>erreicht laut Prognose</span>${st.reachDate ? fmtDate(st.reachDate) : `<b class="warn">nicht bis ${fmtDate(to)}</b>`}</div>
          ${g.targetDate ? `<div><span>Ziel bis</span>${fmtDate(g.targetDate)} ${st.onTrack ? '<b class="ok">✓ im Plan</b>' : '<b class="warn">⚠ zu langsam</b>'}</div>
          <div><span>nötig pro Monat</span>${fmtMoney(st.monthlyNeeded || 0)}</div>
          <div><span>Stand am Zieldatum</span>${money(st.projectedAtTarget ?? 0)}</div>` : ''}
        </div>
        ${chart({ today: t, to: end, height: 170, series: [
          { name: g.name, color: accColor(g.accountId), points: [{ d: t, v: st.current }, ...shown] },
          { name: 'Ziel', color: 'var(--muted)', width: 1, points: [{ d: t, v: st.target }, { d: end, v: st.target }] },
        ] })}
      </section>`;
    }).join('');

    const loanCards = loans.map((l) => {
      const am = amortize(l);
      const rem = loanRemainingAt(l, t, am);
      const paidInterest = sum(am.rows.filter((r) => r.date <= t), (r) => r.interest);
      const leftInterest = am.totalInterest - paidInterest;
      const next = am.rows.find((r) => r.date >= t);
      const open = app.ui.loanOpen === l.id;
      const years = new Map();
      for (const r of am.rows) {
        const y = r.date.slice(0, 4);
        const e = years.get(y) || { interest: 0, principal: 0, remaining: 0 };
        e.interest += r.interest; e.principal += r.principal; e.remaining = r.remaining;
        years.set(y, e);
      }
      const pts = [{ d: addDays(l.start, -1), v: l.principal }, ...am.rows.map((r) => ({ d: r.date, v: r.remaining }))];
      const progress = l.principal ? 1 - rem / l.principal : 0;
      return `<section class="card loan">
        <div class="card-head"><h3>🏦 ${esc(l.name)}</h3><span class="muted">${String(l.rate).replace('.', ',')} % · ${fmtMoney(l.payment)}/Monat</span>
          <span class="spacer"></span><button class="btn small ghost" data-act="editLoan" data-id="${l.id}">Bearbeiten</button></div>
        ${am.error ? `<div class="alert bad">${esc(am.error)}</div>` : ''}
        <div class="budget-big">${money(-rem, 'xl')}<span class="muted"> Restschuld heute</span></div>
        <div class="bar ok"><i style="width:${Math.round(progress * 100)}%"></i></div>
        <div class="stats">
          <div><span>abbezahlt am</span>${am.endDate ? `<b>${fmtDate(am.endDate)}</b>` : '–'}</div>
          <div><span>noch</span>${am.endDate && am.endDate >= t ? Math.max(0, am.rows.filter((r) => r.date >= t && !r.extra).length) + ' Raten' : '–'}</div>
          <div><span>nächste Rate</span>${next ? `${fmtDate(next.date)} (${fmtMoney(next.payment)})` : '–'}</div>
          <div><span>Zinsen gesamt</span>${fmtMoney(am.totalInterest)}</div>
          <div><span>Zinsen noch offen</span>${fmtMoney(leftInterest)}</div>
          <div><span>Abbuchung</span>${l.fromAccountId ? accName(l.fromAccountId) : '<span class="muted">nicht in Prognose</span>'}</div>
        </div>
        ${chart({ today: t, height: 170, zero: true, series: [{ name: 'Restschuld', color: 'var(--bad)', points: pts }] })}
        <button class="btn small ghost" data-act="loanOpen" data-id="${l.id}">${open ? '▾' : '▸'} Tilgungsplan</button>
        ${open ? `<div class="table-wrap"><table class="table"><thead><tr><th>Jahr</th><th class="r">Zinsen</th><th class="r">Tilgung</th><th class="r">Restschuld</th></tr></thead>
          <tbody>${[...years].map(([y, e]) => `<tr><td>${y}</td><td class="r">${fmtMoney(e.interest)}</td><td class="r">${fmtMoney(e.principal)}</td><td class="r">${fmtMoney(e.remaining)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      </section>`;
    }).join('');

    return `<div class="toolbar"><h2 class="grow">Sparziele</h2><button class="btn primary" data-act="newGoal">+ Sparziel</button></div>
      ${goalCards || '<section class="card muted">Noch keine Sparziele. Ein Sparziel hängt an einem Konto (z. B. Tagesgeld) – die Prognose zeigt, wann es erreicht ist.</section>'}
      <div class="toolbar"><h2 class="grow">Kredite</h2><button class="btn primary" data-act="newLoan">+ Kredit</button></div>
      ${loanCards || '<section class="card muted">Noch keine Kredite. Restschuld, Zins und Rate genügen – Laufzeit, Enddatum und Zinskosten werden berechnet.</section>'}`;
  },
};
acts.loanOpen = (d) => { app.ui.loanOpen = app.ui.loanOpen === d.id ? null : d.id; render(); };

// ---------- accounts ----------

app.views.accounts = {
  render() {
    const t = today();
    const bal = balancesAt(app.state, t);
    const all = accounts(true);
    const counts = new Map();
    for (const x of live(app.state, 'transactions')) {
      counts.set(x.accountId, (counts.get(x.accountId) || 0) + 1);
      if (x.toAccountId) counts.set(x.toAccountId, (counts.get(x.toAccountId) || 0) + 1);
    }
    return `<div class="toolbar"><h2 class="grow">Konten</h2><button class="btn" data-act="newTx" data-kind="transfer">⇄ Umbuchen</button><button class="btn primary" data-act="newAccount">+ Konto</button></div>
    <section class="card"><ul class="list">${all.map((a) => `<li class="item${a.archived ? ' paused' : ''}" data-act="editAccount" data-id="${a.id}">
      <div class="dot" style="background:${accColor(a.id)}"></div>
      <div class="main"><div class="title">${esc(a.name)}${a.archived ? ' <span class="badge">archiviert</span>' : ''}${a.excludeFromTotal ? ' <span class="badge">nicht in Summe</span>' : ''}</div>
      <div class="sub">${typeName(a.type)}${a.iban ? ' · ' + esc(a.iban) : ''} · ${counts.get(a.id) || 0} Buchungen</div></div>
      <div class="amt">${money(bal[a.id])}</div></li>`).join('') || '<li class="muted">Noch keine Konten.</li>'}</ul></section>`;
  },
};

// ---------- more (mobile) ----------

app.views.more = {
  render() {
    const items = [
      ['search', '🔍', 'Alles durchsuchen'], ['plan', '📅', 'Planung & Kalender'], ['analysis', '📊', 'Auswertung & Geldfluss'], ['salary', '🗓️', 'Gehaltsmonat'], ['budgets', '💶', 'Budgets'], ['goals', '🎯', 'Sparziele & Kredite'],
      ['accounts', '🏦', 'Konten'], ['import', '📥', 'Kontoauszug importieren'], ['settings', '⚙️', 'Sync & Einstellungen'],
    ];
    return `<section class="card"><ul class="list menu">${items.map(([v, i, l]) => `<li class="item" data-act="go" data-view="${v}"><div class="ico">${i}</div><div class="main"><div class="title">${l}</div></div><div class="amt">›</div></li>`).join('')}</ul></section>
      <p class="muted small">MoneyPlanZ · Version ${APP_VERSION}</p>`;
  },
};
