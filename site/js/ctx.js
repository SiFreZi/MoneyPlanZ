import { emptyState, live, upsert, remove, ACCOUNT_TYPES } from './model.js';
import { esc, todayISO, fmtMoney, parseTags, activeTagToken, rankTags, insertTagToken, suggestTags } from './util.js';
import { allTags, tagLastUsed } from './engine.js';
import { mountChart, PALETTE } from './chart.js';
import * as kv from './store.js';

export const APP_VERSION = '0.3.21';

export const app = {
  state: emptyState(),
  prefs: { theme: 'auto', horizon: 365, lastAccountId: null, fcAccounts: ['total'], fcBudgets: true, fcOverdue: true },
  sync: { cfg: null, keys: null, server: null, status: 'off', message: '', busy: false },
  view: 'home',
  params: {},
  ui: {},
  views: {},
  onChange: null,
};

export const acts = {};
export const forms = {};
export const lives = {};

// ---------- persistence ----------

let saveTimer = null;
export function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 150);
}
export async function saveNow() {
  clearTimeout(saveTimer);
  await kv.set('state', app.state);
}
export function savePrefs() { kv.set('prefs', app.prefs); }

// ---------- theme ----------

// app.prefs.theme is the choice ("auto" | "light" | "dark"); data-theme holds the resolved
// value the CSS palette keys off, so "auto" can follow the system while the app is open.
const THEME_KEY = 'mpz-theme';
const darkMedia = window.matchMedia?.('(prefers-color-scheme: dark)');

export function applyTheme() {
  const t = app.prefs.theme;
  const auto = darkMedia ? darkMedia.matches : true;
  const resolved = t === 'light' || t === 'dark' ? t : auto ? 'dark' : 'light';
  document.documentElement.dataset.theme = resolved;
  // Mirror for js/theme.js, which paints the theme before the async prefs are loaded.
  try { localStorage.setItem(THEME_KEY, t === 'light' || t === 'dark' ? t : 'auto'); } catch { /* storage blocked */ }
  const meta = document.querySelector('meta[name="theme-color"]');
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (meta && bg) meta.content = bg;
}
darkMedia?.addEventListener?.('change', () => { if (!app.prefs.theme || app.prefs.theme === 'auto') applyTheme(); });

export function commit(fn) {
  const r = fn(app.state);
  saveSoon();
  render();
  app.onChange?.();
  return r;
}
export const put = (coll, rec) => commit((s) => upsert(s, coll, rec));
export const drop = (coll, id) => commit((s) => remove(s, coll, id));

// ---------- helpers ----------

export const today = () => todayISO();
export const accounts = (withArchived) => live(app.state, 'accounts')
  .filter((a) => withArchived || !a.archived)
  .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
export const acc = (id) => app.state.accounts[id];
export const accName = (id) => esc(acc(id)?.name || '–');
export function accColor(id) {
  const a = acc(id);
  if (a?.color) return a.color;
  const i = accounts(true).findIndex((x) => x.id === id);
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
}
export const typeName = (t) => ACCOUNT_TYPES[t] || ACCOUNT_TYPES.sonst;

