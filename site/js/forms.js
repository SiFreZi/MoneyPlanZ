import {
  app, acts, forms, lives, put, drop, commit, openModal, closeModal, toast, confirmBox, formData, accountOptions,
  options, tagPicker, syncChips, today, acc, accName, money, accounts,
} from './ctx.js';
import { upsert, live, FREQ, PERIODS, ACCOUNT_TYPES } from './model.js';
import { esc, parseMoney, centsToInput, parseTags, fmtMoney, fmtDate, isValidISO, addDays, addMonths, uid } from './util.js';
import {
  budgetStatus, matchesBudget, scheduleDates, amortize, annuityPayment, balancesAt, planned, realizedKeys,
} from './engine.js';
import { parseDate } from './importers.js';
import { COLORS } from './viz.js';

const PRESET_COLORS = COLORS;
const row = (label, field, cls = '') => `<label class="field ${cls}"><span>${label}</span>${field}</label>`;
const colorField = (value) => `<div class="field"><span>Farbe</span>
  <div class="color-row">
    <input type="color" name="color" value="${value}" aria-label="Eigene Farbe">
    <div class="color-presets">
      ${PRESET_COLORS.map((c) => `<button type="button" class="color-swatch${c === value.toLowerCase() ? ' on' : ''}" data-act="pickColor" data-color="${c}" style="--c:${c}" title="${c}" aria-label="Farbe ${c}"></button>`).join('')}
    </div>
  </div>
</div>`;
const amountInput = (name, cents, attrs = '') =>
  `<input name="${name}" inputmode="decimal" autocomplete="off" value="${cents ? centsToInput(Math.abs(cents)) : ''}" placeholder="0,00" ${attrs}>`;
const del = (act, id) => (id ? `<button type="button" class="btn danger ghost" data-act="${act}" data-id="${id}">Löschen</button>` : '');
const REPEAT_FREQ = { day: FREQ.day, week: FREQ.week, month: FREQ.month, year: FREQ.year };

function needAccounts() {
  if (accounts().length) return false;
  toast('Bitte zuerst ein Konto anlegen', 'warn');
  openAccount();
  return true;
}

// ---------- transaction ----------

