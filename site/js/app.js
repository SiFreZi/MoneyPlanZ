import { app, acts, forms, lives, render, go, closeModal, popModal, toast, savePrefs, applyTheme, syncChips, accounts, tagKeydown, resetTagNav } from './ctx.js';
import { normalizeState, compact } from './model.js';
import * as kv from './store.js';
import { openTx } from './forms.js';
import './views-main.js';
import './views-more.js';
import './views-analysis.js';
import './views-salary.js';
import './views-search.js';
import { initSync, scheduleSync, doSync, beginImport } from './views-settings.js';

const VIEWS = ['home', 'tx', 'plan', 'forecast', 'analysis', 'salary', 'budgets', 'goals', 'accounts', 'import', 'search', 'settings', 'more'];

function routeFromHash() {
  const [view, id] = location.hash.replace(/^#/, '').split('/');
  if (view === 'add') {
    app.ui.openAdd = true;
    history.replaceState(null, '', '#home');
  }
  app.view = VIEWS.includes(view) ? view : 'home';
  app.params = id ? { id } : {};
}

acts.go = (d) => {
  const params = {};
  if (d.account) params.account = d.account;
  go(d.view, params);
};
acts.quickAdd = () => openTx();
acts.sync = () => doSync({ manual: true });

// Filter inputs live in a state bag per view: data-scope="srch" -> app.ui.srch, else app.ui.txf.
function filterSelector(d) {
  return `[data-filter="${d.filter}"]${d.scope ? `[data-scope="${d.scope}"]` : ':not([data-scope])'}`;
}

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-act]');
  if (!el) {
    if (ev.target.id === 'modal') closeModal();
    return;
  }
  if (el.tagName === 'SELECT' || el.tagName === 'INPUT' && el.type !== 'button') return;
  const fn = acts[el.dataset.act];
  if (!fn) return;
  ev.preventDefault();
  ev.stopPropagation();
  Promise.resolve(fn(el.dataset, el, ev)).catch((e) => { console.error(e); toast(e.message || String(e), 'bad'); });
});

document.addEventListener('submit', (ev) => {
  const f = ev.target.closest('form[data-form]');
  if (!f) return;
  ev.preventDefault();
  const fn = forms[f.dataset.form];
  if (fn) Promise.resolve(fn(f, ev.submitter)).catch((e) => { console.error(e); toast(e.message || String(e), 'bad'); });
});

document.addEventListener('input', (ev) => {
  if (ev.target.matches?.('[data-tags]')) resetTagNav(ev.target);
  const f = ev.target.closest('form');
  if (f && lives[f.dataset.live]) lives[f.dataset.live](f);
  else if (f && ev.target.matches('[data-tags]')) syncChips(f);
  if (ev.target.matches('input[type=color]')) {
    const f = ev.target.closest('form');
    if (f) for (const b of f.querySelectorAll('.color-swatch')) b.classList.toggle('on', b.dataset.color === ev.target.value);
  }
  const flt = ev.target.closest('[data-filter]');
  if (flt && flt.type === 'search') {
    const store = (app.ui[flt.dataset.scope || 'txf'] ||= {});
    store[flt.dataset.filter] = flt.value;
    clearTimeout(app.ui.searchTimer);
    app.ui.searchTimer = setTimeout(() => {
      render();
      const sel = filterSelector(flt.dataset);
      const s = document.querySelector(sel);
      if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
    }, 250);
  }
});

document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.dataset.change && acts[el.dataset.change]) {
    Promise.resolve(acts[el.dataset.change](el.dataset, el, ev)).catch((e) => { console.error(e); toast(e.message || String(e), 'bad'); });
    return;
  }
  if (el.dataset.filter && el.type !== 'search') {
    const store = (app.ui[el.dataset.scope || 'txf'] ||= {});
    store[el.dataset.filter] = el.value;
    render();
    return;
  }
  if (el.dataset.pref) { app.prefs[el.dataset.pref] = el.checked; savePrefs(); render(); return; }
  const f = el.closest('form[data-live]');
  if (f && lives[f.dataset.live]) lives[f.dataset.live](f);
});

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && !document.getElementById('modal').hidden) closeModal();
  if (tagKeydown(ev)) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
  if (!typing && document.getElementById('modal').hidden && (ev.key === 'n' || ev.key === '+')) { ev.preventDefault(); openTx(); }
  if (!typing && document.getElementById('modal').hidden && (ev.key === '/' || ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k'))) {
    ev.preventDefault();
    acts.search();
  }
});

window.addEventListener('popstate', () => {
  if (popModal()) return;
  routeFromHash();
  render();
});
window.addEventListener('online', () => doSync());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') doSync(); });

app.onChange = () => { savePrefs(); scheduleSync(); };

const SHARE_CACHE = 'mpz-share';
const SHARED_FILE = './__shared-file__';
const SHARED_META = './__shared-meta__';

async function takeSharedFile() {
  if (!('caches' in window)) return null;
  try {
    const cache = await caches.open(SHARE_CACHE);
    const [data, metaRes] = await Promise.all([cache.match(SHARED_FILE), cache.match(SHARED_META)]);
    if (!data) return null;
    const meta = metaRes ? await metaRes.json().catch(() => ({})) : {};
    const blob = await data.blob();
    const file = new File([blob], meta.name || 'kontoauszug', { type: meta.type || blob.type || 'application/octet-stream' });
    await Promise.all([cache.delete(SHARED_FILE), cache.delete(SHARED_META)]);
    return file;
  } catch { return null; }
}

async function handleShareTarget() {
  const query = new URLSearchParams(location.search);
  if (!query.has('share-target')) return;
  const state = query.get('share-target');
  history.replaceState(null, '', location.pathname + location.hash);
  if (state === 'empty') { toast('Im Teilen-Vorgang war keine Datei', 'warn'); return; }
  if (state === 'toolarge') { toast('Die Datei ist zu groß (max. 25 MB)', 'bad'); return; }
  if (state === 'error') { toast('Die geteilte Datei konnte nicht gelesen werden', 'bad'); return; }
  const file = await takeSharedFile();
  if (!file) { toast('Geteilte Datei nicht gefunden', 'bad'); return; }
  go('import');
  if (!accounts().length) { toast('Lege zuerst ein Konto an und teile die Datei dann erneut', 'warn'); return; }
  await beginImport(file);
}

async function init() {
  const [state, prefs] = await Promise.all([kv.get('state'), kv.get('prefs')]);
  if (state) app.state = compact(normalizeState(state));
  if (prefs) Object.assign(app.prefs, prefs);
  applyTheme();
  routeFromHash();
  render();
  if (app.ui.openAdd) { app.ui.openAdd = false; openTx(); }
  await handleShareTarget();
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  await initSync();
  doSync();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            const t = document.createElement('button');
            t.className = 'toast update';
            t.textContent = 'Neue Version verfügbar – tippen zum Neuladen';
            t.onclick = () => location.reload();
            document.getElementById('toasts').appendChild(t);
          }
        });
      });
    }).catch(() => {});
  }
}

init();