export function accountOptions(selected, { blank, withArchived } = {}) {
  const list = accounts(withArchived);
  return (blank ? `<option value="">${esc(blank)}</option>` : '') +
    list.map((a) => `<option value="${a.id}"${a.id === selected ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
}

export function options(map, selected) {
  return Object.entries(map).map(([k, v]) => `<option value="${k}"${k === selected ? ' selected' : ''}>${esc(v)}</option>`).join('');
}

export function money(cents, cls = '') {
  const sign = cents < 0 ? 'neg' : cents > 0 ? 'pos' : '';
  return `<span class="money ${sign} ${cls}">${fmtMoney(cents)}</span>`;
}

export const tagChips = (tags) => (tags || []).map((t) => `<span class="tag">#${esc(t)}</span>`).join('');

function pickerChips(known, selected, query = '') {
  return rankTags(known, query).slice(0, 24).map(({ tag, indices }) => {
    const hits = new Set(indices);
    const label = tag.split('').map((c, i) => hits.has(i) ? `<mark>${esc(c)}</mark>` : esc(c)).join('');
    return `<button type="button" class="chip${selected.has(tag) ? ' on' : ''}" data-act="toggleTag" data-tag="${esc(tag)}"><span>#${label}</span></button>`;
  }).join('');
}

export function tagPicker(name, selected = [], extra = []) {
  const known = [...new Set([...extra, ...allTags(app.state)])];
  const last = tagLastUsed(app.state);
  known.sort((a, b) => {
    const la = last.get(a) || '', lb = last.get(b) || '';
    return la === lb ? a.localeCompare(b, 'de') : lb.localeCompare(la);
  });
  const sel = new Set(selected);
  return `<input name="${name}" value="${esc(selected.join(', '))}" placeholder="z. B. lebensmittel, urlaub" autocomplete="off" data-tags>
    <div class="chips" data-chips-for="${name}" data-known-tags="${esc(JSON.stringify(known))}">${pickerChips(known, sel)}</div>`;
}

export function syncChips(form) {
  for (const box of form.querySelectorAll('[data-chips-for]')) {
    const input = form.elements[box.dataset.chipsFor];
    const cur = new Set(parseTags(input.value));
    const query = document.activeElement === input ? activeTagToken(input.value, input.selectionStart ?? input.value.length).query
      : input.value === box.dataset.value ? box.dataset.query || '' : '';
    // Blurring the input fires change before a suggestion's click; keep that button alive.
    if (box.dataset.value === input.value && box.dataset.query === query) continue;
    box.innerHTML = pickerChips(JSON.parse(box.dataset.knownTags), cur, query);
    box.dataset.value = input.value;
    box.dataset.query = query;
  }
}

acts.toggleTag = (d, el) => {
  const form = el.closest('form');
  const box = el.closest('[data-chips-for]');
  const input = form.elements[box.dataset.chipsFor];
  let cur = parseTags(input.value);
  const i = cur.indexOf(d.tag);
  if (i > -1) cur.splice(i, 1); else cur.push(d.tag);
  if (i < 0 && box.dataset.query) {
    const { start, end } = activeTagToken(input.value, input.selectionStart ?? input.value.length);
    cur = parseTags(input.value.slice(0, start) + d.tag + input.value.slice(end));
  }
  input.value = cur.join(', ');
  syncChips(form);
  input.dispatchEvent(new Event('input', { bubbles: true }));
};

const tagKeyState = new WeakMap();

function tagBoxFor(input) {
  return input.closest('form')?.querySelector(`[data-chips-for="${input.name}"]`) || null;
}

function tagBoxKnown(input) {
  try { return JSON.parse(tagBoxFor(input)?.dataset.knownTags || '[]'); } catch { return []; }
}

function markTagChip(input, tag) {
  const box = tagBoxFor(input);
  if (!box) return;
  for (const chip of box.querySelectorAll('.chip')) {
    const on = !!tag && chip.dataset.tag === tag;
    chip.classList.toggle('active', on);
    if (on) chip.scrollIntoView?.({ block: 'nearest' });
  }
}

export function resetTagNav(input) {
  tagKeyState.delete(input);
}

function tagChipsFor(input) {
  const box = tagBoxFor(input);
  return box ? [...box.querySelectorAll('.chip')] : [];
}

function chipForTag(input, tag) {
  return tag ? tagChipsFor(input).find((chip) => chip.dataset.tag === tag) || null : null;
}

function moveTagHorizontal(input, delta) {
  const chips = tagChipsFor(input);
  if (!chips.length) return false;
  const st = tagKeyState.get(input);
  const current = chipForTag(input, st?.activeTag);
  const at = current ? chips.indexOf(current) : -1;
  const next = at < 0 ? (delta > 0 ? 0 : chips.length - 1)
    : Math.max(0, Math.min(chips.length - 1, at + delta));
  const tag = chips[next].dataset.tag;
  tagKeyState.set(input, { activeTag: tag });
  markTagChip(input, tag);
  return true;
}

function moveTagVertical(input, delta) {
  const chips = tagChipsFor(input);
  if (!chips.length) return false;
  const st = tagKeyState.get(input);
  const current = chipForTag(input, st?.activeTag);
  if (!current) {
    if (delta < 0) return true;
    const tag = chips[0].dataset.tag;
    tagKeyState.set(input, { activeTag: tag });
    markTagChip(input, tag);
    return true;
  }
  const ar = current.getBoundingClientRect();
  const acx = ar.left + ar.width / 2;
  const acy = ar.top + ar.height / 2;
  let best = null;
  for (const chip of chips) {
    if (chip === current) continue;
    const r = chip.getBoundingClientRect();
    const dy = r.top + r.height / 2 - acy;
    if (delta > 0 ? dy <= ar.height * 0.5 : dy >= -ar.height * 0.5) continue;
    const dx = Math.abs(r.left + r.width / 2 - acx);
    const score = Math.abs(dy) * 10000 + dx;
    if (!best || score < best.score) best = { chip, score };
  }
  if (!best) {
    if (delta < 0) {
      tagKeyState.delete(input);
      markTagChip(input, null);
    }
    return true;
  }
  const tag = best.chip.dataset.tag;
  tagKeyState.set(input, { activeTag: tag });
  markTagChip(input, tag);
  return true;
}

function completeTagByTab(input) {
  if (input.selectionStart !== input.selectionEnd) return false;
  const caret = input.selectionStart ?? input.value.length;
  const st = tagKeyState.get(input);
  let cycle = st?.cycle;
  if (cycle && cycle.value === input.value && cycle.caret === caret) {
    cycle = { ...cycle, index: (cycle.index + 1) % cycle.candidates.length };
  } else {
    const token = activeTagToken(input.value, caret);
    if (!token.query) return false;
    const candidates = suggestTags(tagBoxKnown(input), token.query);
    if (!candidates.length) return false;
    cycle = { start: token.start, end: token.end, candidates, index: 0 };
  }
  const tag = cycle.candidates[cycle.index];
  const value = input.value.slice(0, cycle.start) + tag + input.value.slice(cycle.end);
  const pos = cycle.start + tag.length;
  input.value = value;
  input.setSelectionRange(pos, pos);
  tagKeyState.set(input, { cycle: { ...cycle, end: pos, value, caret: pos } });
  markTagChip(input, null);
  const form = input.closest('form');
  if (form) syncChips(form);
  return true;
}

function acceptTagSuggestion(input) {
  const caret = input.selectionStart ?? input.value.length;
  const token = activeTagToken(input.value, caret);
  const st = tagKeyState.get(input);
  let tag = st?.activeTag || null;
  if (!tag && st?.cycle && st.cycle.value === input.value && st.cycle.caret === caret) tag = st.cycle.candidates[st.cycle.index];
  if (!tag) return false;
  const next = insertTagToken(input.value, token.start, token.end, tag);
  input.value = next.value;
  input.setSelectionRange(next.caret, next.caret);
  tagKeyState.delete(input);
  markTagChip(input, null);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

export function tagKeydown(ev) {
  const input = ev.target;
  if (!input?.matches?.('[data-tags]') || ev.altKey || ev.ctrlKey || ev.metaKey) return false;
  if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
    const moved = moveTagHorizontal(input, ev.key === 'ArrowRight' ? 1 : -1);
    if (moved) ev.preventDefault();
    return moved;
  }
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    const moved = moveTagVertical(input, ev.key === 'ArrowDown' ? 1 : -1);
    if (moved) ev.preventDefault();
    return moved;
  }
  if (ev.key === 'Tab' && !ev.shiftKey) {
    const done = completeTagByTab(input);
    if (done) ev.preventDefault();
    return done;
  }
  if (ev.key === 'Enter') {
    const done = acceptTagSuggestion(input);
    if (done) ev.preventDefault();
    return done;
  }
  return false;
}

// ---------- charts ----------

const pendingCharts = new Map();
const mounted = [];
let chartSeq = 0;
export function chart(cfg) {
  const id = 'c' + ++chartSeq;
  pendingCharts.set(id, cfg);
  return `<div class="chart" data-chart="${id}"></div>`;
}
function mountCharts(root) {
  for (const el of root.querySelectorAll('[data-chart]')) {
    const cfg = pendingCharts.get(el.dataset.chart);
    if (cfg) mounted.push(mountChart(el, cfg));
  }
  pendingCharts.clear();
}
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { for (const f of mounted) f(); }, 120);
});