export function openTx({ id, occ, kind, accountId, date, duplicateOf } = {}) {
  if (needAccounts()) return;
  const t = id ? app.state.transactions[id] : null;
  const copy = !t && duplicateOf ? app.state.transactions[duplicateOf] : null;
  const src = t || (copy ? { ...copy, planKey: undefined } : occ ? { ...occ, date: occ.origDate || occ.date, planKey: occ.key } : {});
  const type = src.kind === 'transfer' || kind === 'transfer' ? 'transfer' : (src.amount > 0 || kind === 'income' ? 'income' : 'expense');
  const accId = src.accountId || accountId || app.prefs.lastAccountId || accounts()[0].id;
  const title = t ? 'Buchung bearbeiten' : copy ? 'Buchung duplizieren' : occ ? 'Geplante Buchung buchen' : 'Neue Buchung';
  const seriesId = t?.planKey?.startsWith('s:') ? t.planKey.slice(2).split('@')[0] : '';
  const series = seriesId && !app.state.schedules[seriesId]?.deleted ? app.state.schedules[seriesId] : null;
  const canRepeat = !src.planKey || (!!seriesId && !series);
  openModal(`<form data-form="tx" data-live="tx" autocomplete="off">
    <h2>${title}</h2>
    <input type="hidden" name="id" value="${t?.id || ''}"><input type="hidden" name="planKey" value="${esc(src.planKey || '')}">
    <div class="seg">
      ${[['expense', 'Ausgabe'], ['income', 'Einnahme'], ['transfer', 'Umbuchung']].map(([v, l]) =>
        `<label><input type="radio" name="type" value="${v}"${type === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}
    </div>
    <div class="amount-row">${amountInput('amount', src.amount, 'class="big" autofocus required')}<span class="cur">€</span></div>
    <div class="grid2">
      ${row('<span data-show="!transfer">Konto</span><span data-show="transfer">Von Konto</span>', `<select name="accountId">${accountOptions(accId)}</select>`)}
      ${row('Auf Konto', `<select name="toAccountId">${accountOptions(src.toAccountId || accounts().find((a) => a.id !== accId)?.id)}</select>`, 'show-transfer')}
      ${row('Datum', `<input type="date" name="date" value="${src.date || date || today()}" required>`)}
    </div>
    ${canRepeat ? `<label class="check"><input type="checkbox" name="repeat"> wiederholen (Serie anlegen)</label>
    <div class="show-repeat repeat-opts">
      <div class="grid2">
        ${row('Wiederholung', `<div class="inline"><span class="muted">alle</span><input name="interval" type="number" min="1" max="99" value="1" class="narrow"><select name="freq">${options(REPEAT_FREQ, 'month')}</select></div>`)}
        ${row('Endet am (optional)', `<input type="date" name="end" value="">`)}
      </div>
      <div class="muted small" data-next></div>
    </div>` : ''}
    ${row('Empfänger / Beschreibung', `<input name="payee" value="${esc(src.payee || '')}" placeholder="z. B. Bäcker" list="payees">`)}
    <datalist id="payees">${[...new Set(live(app.state, 'transactions').map((x) => x.payee).filter(Boolean))].slice(-200).map((p) => `<option value="${esc(p)}">`).join('')}</datalist>
    ${row('Tags', tagPicker('tags', src.tags || []))}
    <div class="budget-impact" data-impact></div>
    ${row('Notiz', `<input name="note" value="${esc(src.note || '')}">`)}
    ${series ? `<p class="muted small">Teil der Wiederholung „${esc(series.name || 'Buchung')}“.
      <button type="button" class="btn small ghost" data-act="editSchedule" data-id="${series.id}">Serie bearbeiten</button></p>` : ''}
    <div class="actions">
      ${del('delTx', t?.id)}
      ${t ? `<button type="button" class="btn ghost" data-act="duplicateTx" data-id="${t.id}">Duplizieren</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      ${t ? '' : '<button type="submit" class="btn" name="again" value="1">+ Weitere</button>'}
      <button type="submit" class="btn primary">Speichern</button>
    </div>
  </form>`, { refresh: 'tx' });
}

lives.tx = (f) => {
  const type = f.elements.type.value;
  f.classList.toggle('is-transfer', type === 'transfer');
  f.classList.toggle('is-repeat', !!f.elements.repeat?.checked);
  syncChips(f);
  const nextBox = f.querySelector('[data-next]');
  if (nextBox) {
    const el = f.elements;
    const on = !!el.repeat.checked;
    const start = el.date.value;
    const next = on && isValidISO(start)
      ? scheduleDates({ start, end: el.end.value || null, freq: el.freq.value, interval: Math.max(1, Number(el.interval.value) || 1) },
        addDays(start, 1), addMonths(today(), 60)).slice(0, 5)
      : [];
    nextBox.textContent = on ? (next.length ? 'Nächste Termine: ' + next.map(fmtDate).join(', ') : 'Kein weiterer Termin') : '';
  }
  const box = f.querySelector('[data-impact]');
  const cents = parseMoney(f.elements.amount.value);
  if (!box) return;
  if (type === 'transfer' || !Number.isFinite(cents) || !cents) { box.innerHTML = ''; return; }
  const item = { kind: 'tx', amount: type === 'expense' ? -Math.abs(cents) : Math.abs(cents), accountId: f.elements.accountId.value, tags: parseTags(f.elements.tags.value) };
  const old = f.elements.id.value ? app.state.transactions[f.elements.id.value] : null;
  const d = f.elements.date.value;
  const out = [];
  for (const b of live(app.state, 'budgets')) {
    if (!matchesBudget(b, item)) continue;
    const st = budgetStatus(app.state, b, today());
    if (d < st.period.start || d > st.period.end) continue;
    const before = st.remaining + (old && matchesBudget(b, old) && old.date >= st.period.start && old.date <= st.period.end ? -old.amount : 0);
    const after = before + item.amount;
    out.push(`<div><b>${esc(b.name)}</b>: noch ${money(before)} → ${money(after)}</div>`);
  }
  box.innerHTML = out.join('');
};

forms.tx = (f, submitter) => {
  const v = formData(f);
  const cents = parseMoney(v.amount);
  if (!Number.isFinite(cents) || cents === 0) return toast('Betrag fehlt', 'warn');
  if (!isValidISO(v.date)) return toast('Datum ungültig', 'warn');
  const repeat = !!v.repeat;
  if (repeat && v.end && !isValidISO(v.end)) return toast('Enddatum ungültig', 'warn');
  if (repeat && v.end && v.end < v.date) return toast('Enddatum liegt vor dem Buchungsdatum', 'warn');
  const scheduleId = repeat ? uid() : '';
  const rec = {
    id: v.id || undefined, date: v.date, payee: v.payee.trim(), note: v.note.trim(), tags: parseTags(v.tags),
    accountId: v.accountId, planKey: v.planKey || (repeat ? `s:${scheduleId}@${v.date}` : undefined),
  };
  if (v.type === 'transfer') {
    if (v.toAccountId === v.accountId) return toast('Quell- und Zielkonto sind gleich', 'warn');
    Object.assign(rec, { kind: 'transfer', amount: Math.abs(cents), toAccountId: v.toAccountId });
  } else {
    Object.assign(rec, { kind: 'tx', amount: v.type === 'expense' ? -Math.abs(cents) : Math.abs(cents), toAccountId: undefined });
  }
  app.prefs.lastAccountId = v.accountId;
  commit((s) => {
    if (repeat) {
      upsert(s, 'schedules', {
        id: scheduleId, name: rec.payee || rec.note || 'Wiederkehrende Buchung', payee: rec.payee || rec.note || undefined,
        accountId: rec.accountId, kind: rec.kind, toAccountId: rec.toAccountId, amount: rec.amount,
        start: v.date, end: v.end || undefined, freq: v.freq, interval: Math.max(1, Number(v.interval) || 1),
        tags: rec.tags, paused: false,
      });
    }
    upsert(s, 'transactions', rec);
  });
  const what = v.type === 'income' ? 'Einnahme' : v.type === 'transfer' ? 'Umbuchung' : 'Ausgabe';
  toast(`${what} gespeichert: ${fmtMoney(Math.abs(cents))}${repeat ? ' · Serie angelegt' : ''}`);
  if (submitter?.name === 'again') {
    openTx({ kind: v.type, accountId: v.accountId, date: v.date });
  } else closeModal();
};

acts.delTx = (d) => confirmBox('Buchung löschen?', () => { drop('transactions', d.id); toast('Gelöscht'); });
acts.newTx = (d) => openTx({ kind: d.kind, accountId: d.account });
acts.editTx = (d) => openTx({ id: d.id });
acts.duplicateTx = (d) => { if (app.state.transactions[d.id]) openTx({ duplicateOf: d.id }); };

// ---------- planned occurrence ----------

export function findOcc(key) {
  const date = key.split('@')[1];
  return planned(app.state, date, date).find((o) => o.key === key) || null;
}

acts.occ = (d) => {
  const o = findOcc(d.key);
  if (!o) return toast('Termin nicht mehr vorhanden', 'warn');
  const target = o.kind === 'transfer' ? `${accName(o.accountId)} → ${accName(o.toAccountId)}` : accName(o.accountId);
  openModal(`<h2>${esc(o.label)}</h2>
    <p class="big-money">${money(o.kind === 'transfer' ? -Math.abs(o.amount) : o.amount)}</p>
    <p>${fmtDate(o.date)} · ${target}${o.interest ? ` · davon Zinsen ${fmtMoney(o.interest)}` : ''}</p>
    <div class="actions wrap">
      <button class="btn primary" data-act="bookOcc" data-key="${esc(o.key)}">Jetzt buchen</button>
      ${o.source === 'schedule' ? `<button class="btn" data-act="skipOcc" data-key="${esc(o.key)}">Diesen Termin auslassen</button>` : ''}
      <button class="btn" data-act="${o.source === 'loan' ? 'editLoan' : 'editSchedule'}" data-id="${o.refId}">Vorlage bearbeiten</button>
      <button class="btn ghost" data-act="closeModal">Schließen</button>
    </div>`);
};
acts.bookOcc = (d) => openTx({ occ: findOcc(d.key) });
acts.skipOcc = (d) => {
  const [ref, date] = d.key.split('@');
  const s = app.state.schedules[ref.slice(2)];
  put('schedules', { id: s.id, skip: [...new Set([...(s.skip || []), date])] });
  closeModal();
  toast('Termin ausgelassen');
};

// ---------- schedule ----------

export function openSchedule({ id, kind } = {}) {
  if (needAccounts()) return;
  const s = id ? app.state.schedules[id] : { freq: 'month', interval: 1, start: today(), kind: kind === 'transfer' ? 'transfer' : 'tx', amount: kind === 'income' ? 1 : -1 };
  const type = s.kind === 'transfer' ? 'transfer' : s.amount > 0 ? 'income' : 'expense';
  const accId = s.accountId || app.prefs.lastAccountId || accounts()[0].id;
  openModal(`<form data-form="schedule" data-live="schedule" autocomplete="off">
    <h2>${id ? 'Wiederkehrende Buchung bearbeiten' : 'Geplante / wiederkehrende Buchung'}</h2>
    <input type="hidden" name="id" value="${id || ''}">
    <div class="seg">
      ${[['expense', 'Ausgabe'], ['income', 'Einnahme'], ['transfer', 'Umbuchung']].map(([v, l]) =>
        `<label><input type="radio" name="type" value="${v}"${type === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}
    </div>
    ${row('Bezeichnung', `<input name="name" value="${esc(s.name || '')}" placeholder="z. B. Miete, Gehalt, Netflix" required autofocus>`)}
    <div class="grid2">
      ${row('Betrag (€)', amountInput('amount', Math.abs(s.amount) > 1 ? s.amount : 0, 'required'))}
      ${row('<span data-show="!transfer">Konto</span><span data-show="transfer">Von Konto</span>', `<select name="accountId">${accountOptions(accId)}</select>`)}
      ${row('Auf Konto', `<select name="toAccountId">${accountOptions(s.toAccountId || accounts().find((a) => a.id !== accId)?.id)}</select>`, 'show-transfer')}
      ${row('Erster Termin', `<input type="date" name="start" value="${s.start}" required>`)}
      ${row('Wiederholung', `<div class="inline"><span class="muted">alle</span><input name="interval" type="number" min="1" max="99" value="${s.interval || 1}" class="narrow"><select name="freq">${options(FREQ, s.freq)}</select></div>`)}
      ${row('Endet am (optional)', `<input type="date" name="end" value="${s.end || ''}">`)}
    </div>
    ${row('Tags', tagPicker('tags', s.tags || []))}
    <label class="check"><input type="checkbox" name="paused"${s.paused ? ' checked' : ''}> pausiert (nicht in Prognose)</label>
    <div class="muted small" data-start-hint></div>
    <div class="muted small" data-next></div>
    <div class="actions">
      ${del('delSchedule', id)}<span class="spacer"></span>
      <button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Speichern</button>
    </div>
  </form>`, { refresh: 'schedule' });
}

lives.schedule = (f) => {
  const v = formData(f);
  f.classList.toggle('is-transfer', v.type === 'transfer');
  f.classList.toggle('is-once', v.freq === 'once');
  syncChips(f);
  const realized = realizedKeys(app.state);
  const next = isValidISO(v.start)
    ? scheduleDates({ start: v.start, end: v.end || null, freq: v.freq, interval: Number(v.interval) || 1 }, today(), addMonths(today(), 60))
      .filter((d) => !v.id || !realized.has(`s:${v.id}@${d}`)).slice(0, 5)
    : [];
  f.querySelector('[data-next]').textContent = next.length ? 'Nächste Termine: ' + next.map(fmtDate).join(', ') : 'Keine künftigen Termine';
  f.querySelector('[data-start-hint]').textContent = v.id && isValidISO(v.start) && realized.has(`s:${v.id}@${v.start}`)
    ? `Der erste Termin (${fmtDate(v.start)}) ist bereits als Buchung erfasst und wird deshalb nicht mehr geplant.`
    : '';
};

forms.schedule = (f) => {
  const v = formData(f);
  const cents = parseMoney(v.amount);
  if (!Number.isFinite(cents) || !cents) return toast('Betrag fehlt', 'warn');
  if (!isValidISO(v.start)) return toast('Startdatum ungültig', 'warn');
  if (v.type === 'transfer' && v.toAccountId === v.accountId) return toast('Quell- und Zielkonto sind gleich', 'warn');
  put('schedules', {
    id: v.id || undefined, name: v.name.trim(), payee: v.name.trim(), accountId: v.accountId,
    kind: v.type === 'transfer' ? 'transfer' : 'tx',
    toAccountId: v.type === 'transfer' ? v.toAccountId : undefined,
    amount: v.type === 'expense' ? -Math.abs(cents) : Math.abs(cents),
    start: v.start, end: v.end || undefined, freq: v.freq, interval: Math.max(1, Number(v.interval) || 1),
    tags: parseTags(v.tags), paused: v.paused,
  });
  closeModal();
  toast('Gespeichert');
};

acts.newSchedule = (d) => openSchedule({ kind: d.kind });
acts.editSchedule = (d) => openSchedule({ id: d.id });
acts.delSchedule = (d) => confirmBox('Wiederkehrende Buchung löschen? Bereits gebuchte Einträge bleiben erhalten.', () => { drop('schedules', d.id); closeModal(); });

// ---------- account ----------

export function openAccount(id) {
  const a = id ? app.state.accounts[id] : { type: 'giro' };
  const bal = id ? balancesAt(app.state, today())[id] : 0;
  openModal(`<form data-form="account" autocomplete="off">
    <h2>${id ? 'Konto bearbeiten' : 'Neues Konto'}</h2>
    <input type="hidden" name="id" value="${id || ''}">
    ${row('Name', `<input name="name" value="${esc(a.name || '')}" required autofocus placeholder="z. B. Girokonto Sparkasse">`)}
    <div class="grid2">
      ${row('Typ', `<select name="type">${options(ACCOUNT_TYPES, a.type)}</select>`)}
      ${row('Kontostand heute (€)', `<input name="balance" inputmode="decimal" value="${centsToInput(bal)}" required>`)}
      ${row('IBAN (für Import, optional)', `<input name="iban" value="${esc(a.iban || '')}" placeholder="DE…">`)}
    </div>
    ${colorField(a.color || '#4f8cff')}
    <label class="check"><input type="checkbox" name="excludeFromTotal"${a.excludeFromTotal ? ' checked' : ''}> nicht in Gesamtsumme einrechnen</label>
    <label class="check"><input type="checkbox" name="archived"${a.archived ? ' checked' : ''}> archiviert (ausblenden)</label>
    <p class="muted small">Der Kontostand wird als Startwert gespeichert; spätere Buchungen verändern ihn.</p>
    <div class="actions">${del('delAccount', id)}<span class="spacer"></span>
      <button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Speichern</button></div>
  </form>`);
}

forms.account = (f) => {
  const v = formData(f);
  const bal = parseMoney(v.balance || '0');
  if (!Number.isFinite(bal)) return toast('Kontostand ungültig', 'warn');
  commit((s) => {
    const prev = v.id ? s.accounts[v.id] : null;
    const cur = prev ? balancesAt(s, today())[v.id] : 0;
    const opening = (prev?.opening || 0) + (bal - cur);
    const rec = upsert(s, 'accounts', {
      id: v.id || undefined, name: v.name.trim(), type: v.type, opening, iban: v.iban.replace(/\s+/g, '').toUpperCase(),
      color: v.color, excludeFromTotal: v.excludeFromTotal, archived: v.archived,
    });
    if (!app.prefs.lastAccountId) app.prefs.lastAccountId = rec.id;
  });
  closeModal();
  toast('Konto gespeichert');
};

acts.pickColor = (d, el) => {
  const f = el.closest('form');
  if (!f) return;
  f.elements.color.value = d.color;
  for (const b of f.querySelectorAll('.color-swatch')) b.classList.toggle('on', b.dataset.color === d.color);
};
acts.newAccount = () => openAccount();
acts.editAccount = (d) => openAccount(d.id);
acts.delAccount = (d) => {
  const used = live(app.state, 'transactions').some((t) => t.accountId === d.id || t.toAccountId === d.id);
  confirmBox(used ? 'Das Konto hat Buchungen. Löschen entfernt nur das Konto – besser archivieren. Trotzdem löschen?' : 'Konto löschen?',
    () => { drop('accounts', d.id); closeModal(); });
};

// ---------- budget ----------

export function openBudget(id) {
  const b = id ? app.state.budgets[id] : { period: 'month', startDay: 1, forecast: true, start: today().slice(0, 8) + '01' };
  openModal(`<form data-form="budget" data-live="budget" autocomplete="off">
    <h2>${id ? 'Budget bearbeiten' : 'Neues Budget'}</h2>
    <input type="hidden" name="id" value="${id || ''}">
    ${row('Name', `<input name="name" value="${esc(b.name || '')}" required autofocus placeholder="z. B. Taschengeld">`)}
    <div class="grid2">
      ${row('Betrag (€)', amountInput('amount', b.amount, 'required'))}
      ${row('Zeitraum', `<select name="period">${options(PERIODS, b.period)}</select>`)}
      ${row('Monat beginnt am Tag', `<input type="number" name="startDay" min="1" max="28" value="${b.startDay || 1}">`, 'show-month')}
      ${row('Gültig ab', `<input type="date" name="start" value="${b.start || today()}">`)}
    </div>
    ${row('Zählt Buchungen mit diesen Tags (leer = alle Ausgaben)', tagPicker('tags', b.tags || []))}
    <label class="check"><input type="checkbox" name="rollover"${b.rollover ? ' checked' : ''}> Rest / Überzug in den nächsten Zeitraum übertragen</label>
    <label class="check"><input type="checkbox" name="forecast"${b.forecast ? ' checked' : ''}> in der Prognose als Ausgabe einplanen</label>
    ${row('… vom Konto', `<select name="accountId">${accountOptions(b.accountId || app.prefs.lastAccountId, { blank: '– Konto wählen –' })}</select>`, 'show-forecast')}
    <div class="actions">${del('delBudget', id)}<span class="spacer"></span>
      <button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Speichern</button></div>
  </form>`, { refresh: 'budget' });
}
lives.budget = (f) => {
  f.classList.toggle('is-month', f.elements.period.value === 'month');
  f.classList.toggle('is-forecast', f.elements.forecast.checked);
  syncChips(f);
};
forms.budget = (f) => {
  const v = formData(f);
  const cents = parseMoney(v.amount);
  if (!Number.isFinite(cents) || cents <= 0) return toast('Betrag fehlt', 'warn');
  if (v.forecast && !v.accountId) return toast('Für die Prognose bitte ein Konto wählen', 'warn');
  put('budgets', {
    id: v.id || undefined, name: v.name.trim(), amount: Math.abs(cents), period: v.period,
    startDay: Math.min(28, Math.max(1, Number(v.startDay) || 1)), start: v.start || today(),
    tags: parseTags(v.tags), rollover: v.rollover, forecast: v.forecast, accountId: v.accountId || undefined,
  });
  closeModal();
  toast('Budget gespeichert');
};
acts.newBudget = () => openBudget();
acts.editBudget = (d) => openBudget(d.id);
acts.delBudget = (d) => confirmBox('Budget löschen?', () => { drop('budgets', d.id); closeModal(); });

// ---------- goal ----------

export function openGoal(id) {
  if (needAccounts()) return;
  const g = id ? app.state.goals[id] : {};
  openModal(`<form data-form="goal" autocomplete="off">
    <h2>${id ? 'Sparziel bearbeiten' : 'Neues Sparziel'}</h2>
    <input type="hidden" name="id" value="${id || ''}">
    ${row('Name', `<input name="name" value="${esc(g.name || '')}" required autofocus placeholder="z. B. Urlaub 2027">`)}
    <div class="grid2">
      ${row('Zielbetrag (€)', amountInput('target', g.target, 'required'))}
      ${row('Bis (optional)', `<input type="date" name="targetDate" value="${g.targetDate || ''}">`)}
    </div>
    ${row('Konto, auf dem gespart wird', `<select name="accountId">${accountOptions(g.accountId || accounts().find((a) => a.type === 'spar')?.id)}</select>`)}
    <p class="muted small">Fortschritt = Kontostand dieses Kontos. Lege eine wiederkehrende Umbuchung als Sparrate an, dann zeigt die Prognose, wann das Ziel erreicht ist.</p>
    <div class="actions">${del('delGoal', id)}<span class="spacer"></span>
      <button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Speichern</button></div>
  </form>`);
}
forms.goal = (f) => {
  const v = formData(f);
  const cents = parseMoney(v.target);
  if (!Number.isFinite(cents) || cents <= 0) return toast('Zielbetrag fehlt', 'warn');
  put('goals', { id: v.id || undefined, name: v.name.trim(), target: Math.abs(cents), targetDate: v.targetDate || undefined, accountId: v.accountId });
  closeModal();
};
acts.newGoal = () => openGoal();
acts.editGoal = (d) => openGoal(d.id);
acts.delGoal = (d) => confirmBox('Sparziel löschen?', () => { drop('goals', d.id); closeModal(); });

// ---------- loan ----------

function parseExtras(text) {
  const out = [];
  const bad = [];
  for (const line of String(text || '').split(/\n/)) {
    const l = line.trim();
    if (!l) continue;
    const m = /^(\S+)\s*[;:\s]\s*(.+)$/.exec(l);
    const date = m && parseDate(m[1]);
    const amount = m && parseMoney(m[2]);
    if (date && Number.isFinite(amount) && amount > 0) out.push({ date, amount });
    else bad.push(l);
  }
  return { out, bad };
}

export function openLoan(id) {
  if (needAccounts()) return;
  const l = id ? app.state.loans[id] : { start: addMonths(today().slice(0, 8) + '01', 1), rate: 5 };
  openModal(`<form data-form="loan" data-live="loan" autocomplete="off">
    <h2>${id ? 'Kredit bearbeiten' : 'Neuer Kredit'}</h2>
    <input type="hidden" name="id" value="${id || ''}">
    ${row('Name', `<input name="name" value="${esc(l.name || '')}" required autofocus placeholder="z. B. Autokredit">`)}
    <div class="grid2">
      ${row('Restschuld vor der ersten Rate (€)', amountInput('principal', l.principal, 'required'))}
      ${row('Sollzins p. a. (%)', `<input name="rate" inputmode="decimal" value="${String(l.rate ?? '').replace('.', ',')}" required>`)}
      ${row('Monatliche Rate (€)', amountInput('payment', l.payment))}
      ${row('… oder Laufzeit (Monate)', `<div class="inline"><input name="term" type="number" min="1" max="600" class="narrow" placeholder="60"><button type="button" class="btn small" data-act="calcRate">Rate berechnen</button></div>`)}
      ${row('Erste Rate am', `<input type="date" name="start" value="${l.start}" required>`)}
      ${row('Rate wird abgebucht von', `<select name="fromAccountId">${accountOptions(l.fromAccountId || app.prefs.lastAccountId, { blank: '– nicht in Prognose –' })}</select>`)}
    </div>
    ${row('Sondertilgungen (eine pro Zeile: Datum Betrag)', `<textarea name="extras" rows="2" placeholder="01.06.2027 2000">${esc((l.extras || []).map((e) => `${fmtDate(e.date)} ${centsToInput(e.amount)}`).join('\n'))}</textarea>`)}
    ${row('Tags', tagPicker('tags', l.tags?.length ? l.tags : ['kredit']))}
    <div class="loan-preview" data-loanpreview></div>
    <div class="actions">${del('delLoan', id)}<span class="spacer"></span>
      <button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Speichern</button></div>
  </form>`, { refresh: 'loan' });
}

function loanFromForm(v) {
  return {
    principal: Math.abs(parseMoney(v.principal)), rate: Number(String(v.rate).replace(',', '.')),
    payment: Math.abs(parseMoney(v.payment)), start: v.start, extras: parseExtras(v.extras).out,
  };
}

lives.loan = (f) => {
  syncChips(f);
  const v = formData(f);
  const l = loanFromForm(v);
  const box = f.querySelector('[data-loanpreview]');
  if (!(l.principal > 0) || !Number.isFinite(l.rate) || !(l.payment > 0) || !isValidISO(l.start)) { box.innerHTML = ''; return; }
  const am = amortize(l);
  box.innerHTML = am.error
    ? `<div class="bad">${esc(am.error)}</div>`
    : `Letzte Rate am <b>${fmtDate(am.endDate)}</b> · ${am.rows.filter((r) => !r.extra).length} Raten · Zinsen gesamt <b>${fmtMoney(am.totalInterest)}</b>`;
};

acts.calcRate = (d, el) => {
  const f = el.closest('form');
  const v = formData(f);
  const p = Math.abs(parseMoney(v.principal));
  const r = Number(String(v.rate).replace(',', '.'));
  const n = Number(v.term);
  if (!(p > 0) || !Number.isFinite(r) || !(n > 0)) return toast('Restschuld, Zins und Laufzeit angeben', 'warn');
  f.elements.payment.value = centsToInput(annuityPayment(p, r, n));
  lives.loan(f);
};

forms.loan = (f) => {
  const v = formData(f);
  const l = loanFromForm(v);
  if (!(l.principal > 0)) return toast('Restschuld fehlt', 'warn');
  if (!Number.isFinite(l.rate) || l.rate < 0) return toast('Zinssatz ungültig', 'warn');
  if (!(l.payment > 0)) return toast('Rate fehlt (oder Laufzeit angeben und „Rate berechnen“)', 'warn');
  const ex = parseExtras(v.extras);
  if (ex.bad.length) return toast('Sondertilgung nicht lesbar: ' + ex.bad[0], 'warn');
  put('loans', { id: v.id || undefined, name: v.name.trim(), ...l, fromAccountId: v.fromAccountId || undefined, tags: parseTags(v.tags) });
  closeModal();
};
acts.newLoan = () => openLoan();
acts.editLoan = (d) => openLoan(d.id);
acts.delLoan = (d) => confirmBox('Kredit löschen?', () => { drop('loans', d.id); closeModal(); });

// ---------- rule ----------

export function openRule(id, preset = {}) {
  const r = id ? app.state.rules[id] : preset;
  openModal(`<form data-form="rule" autocomplete="off">
    <h2>${id ? 'Regel bearbeiten' : 'Neue Import-Regel'}</h2>
    <input type="hidden" name="id" value="${id || ''}">
    ${row('Wenn Empfänger oder Verwendungszweck enthält', `<input name="match" value="${esc(r.match || '')}" required autofocus placeholder="z. B. REWE oder /amazon|amzn/">`)}
    ${row('… dann Tags setzen', tagPicker('tags', r.tags || []))}
    ${row('… und Empfänger umbenennen in (optional)', `<input name="payee" value="${esc(r.payee || '')}">`)}
    ${row('Nur für Konto (optional)', `<select name="accountId">${accountOptions(r.accountId, { blank: 'alle Konten' })}</select>`)}
    <div class="actions">${del('delRule', id)}<span class="spacer"></span>
      <button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Speichern</button></div>
  </form>`);
}
forms.rule = (f) => {
  const v = formData(f);
  put('rules', { id: v.id || undefined, match: v.match.trim(), tags: parseTags(v.tags), payee: v.payee.trim() || undefined, accountId: v.accountId || undefined });
  closeModal();
};
acts.newRule = () => openRule();
acts.editRule = (d) => openRule(d.id);
acts.delRule = (d) => confirmBox('Regel löschen?', () => { drop('rules', d.id); closeModal(); });

export { acc };
