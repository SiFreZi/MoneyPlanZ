import {
  app, acts, forms, render, put, drop, money, accName, accColor, accounts, today, savePrefs, openModal, closeModal,
  toast, formData, downloadBlob, options,
} from './ctx.js';
import { live } from './model.js';
import { esc, fmtMoney, fmtDate, fmtDateShort, sum, addDays } from './util.js';
import { allTags } from './engine.js';
import { compileTagFilter, tagsOf } from './tagexpr.js';
import {
  PRESETS, DIMS, presetRange, previousRange, autoGranularity, buckets, collect, aggregate, topN, stackSeries,
  incomeExpense, dailyTotals, totals, sankeyModel, groupKeys,
} from './analysis.js';
import { COLORS, REST_COLOR, donut, legend, stackedBars, incomeExpenseBars, heatmap, hbars, sankey } from './viz.js';

const GRANS = { auto: 'automatisch', day: 'Tage', week: 'Wochen', month: 'Monate' };
const CONNECTORS = [['und', 'und'], ['oder', 'oder'], ['und nicht', 'und nicht']];

function cfg() {
  if (!app.ui.an) {
    app.ui.an = { preset: '6m', kind: 'out', accounts: [], expr: '', planned: false, dim: 'tag', gran: 'auto', payees: true, conn: 'und', ...(app.prefs.an || {}) };
    app.ui.an.focus = null;
  }
  return app.ui.an;
}
function persist() {
  const { focus, ...rest } = cfg();
  app.prefs.an = rest;
  savePrefs();
}

function innerWidth() {
  const v = document.getElementById('view');
  if (!v) return 800;
  const cs = getComputedStyle(v);
  return Math.max(280, v.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 34);
}

const pctText = (v, t) => (t ? (Math.round((v / t) * 1000) / 10).toLocaleString('de-DE') : '0') + ' %';
const plainAcc = (id) => app.state.accounts[id]?.name || '–';
const prefixed = (groups, dim) => groups.map((g) => ({ ...g, rawKey: g.key, key: `${dim}|${g.key}` }));

function colorize(groups, dim) {
  return groups.map((g, i) => ({
    ...g,
    color: g.rest ? REST_COLOR : dim === 'account' ? accColor(g.rawKey) : COLORS[i % COLORS.length],
  }));
}

function delta(cur, prev, invert) {
  if (!prev) return cur ? '<span class="muted small">neu</span>' : '';
  const d = (cur - prev) / prev;
  const up = d > 0;
  const bad = invert ? !up : up;
  return `<span class="delta ${Math.abs(d) < 0.005 ? '' : bad ? 'bad' : 'ok'}">${up ? '▲' : '▼'} ${Math.abs(Math.round(d * 100))} %</span>`;
}

// ---------- view ----------