// ---------- rendering ----------

export function render() {
  const root = document.getElementById('view');
  const v = app.views[app.view] || app.views.home;
  mounted.length = 0;
  let html;
  try {
    html = v.render(app.params);
  } catch (e) {
    console.error(e);
    html = `<div class="card error"><h3>Fehler in der Ansicht</h3><pre>${esc(e.stack || e)}</pre></div>`;
  }
  root.innerHTML = html;
  mountCharts(root);
  v.onRender?.(root);
  for (const el of document.querySelectorAll('[data-nav]')) el.classList.toggle('active', el.dataset.nav === (v.nav || app.view));
  renderSyncBadge();
  const modal = document.getElementById('modal');
  if (!modal.hidden && modal.dataset.refresh && lives[modal.dataset.refresh]) {
    const f = modal.querySelector('form');
    if (f) lives[modal.dataset.refresh](f);
  }
}

export function renderSyncBadge() {
  const el = document.getElementById('sync-badge');
  if (!el) return;
  app.sync.refresh?.();
  const s = app.sync;
  const map = {
    off: ['', 'Lokal'],
    ok: ['ok', 'Synchron'],
    busy: ['busy', 'Sync …'],
    error: ['bad', 'Sync-Fehler'],
    locked: ['warn', 'Gesperrt'],
    file: ['', 'Datei-Sync'],
    offline: ['warn', 'Offline'],
  };
  const [cls, label] = map[s.status] || map.off;
  el.className = 'sync-badge ' + cls;
  el.textContent = label;
  el.title = s.message || label;
}

export function go(view, params = {}) {
  app.view = view;
  app.params = params;
  const hash = '#' + view + (params.id ? '/' + params.id : '');
  if (location.hash !== hash) history.pushState(null, '', hash);
  render();
  document.getElementById('view').scrollTop = 0;
  window.scrollTo(0, 0);
}

// ---------- modal & toast ----------

// Each opened sheet adds one history entry, so back (hardware button, gesture,
// browser) closes the sheet instead of navigating the app behind it.
let modalHistory = false;
let skipModalPop = false;

function pushModalHistory() {
  if (modalHistory) return;
  modalHistory = true;
  history.pushState({ modal: true }, '');
}

function popModalHistory() {
  if (!modalHistory) return;
  modalHistory = false;
  skipModalPop = true;
  history.back();
}

function hideModal() {
  const m = document.getElementById('modal');
  m.hidden = true;
  m.innerHTML = '';
  m.dataset.refresh = '';
  document.body.classList.remove('modal-open');
}

export function openModal(html, { refresh, wide } = {}) {
  const m = document.getElementById('modal');
  m.innerHTML = `<div class="sheet${wide ? ' wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  m.hidden = false;
  m.dataset.refresh = refresh || '';
  document.body.classList.add('modal-open');
  pushModalHistory();
  const f = m.querySelector('form');
  if (f && refresh && lives[refresh]) lives[refresh](f);
  const first = m.querySelector('[autofocus]');
  if (first) setTimeout(() => { first.focus(); first.select?.(); }, 30);
}

export function closeModal() {
  hideModal();
  popModalHistory();
}

// Call from popstate: returns true when the pop belonged to the sheet.
export function popModal() {
  if (skipModalPop) { skipModalPop = false; return true; }
  if (!modalHistory) return false;
  modalHistory = false;
  hideModal();
  return true;
}
acts.closeModal = closeModal;

export function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  document.getElementById('toasts').appendChild(t);
  setTimeout(() => t.classList.add('out'), 3200);
  setTimeout(() => t.remove(), 3700);
}

export function confirmBox(text, onYes, yesLabel = 'Löschen') {
  app.ui.confirm = onYes;
  openModal(`<h2>Sicher?</h2><p>${esc(text)}</p>
    <div class="actions"><button class="btn" data-act="closeModal">Abbrechen</button>
    <button class="btn danger" data-act="confirmYes">${esc(yesLabel)}</button></div>`);
}
acts.confirmYes = () => { const f = app.ui.confirm; app.ui.confirm = null; closeModal(); f?.(); };

export function formData(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') o[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else o[el.name] = el.value;
  }
  return o;
}

export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