app.views.analysis = {
  render() {
    const a = cfg();
    const t = today();
    const txs = live(app.state, 'transactions');
    if (!txs.length && !live(app.state, 'schedules').length) {
      return '<h2>Auswertung</h2><section class="card muted">Noch keine Buchungen. Erfasse Ausgaben oder importiere einen Kontoauszug.</section>';
    }
    const firstDate = txs.reduce((m, x) => (x.date < m ? x.date : m), t);
    const range = presetRange(a.preset, t, { from: a.from, to: a.to }, firstDate);
    const filt = compileTagFilter(a.expr);
    const usePlanned = a.planned || range.to > t;
    const base = { accountIds: a.accounts, includePlanned: usePlanned, today: t };
    const items = collect(app.state, { ...range, ...base, test: filt.test });
    const all = collect(app.state, { ...range, ...base });
    const prevR = previousRange(range);
    const prevItems = collect(app.state, { ...prevR, ...base, test: filt.test });
    const kindName = a.kind === 'in' ? 'Einnahmen' : 'Ausgaben';

    const tot = totals(items, a.kind, range);
    const ptot = totals(prevItems, a.kind, prevR);
    const allTot = totals(all, a.kind, range);
    const incAll = totals(all, 'in', range).total, outAll = totals(all, 'out', range).total;

    const groups = prefixed(aggregate(items, a.dim, a.kind, plainAcc), a.dim);
    const donutGroups = colorize(topN(groups, 9), a.dim);
    const colorByKey = new Map(donutGroups.map((g) => [g.key, g.color]));
    const W = innerWidth();
    const wide = window.matchMedia('(min-width: 900px)').matches;

    const gran = a.gran === 'auto' ? autoGranularity(range) : a.gran;
    const bks = buckets(range, gran);
    const stackGroups = colorize(topN(groups, 7), a.dim);
    const matrix = stackSeries(items, bks, a.dim, a.kind, stackGroups.map((g) => (g.rest ? '__rest' : g.rawKey)));
    const stacks = stackGroups.map((g, i) => ({ key: g.key, label: g.label, color: g.color, values: matrix[i] }));

    // money flow: income -> total -> categories (-> payees)
    const catGroups = colorize(topN(prefixed(aggregate(items, 'tag', 'out', plainAcc), 'tag'), 10), 'tag');
    const catColor = new Map(catGroups.map((g) => [g.key, g.color]));
    const incGroups = filt.ast ? [] : prefixed(topN(aggregate(all, 'tag', 'in', plainAcc), 6), 'tagin');
    const model = sankeyModel({ incomeGroups: incGroups, expenseGroups: catGroups, hubLabel: filt.ast ? 'Auswahl' : 'Einnahmen', withPayees: a.payees, accName: plainAcc });

    const hmFrom = addDays(range.to, -364);
    const hmRange = { from: range.from < hmFrom ? hmFrom : range.from, to: range.to };
    const daily = dailyTotals(items.filter((i) => i.date >= hmRange.from), a.kind);
    const payees = colorize(prefixed(aggregate(items, 'payee', a.kind, plainAcc), 'payee').slice(0, 10), 'payee').map((g) => ({ ...g, color: 'var(--accent)' }));
    const wd = prefixed(aggregate(items, 'weekday', a.kind, plainAcc), 'weekday');

    const prevGroups = new Map(prefixed(aggregate(prevItems, a.dim, a.kind, plainAcc), a.dim).map((g) => [g.key, g]));
    const movers = [...new Set([...groups.map((g) => g.key), ...prevGroups.keys()])].map((k) => {
      const c = groups.find((g) => g.key === k), p = prevGroups.get(k);
      return { key: k, label: (c || p).label, cur: c?.sum || 0, prev: p?.sum || 0, d: (c?.sum || 0) - (p?.sum || 0) };
    }).filter((m) => m.d).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 6);

    const restSets = { [a.dim]: donutGroups.find((g) => g.rest)?.items || [], tag: catGroups.find((g) => g.rest)?.items || [] };
    const focusList = a.focus ? focusItems(items, a.focus, restSets) : null;
    const focusLabel = a.focus ? labelOfFocus(a.focus, [...donutGroups, ...catGroups, ...payees, ...wd]) : '';
    const list = (focusList || items).slice(0, app.ui.anAll ? 2000 : 60);
    const tags = allTags(app.state);
    const inExpr = tagsOf(filt.ast);

    return `
    <div class="toolbar"><h2 class="grow">Auswertung</h2>
      <button class="btn small" data-act="anSave">☆ Speichern</button><button class="btn small" data-act="anCsv">CSV</button></div>
    ${savedChips()}
    <section class="card an-filter">
      <div class="an-row">
        <div class="seg small">${[['out', 'Ausgaben'], ['in', 'Einnahmen']].map(([k, l]) => `<button class="${a.kind === k ? 'on' : ''}" data-act="anKind" data-k="${k}">${l}</button>`).join('')}</div>
        <select data-change="anSet" data-field="preset">${options(PRESETS, a.preset)}</select>
        ${a.preset === 'custom' ? `<input type="date" value="${a.from || range.from}" data-change="anSet" data-field="from"><span>–</span><input type="date" value="${a.to || range.to}" data-change="anSet" data-field="to">` : `<span class="muted small">${fmtDate(range.from)} – ${fmtDate(range.to)}</span>`}
        <label class="check small"><input type="checkbox" data-change="anSet" data-field="planned"${usePlanned ? ' checked' : ''}${range.to > t ? ' disabled' : ''}> geplante einbeziehen</label>
      </div>
      <div class="chips">${accounts(true).map((x) => `<button class="chip${a.accounts.includes(x.id) ? ' on' : ''}" data-act="anAcc" data-id="${x.id}"><i class="dot" style="background:${accColor(x.id)}"></i>${esc(x.name)}</button>`).join('')}
        ${a.accounts.length ? '<button class="chip" data-act="anAccAll">alle Konten</button>' : '<span class="muted small">alle Konten</span>'}</div>
      <label class="field"><span>Tags kombinieren</span>
        <div class="expr-in"><input class="mono" data-an-expr value="${esc(a.expr)}" placeholder="z. B. (lebensmittel oder restaurant) und nicht urlaub" autocomplete="off" spellcheck="false">
        ${a.expr ? '<button class="btn small ghost" data-act="anClear" title="Leeren">✕</button>' : ''}</div></label>
      <div class="expr-status ${filt.ok ? 'ok' : 'bad'}">${!a.expr ? '<span class="muted">Kein Tag-Filter – alle Buchungen</span>'
        : filt.ok ? `✓ <span class="muted">gelesen als</span> <b>${esc(filt.text)}</b> · ${tot.count} Buchungen` : `✗ ${esc(filt.error)}`}</div>
      <div class="an-row"><span class="muted small">Tag anhängen mit</span>
        <div class="seg small">${CONNECTORS.map(([k, l]) => `<button class="${a.conn === k ? 'on' : ''}" data-act="anConn" data-k="${k}">${l}</button>`).join('')}</div></div>
      <div class="chips">${tags.map((x) => `<button class="chip${inExpr.has(x) ? ' on' : ''}" data-act="anAddTag" data-tag="${esc(x)}">#${esc(x)}</button>`).join('')}
        <button class="chip" data-act="anAddTag" data-tag="*" title="Buchungen mit irgendeinem Tag">* (beliebig)</button></div>
      <details class="muted small"><summary>Syntax</summary>
        <code>und</code> / <code>&amp;</code>, <code>oder</code> / <code>|</code> / <code>,</code>, <code>nicht</code> / <code>ohne</code> / <code>!</code>, Klammern <code>( )</code>.
        „nicht“ bindet stärker als „und“, „und“ stärker als „oder“. Zwei Tags nebeneinander bedeuten „und“.
        <code>urlaub*</code> passt auf alle Tags, die mit „urlaub“ beginnen; <code>nicht *</code> findet Buchungen ohne Tag.
        Beispiele: <code>taschengeld und kino</code> · <code>lebensmittel, drogerie</code> · <code>(auto oder kredit) ohne versicherung</code></details>
    </section>

    <section class="kpis">
      <div class="kpi"><span>${kindName}</span>${money(a.kind === 'in' ? tot.total : -tot.total, 'xl')}<small>${delta(tot.total, ptot.total, a.kind === 'in')} vs. ${fmtDate(prevR.from)} – ${fmtDate(prevR.to)} (${fmtMoney(ptot.total, true)})</small></div>
      <div class="kpi"><span>Ø pro Monat</span>${money(a.kind === 'in' ? tot.perMonth : -tot.perMonth, 'xl')}<small>${tot.count} Buchungen · Ø ${fmtMoney(tot.avg)}</small></div>
      ${filt.ast ? `<div class="kpi"><span>Anteil an allen ${kindName}</span><b class="xl">${pctText(tot.total, allTot.total)}</b><small>von ${fmtMoney(allTot.total, true)}</small></div>`
        : `<div class="kpi"><span>Sparquote</span><b class="xl ${incAll - outAll >= 0 ? 'ok' : 'bad'}">${pctText(incAll - outAll, incAll)}</b><small>${fmtMoney(incAll - outAll, true)} übrig</small></div>`}
      <div class="kpi"><span>Größte Buchung</span>${tot.max ? `${money(tot.max.amount, 'xl')}<small>${esc(tot.max.payee || '–')} · ${fmtDateShort(tot.max.date)}</small>` : '–'}</div>
    </section>

    <div class="cols">
      <section class="card"><div class="card-head"><h3>${kindName} nach</h3>
        <select class="inline-select" data-change="anSet" data-field="dim">${options(DIMS, a.dim)}</select></div>
        <div class="donut-row">${donut(donutGroups, { total: tot.total, center: kindName, size: Math.min(240, W - 20), focus: a.focus })}
        ${legend(donutGroups, tot.total, { focus: a.focus })}</div>
        ${a.dim === 'tagall' ? '<p class="muted small">Buchungen mit mehreren Tags zählen bei jedem Tag – die Summe der Anteile kann über 100 % liegen.</p>' : ''}
      </section>
      <section class="card"><div class="card-head"><h3>Verlauf</h3>
        <select class="inline-select" data-change="anSet" data-field="gran">${options(GRANS, a.gran)}</select></div>
        ${stackedBars(bks, stacks, { width: wide ? Math.floor(W / 2 - 24) : W, height: 260 })}
      </section>
    </div>

    <section class="card"><div class="card-head"><h3>💸 Geldfluss</h3>
      <label class="check small"><input type="checkbox" data-change="anSet" data-field="payees"${a.payees ? ' checked' : ''}> Empfänger zeigen</label></div>
      <p class="muted small">${filt.ast ? 'Ausgewählte Ausgaben nach Kategorie (erster Tag)' + (a.payees ? ' und Empfänger' : '') : 'Einnahmen → Kategorien (erster Tag)' + (a.payees ? ' → Empfänger' : '') + ' · Rest = gespart'}. Breite = Betrag, antippen filtert die Liste unten.</p>
      ${sankey(model, { width: Math.max(W, a.payees ? 560 : 340), colorOf: (k) => catColor.get(k) || COLORS[0], focus: a.focus })}
    </section>

    <section class="card"><div class="card-head"><h3>Einnahmen & Ausgaben</h3><span class="muted small">ohne Tag-Filter · Punkt = Saldo</span></div>
      ${incomeExpenseBars(bks, incomeExpense(all, bks), { width: W, height: 220 })}
    </section>

    <div class="cols">
      <section class="card"><h3>Kalender</h3>${heatmap(daily, hmRange, { focus: a.focus })}</section>
      <section class="card"><h3>Wochentage</h3>${hbars(wd, { extra: (g) => `${g.count}×` })}</section>
    </div>
    <div class="cols">
      <section class="card"><h3>Top-Empfänger</h3>${payees.length ? hbars(payees, { extra: (g) => `${g.count}×` }) : '<p class="muted">–</p>'}</section>
      <section class="card"><h3>Veränderung zur Vorperiode</h3>${movers.length ? `<ul class="list">${movers.map((m) => `<li class="item" data-act="anFocus" data-key="${esc(m.key)}">
        <div class="main"><div class="title">${esc(m.label)}</div><div class="sub">${fmtMoney(m.prev)} → ${fmtMoney(m.cur)}</div></div>
        <div class="amt"><span class="delta ${(m.d > 0) !== (a.kind === 'in') ? 'bad' : 'ok'}">${m.d > 0 ? '▲' : '▼'} ${fmtMoney(Math.abs(m.d))}</span></div></li>`).join('')}</ul>` : '<p class="muted">Keine Veränderung.</p>'}</section>
    </div>

    <section class="card" id="an-list"><div class="card-head"><h3>${a.focus ? `Buchungen: ${esc(focusLabel)}` : 'Buchungen'}</h3>
      <span class="muted small">${(focusList || items).length} · ${fmtMoney(Math.abs(sum(focusList || items, (i) => i.amount)))}</span><span class="spacer"></span>
      ${a.focus ? '<button class="btn small" data-act="anFocus" data-key="">Filter aufheben</button>' : ''}</div>
      <ul class="list">${list.map((i) => `<li class="item${i.planned ? ' planned' : ''}" ${i.planned ? `data-act="occ" data-key="${esc(i.occKey)}"` : `data-act="editTx" data-id="${i.id}"`}>
        <div class="date">${fmtDateShort(i.date)}</div>
        <div class="main"><div class="title">${esc(i.payee || i.note || 'Buchung')}${i.planned ? ' <span class="badge">geplant</span>' : ''}</div>
        <div class="sub">${accName(i.accountId)} ${(i.tags || []).map((x) => `<span class="tag">#${esc(x)}</span>`).join('')}</div></div>
        <div class="amt">${money(i.amount)}</div></li>`).join('') || '<li class="muted">Keine Buchungen.</li>'}</ul>
      ${(focusList || items).length > list.length ? `<button class="btn" data-act="anAll">Alle ${(focusList || items).length} anzeigen</button>` : ''}
    </section>`;
  },
};

function focusItems(items, focus, restSets) {
  const i = focus.indexOf('|');
  const dim = focus.slice(0, i), key = focus.slice(i + 1);
  if (dim === 'day') return items.filter((x) => x.date === key);
  if (key === '__rest') return restSets[dim] || [];
  if (dim === 'tagin') return items.filter((x) => (x.tags[0] || '') === key && x.amount > 0);
  return items.filter((x) => groupKeys(x, dim).includes(key));
}

function labelOfFocus(focus, groups) {
  if (focus.startsWith('day|')) return fmtDate(focus.slice(4));
  return groups.find((g) => g.key === focus)?.label || focus.split('|')[1] || '';
}

function savedChips() {
  const list = live(app.state, 'reports').sort((x, y) => x.name.localeCompare(y.name));
  if (!list.length) return '';
  return `<div class="chips saved">${list.map((r) => `<span class="chip saved-chip"><button data-act="anLoad" data-id="${r.id}">★ ${esc(r.name)}</button><button class="x" data-act="anDelReport" data-id="${r.id}" title="Löschen">✕</button></span>`).join('')}</div>`;
}

// ---------- actions ----------

const rerender = () => { persist(); render(); };

acts.anSet = (d, el) => {
  const a = cfg();
  a[d.field] = el.type === 'checkbox' ? el.checked : el.value;
  if (d.field === 'preset' && el.value === 'custom' && !a.from) {
    const r = presetRange('6m', today());
    a.from = r.from; a.to = r.to;
  }
  a.focus = null;
  rerender();
};
acts.anKind = (d) => { cfg().kind = d.k; cfg().focus = null; rerender(); };
acts.anConn = (d) => { cfg().conn = d.k; rerender(); };
acts.anAcc = (d) => {
  const a = cfg();
  a.accounts = a.accounts.includes(d.id) ? a.accounts.filter((x) => x !== d.id) : [...a.accounts, d.id];
  rerender();
};
acts.anAccAll = () => { cfg().accounts = []; rerender(); };
acts.anClear = () => { cfg().expr = ''; cfg().focus = null; rerender(); };
acts.anAll = () => { app.ui.anAll = true; render(); };

acts.anAddTag = (d) => {
  const a = cfg();
  const cur = a.expr.trim();
  const f = compileTagFilter(cur);
  if (!cur) a.expr = d.tag;
  else if (!f.ok) a.expr = `${cur} ${d.tag}`;
  else if (f.ast.op === 'or' && a.conn !== 'oder') a.expr = `(${cur}) ${a.conn} ${d.tag}`;
  else a.expr = `${cur} ${a.conn} ${d.tag}`;
  a.focus = null;
  rerender();
};

acts.anFocus = (d) => {
  const a = cfg();
  a.focus = d.key && a.focus !== d.key ? d.key : null;
  app.ui.anAll = false;
  render();
  if (a.focus) document.getElementById('an-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

acts.anSave = () => {
  openModal(`<form data-form="anSave" autocomplete="off"><h2>Auswertung speichern</h2>
    <label class="field"><span>Name</span><input name="name" required autofocus placeholder="z. B. Essen gehen 2026" value="${esc(cfg().expr.slice(0, 40))}"></label>
    <p class="muted small">Gespeichert werden Zeitraum, Konten, Tag-Ausdruck und Gruppierung. Wird mit dem Tresor synchronisiert.</p>
    <div class="actions"><span class="spacer"></span><button type="button" class="btn" data-act="closeModal">Abbrechen</button>
    <button type="submit" class="btn primary">Speichern</button></div></form>`);
};
forms.anSave = (f) => {
  const { name } = formData(f);
  const { focus, ...c } = cfg();
  put('reports', { name: name.trim(), cfg: c });
  closeModal();
  toast('Auswertung gespeichert');
};
acts.anLoad = (d) => {
  const r = app.state.reports[d.id];
  if (!r) return;
  app.ui.an = { ...cfg(), ...r.cfg, focus: null };
  rerender();
};
acts.anDelReport = (d) => { drop('reports', d.id); };

acts.anCsv = () => {
  const a = cfg();
  const t = today();
  const txs = live(app.state, 'transactions');
  const firstDate = txs.reduce((m, x) => (x.date < m ? x.date : m), t);
  const range = presetRange(a.preset, t, { from: a.from, to: a.to }, firstDate);
  const filt = compileTagFilter(a.expr);
  const items = collect(app.state, { ...range, accountIds: a.accounts, includePlanned: a.planned || range.to > t, today: t, test: filt.test });
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = [['Datum', 'Betrag', 'Konto', 'Empfänger', 'Tags', 'Notiz', 'Status'].join(';')];
  for (const i of [...items].reverse()) {
    rows.push([fmtDate(i.date), (i.amount / 100).toFixed(2).replace('.', ','), q(plainAcc(i.accountId)), q(i.payee), q(i.tags.join(', ')), q(i.note), i.planned ? 'geplant' : 'gebucht'].join(';'));
  }
  downloadBlob(new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv' }), `auswertung-${range.from}-${range.to}.csv`);
};

// Typing in the expression field re-renders after a short pause and keeps the caret.
let typingTimer = null;
document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (!el.matches?.('[data-an-expr]')) return;
  cfg().expr = el.value;
  cfg().focus = null;
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    const pos = el.selectionStart;
    persist();
    render();
    const n = document.querySelector('[data-an-expr]');
    if (n) { n.focus(); n.setSelectionRange(pos, pos); }
  }, 350);
});

let resizeTimer = null;
window.addEventListener('resize', () => {
  if (app.view !== 'analysis') return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(render, 200);
});
