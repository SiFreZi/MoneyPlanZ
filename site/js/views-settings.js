import {
  app, acts, forms, commit, render, openModal, closeModal, toast, confirmBox, formData, accountOptions, money, tagChips,
  accName, accounts, today, go, saveNow, savePrefs, applyTheme, downloadBlob, renderSyncBadge, APP_VERSION,
} from './ctx.js';
import { live, upsert, merge, mergeImport, normalizeState, emptyState, incomingStats, COLLECTIONS } from './model.js';
import { esc, fmtDate, fmtDateShort, parseTags } from './util.js';
import * as kv from './store.js';
import { newVaultId, normalizeVaultId, deriveKeys, encryptState, decryptEnvelope, readEnvelope } from './crypto.js';
import { probeServer, syncWithServer, fetchVault, deleteVault } from './sync.js';
import {
  detectFormat, parseCsvText, detectHeader, guessMapping, headerSignature, csvToRows, parseCamt, parseMt940,
  prepareImport, commitImport,
} from './importers.js';
import { demoState } from './demo.js';

// ---------- sync controller ----------

export async function initSync() {
  const cfg = await kv.get('sync');
  app.sync.cfg = cfg || null;
  if (cfg?.remember && cfg.key && cfg.token) app.sync.keys = { key: cfg.key, token: cfg.token, iterations: cfg.iterations };
  refreshStatus();
  app.sync.server = await probeServer();
  refreshStatus();
  render();
}

async function saveCfg() {
  const s = app.sync;
  if (!s.cfg) { await kv.del('sync'); return; }
  const c = { vaultId: s.cfg.vaultId, remember: !!s.cfg.remember, etag: s.cfg.etag || null, lastSync: s.cfg.lastSync || null };
  if (c.remember && s.keys) Object.assign(c, { key: s.keys.key, token: s.keys.token, iterations: s.keys.iterations });
  await kv.set('sync', c);
}

function refreshStatus() {
  const s = app.sync;
  if (s.busy) s.status = 'busy';
  else if (!s.cfg) s.status = 'off';
  else if (!s.keys) s.status = 'locked';
  else if (s.server === false) s.status = 'file';
  else if (!navigator.onLine) s.status = 'offline';
  else if (s.status !== 'error') s.status = s.cfg.lastSync ? 'ok' : 'off';
}
app.sync.refresh = refreshStatus;

let syncTimer = null;
export function scheduleSync() {
  const s = app.sync;
  if (!s.cfg || !s.keys || !s.server) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => doSync(), 2500);
}

export async function doSync({ manual } = {}) {
  const s = app.sync;
  if (!s.cfg) { if (manual) go('settings'); return; }
  if (!s.keys) { if (manual) openUnlock(); return; }
  if (s.server === null) s.server = await probeServer();
  if (!s.server) { if (manual) toast('Kein Sync-Server erreichbar – Datei-Sync verwenden', 'warn'); refreshStatus(); return; }
  if (!navigator.onLine) { s.status = 'offline'; render(); return; }
  if (s.busy) { s.again = true; return; }
  s.busy = true; s.status = 'busy'; renderBadgeOnly();
  try {
    const r = await syncWithServer({
      keys: s.keys, vaultId: s.cfg.vaultId, getLocal: () => app.state,
      applyMerged: async (m) => { app.state = merge(app.state, m); await saveNow(); render(); return app.state; },
    });
    s.cfg.etag = r.etag;
    s.cfg.lastSync = Date.now();
    s.status = 'ok';
    s.message = 'Zuletzt synchronisiert ' + new Date().toLocaleTimeString('de-DE');
    await saveCfg();
    if (manual) toast(r.uploaded ? 'Synchronisiert und hochgeladen' : 'Alles aktuell');
  } catch (e) {
    s.status = 'error';
    s.message = e.message;
    if (manual) toast(e.message, 'bad');
  } finally {
    s.busy = false;
    renderBadgeOnly();
    if (app.view === 'settings') render();
    if (s.again) { s.again = false; scheduleSync(); }
  }
}

function renderBadgeOnly() {
  refreshStatus();
  renderSyncBadge();
}

acts.syncNow = () => doSync({ manual: true });

// ---------- vault dialogs ----------

const pwField = (name, label, extra = '') => `<label class="field"><span>${label}</span><input type="password" name="${name}" autocomplete="new-password" minlength="10" required ${extra}></label>`;

function busy(form, on, text = 'Schlüssel wird berechnet …') {
  for (const b of form.querySelectorAll('button')) b.disabled = on;
  const m = form.querySelector('[data-msg]');
  if (m) m.textContent = on ? text : '';
}

acts.vaultNew = () => {
  const id = newVaultId();
  openModal(`<form data-form="vaultNew" autocomplete="off">
    <h2>Neuen Tresor anlegen</h2>
    <p>Deine Daten werden <b>auf diesem Gerät</b> mit einer Passphrase verschlüsselt. Der Server sieht nur unlesbare Daten.</p>
    <label class="field"><span>Tresor-ID (aufschreiben!)</span><input name="vaultId" value="${id}" readonly class="mono big-id"></label>
    ${pwField('pw', 'Passphrase (min. 10 Zeichen, besser ein Satz)', 'autofocus')}
    ${pwField('pw2', 'Passphrase wiederholen')}
    <label class="check"><input type="checkbox" name="remember" checked> auf diesem Gerät merken</label>
    <div class="alert warn small">Tresor-ID + Passphrase sind der einzige Schlüssel. Wer beides vergisst, kann die Daten auf dem Server nicht mehr lesen – auch nicht der Betreiber.</div>
    <div class="muted small" data-msg></div>
    <div class="actions"><span class="spacer"></span><button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Anlegen</button></div></form>`);
};

forms.vaultNew = async (f) => {
  const v = formData(f);
  if (v.pw !== v.pw2) return toast('Passphrasen stimmen nicht überein', 'warn');
  busy(f, true);
  try {
    const keys = await deriveKeys(v.vaultId, v.pw);
    app.sync.keys = keys;
    app.sync.cfg = { vaultId: v.vaultId, remember: v.remember };
    await saveCfg();
    closeModal();
    toast('Tresor angelegt');
    if (app.sync.server) await doSync({ manual: true });
    render();
  } finally { busy(f, false); }
};

acts.vaultConnect = () => {
  openModal(`<form data-form="vaultConnect" autocomplete="off">
    <h2>Mit Tresor verbinden</h2>
    <p>Gib die Tresor-ID und Passphrase eines anderen Geräts ein. Vorhandene Daten auf diesem Gerät werden mit dem Tresor zusammengeführt.</p>
    <label class="field"><span>Tresor-ID</span><input name="vaultId" class="mono big-id" placeholder="XXXX-XXXX-XXXX-XXXX" required autofocus autocapitalize="characters"></label>
    <label class="field"><span>Passphrase</span><input type="password" name="pw" autocomplete="current-password" required></label>
    <label class="check"><input type="checkbox" name="remember" checked> auf diesem Gerät merken</label>
    <div class="muted small" data-msg></div>
    <div class="actions"><span class="spacer"></span><button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Verbinden</button></div></form>`);
};

forms.vaultConnect = async (f) => {
  const v = formData(f);
  const id = normalizeVaultId(v.vaultId);
  if (!id) return toast('Tresor-ID ungültig (16 Zeichen)', 'warn');
  busy(f, true);
  try {
    const keys = await deriveKeys(id, v.pw);
    if (app.sync.server) {
      busy(f, true, 'Tresor wird geladen …');
      const remote = await fetchVault(keys);
      if (!remote) { toast('Kein Tresor mit dieser ID und Passphrase gefunden', 'bad'); return; }
      app.state = merge(app.state, remote);
      await saveNow();
    } else {
      toast('Kein Server – die Passphrase wird beim Einlesen einer Sync-Datei geprüft', 'warn');
    }
    app.sync.keys = keys;
    app.sync.cfg = { vaultId: id, remember: v.remember };
    await saveCfg();
    closeModal();
    render();
    toast('Verbunden');
    if (app.sync.server) doSync();
  } catch (e) {
    toast(e.message, 'bad');
  } finally { busy(f, false); }
};

export function openUnlock() {
  openModal(`<form data-form="vaultUnlock" autocomplete="off">
    <h2>Tresor entsperren</h2>
    <p class="mono">${esc(app.sync.cfg.vaultId)}</p>
    <label class="field"><span>Passphrase</span><input type="password" name="pw" autocomplete="current-password" required autofocus></label>
    <label class="check"><input type="checkbox" name="remember"${app.sync.cfg.remember ? ' checked' : ''}> auf diesem Gerät merken</label>
    <div class="muted small" data-msg></div>
    <div class="actions"><span class="spacer"></span><button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Entsperren</button></div></form>`);
}
acts.vaultUnlock = openUnlock;

forms.vaultUnlock = async (f) => {
  const v = formData(f);
  busy(f, true);
  try {
    const keys = await deriveKeys(app.sync.cfg.vaultId, v.pw);
    if (app.sync.server) {
      const remote = await fetchVault(keys);
      if (!remote) { toast('Passphrase falsch oder Tresor existiert nicht mehr', 'bad'); return; }
    }
    app.sync.keys = keys;
    app.sync.cfg.remember = v.remember;
    await saveCfg();
    closeModal();
    toast('Entsperrt');
    doSync();
  } catch (e) {
    toast(e.message, 'bad');
  } finally { busy(f, false); }
};

acts.vaultLock = async () => {
  app.sync.keys = null;
  if (app.sync.cfg) app.sync.cfg.remember = false;
  await saveCfg();
  refreshStatus();
  render();
  toast('Schlüssel von diesem Gerät entfernt');
};

acts.vaultForget = () => confirmBox('Dieses Gerät vom Tresor trennen? Die Daten bleiben lokal und im Tresor erhalten.', async () => {
  app.sync.cfg = null; app.sync.keys = null; app.sync.status = 'off';
  await saveCfg();
  render();
}, 'Trennen');

acts.vaultDelete = () => confirmBox('Tresor auf dem Server endgültig löschen? Lokale Daten bleiben erhalten, andere Geräte können nicht mehr synchronisieren.', async () => {
  try {
    await deleteVault(app.sync.keys);
    app.sync.cfg = null; app.sync.keys = null; app.sync.status = 'off';
    await saveCfg();
    toast('Tresor gelöscht');
  } catch (e) { toast(e.message, 'bad'); }
  render();
}, 'Endgültig löschen');

acts.copyVault = async () => {
  try { await navigator.clipboard.writeText(app.sync.cfg.vaultId); toast('Tresor-ID kopiert'); } catch { toast('Kopieren nicht möglich', 'warn'); }
};

// ---------- file sync & backup ----------

acts.fileSyncExport = async () => {
  const s = app.sync;
  if (!s.cfg) { toast('Zuerst einen Tresor anlegen – die Datei wird damit verschlüsselt', 'warn'); acts.vaultNew(); return; }
  if (!s.keys) { openUnlock(); return; }
  const text = await encryptState(s.keys, s.cfg.vaultId, app.state);
  const name = `moneyplanz-${today()}.fpvault`;
  const file = new File([text], name, { type: 'application/octet-stream' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'MoneyPlanZ Sync-Datei' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  downloadBlob(file, name);
};

async function readFileText(file) {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}

acts.fileSyncImport = async (d, el) => {
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  let env;
  try { env = readEnvelope(await readFileText(file)); } catch (e) { toast(e.message, 'bad'); return; }
  const s = app.sync;
  if (s.cfg?.vaultId === env.vault && s.keys) {
    // Connected to this vault already: the file needs no passphrase.
    try {
      openImportChoice({ st: normalizeState(await decryptEnvelope(s.keys, env)), label: `Sync-Datei · Tresor ${env.vault}`, noun: 'Sync-Datei' });
    } catch (e) { toast(e.message, 'bad'); }
    return;
  }
  app.ui.pendingEnv = env;
  openModal(`<form data-form="vaultFile" autocomplete="off"><h2>Sync-Datei entschlüsseln</h2>
    <p>Tresor <span class="mono">${esc(env.vault)}</span></p>
    <label class="field"><span>Passphrase</span><input type="password" name="pw" required autofocus></label>
    ${!s.cfg ? '<label class="check"><input type="checkbox" name="adopt" checked> dieses Gerät mit dem Tresor verbinden (Passphrase merken)</label>' : ''}
    <div class="muted small" data-msg></div>
    <div class="actions"><span class="spacer"></span><button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Weiter</button></div></form>`);
};

forms.vaultFile = async (f) => {
  const v = formData(f);
  const env = app.ui.pendingEnv;
  app.ui.pendingEnv = null;
  if (!env) { closeModal(); return; }
  busy(f, true);
  try {
    const keys = await deriveKeys(env.vault, v.pw, env.kdf?.iterations);
    const st = normalizeState(await decryptEnvelope(keys, env));
    openImportChoice({
      st,
      label: `Sync-Datei · Tresor ${env.vault}`,
      noun: 'Sync-Datei',
      onApply: v.adopt ? async () => {
        app.sync.keys = keys;
        app.sync.cfg = { vaultId: env.vault, remember: true };
        await saveCfg();
        render();
      } : null,
    });
  } catch (e) {
    toast(e.message, 'bad');
  } finally { busy(f, false); }
};

function downloadBackup() {
  // exportedAt is ignored by normalizeState/merge; it only tells the other device how old the file is.
  const data = { ...app.state, exportedAt: new Date().toISOString() };
  downloadBlob(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }), `moneyplanz-backup-${today()}.json`);
}

acts.backupExport = () => {
  downloadBackup();
  toast('Achtung: Die Sicherung ist unverschlüsselt', 'warn');
};

function syncAfterImport() {
  if (app.sync.cfg && app.sync.keys && app.sync.server) return doSync();
  return null;
}

const backupDate = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(iso || '') ? fmtDate(iso.slice(0, 10)) : null);
const countTx = (n) => `${n} ${n === 1 ? 'Buchung' : 'Buchungen'}`;

acts.backupImport = async (d, el) => {
  const file = el.files?.[0];
  el.value = '';
  if (!file) return;
  let obj;
  try {
    obj = JSON.parse(await readFileText(file));
  } catch {
    toast('Datei ist kein gültiges JSON', 'bad');
    return;
  }
  if (!obj || obj.format !== 'finanzplan') { toast('Keine MoneyPlanZ-Sicherung', 'bad'); return; }
  openImportChoice({ st: normalizeState(obj), label: file.name, date: backupDate(obj.exportedAt) });
};

// One dialog for both import paths (JSON backup and encrypted sync file): they carry the
// same state, so they ask the same question – merge or replace, and back up first.
function openImportChoice({ st, label, date, noun = 'Sicherung', onApply = null }) {
  app.ui.pendingImport = { st, date, noun, onApply };
  const { added, updated, restore } = incomingStats(app.state, st);
  const restoreTotal = COLLECTIONS.reduce((n, c) => n + restore[c], 0);
  const joinDe = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} und ${a.at(-1)}` : a[0]);
  const parts = [
    added.transactions ? `${countTx(added.transactions)}, die hier fehlen` : '',
    updated.transactions ? `${countTx(updated.transactions)}, die neuer ${updated.transactions === 1 ? 'ist' : 'sind'} als der lokale Stand` : '',
    restore.transactions ? `${countTx(restore.transactions)}, die hier als gelöscht markiert ${restore.transactions === 1 ? 'ist' : 'sind'}` : '',
  ].filter(Boolean);
  const summary = parts.length
    ? `Die Datei enthält ${joinDe(parts)}.`
    : 'Die Datei ist nicht neuer als der lokale Stand dieses Geräts.';
  openModal(`<form data-form="importChoice" autocomplete="off">
    <h2>Daten einlesen</h2>
    <p class="mono small">${esc(label)}${date ? ' · Stand ' + date : ''}</p>
    <p>${summary}</p>
    <label class="check"><input type="radio" name="mode" value="merge" checked> <b>Zusammenführen</b> – nichts wird überschrieben, nur Fehlendes und Neueres kommt dazu</label>
    <label class="check"><input type="radio" name="mode" value="replace"> <b>Überschreiben</b> – der Stand dieses Geräts wird vollständig durch die Datei ersetzt</label>
    ${restoreTotal ? `<label class="check"><input type="checkbox" name="restore" checked> hier gelöschte Einträge aus der Datei wiederherstellen (${countTx(restore.transactions)}${restoreTotal > restore.transactions ? ' und weitere' : ''})</label>` : ''}
    <label class="check"><input type="checkbox" name="backup" checked> vorher eine JSON-Sicherung des aktuellen Stands anlegen</label>
    <div class="alert warn small">Überschreiben gilt nur für dieses Gerät: beim nächsten Server-Sync kommen Daten aus dem Tresor wieder dazu.</div>
    <div class="actions"><span class="spacer"></span><button type="button" class="btn" data-act="closeModal">Abbrechen</button>
      <button type="submit" class="btn primary">Einlesen</button></div></form>`);
}

forms.importChoice = async (f) => {
  const v = formData(f);
  const pending = app.ui.pendingImport;
  app.ui.pendingImport = null;
  if (!pending) { closeModal(); return; }
  if (v.backup) downloadBackup();
  const { added, updated, restore } = incomingStats(app.state, pending.st);
  const back = v.restore ? restore.transactions : 0;
  const tx = v.mode === 'replace'
    ? live(pending.st, 'transactions').length
    : added.transactions + updated.transactions + back;
  commit((s) => {
    if (v.mode === 'replace') {
      for (const c of COLLECTIONS) s[c] = pending.st[c];
      return;
    }
    const m = mergeImport(s, pending.st, !!v.restore);
    for (const c of COLLECTIONS) s[c] = m[c];
  });
  closeModal();
  const from = pending.date ? ` vom ${pending.date}` : '';
  if (v.mode === 'replace') toast(`Stand${from} übernommen: ${countTx(tx)}`, tx ? '' : 'warn');
  else if (tx) {
    const parts = [];
    if (added.transactions) parts.push(`${countTx(added.transactions)} neu`);
    if (updated.transactions) parts.push(`${countTx(updated.transactions)} aktualisiert`);
    if (back) parts.push(`${countTx(back)} wiederhergestellt`);
    toast(`${pending.noun}${from} eingelesen: ${parts.join(', ')}`);
  } else toast(`Keine neueren Daten in der ${pending.noun}${from}`, 'warn');
  if (tx) {
    // Show the merged state unfiltered – the list defaults to the current month.
    app.ui.txf = { q: '', account: '', tag: '', month: '', type: '' };
    go('tx');
  }
  await pending.onApply?.();
  await syncAfterImport();
  if (app.sync.status === 'error') toast(app.sync.message, 'bad');
};

acts.loadDemo = () => {
  const apply = () => { commit((s) => { const m = merge(s, demoState(today())); for (const c of COLLECTIONS) s[c] = m[c]; }); go('home'); toast('Beispieldaten geladen'); };
  if (live(app.state, 'accounts').length) confirmBox('Beispieldaten zu deinen Daten hinzufügen?', apply, 'Hinzufügen');
  else apply();
};

acts.wipeLocal = () => confirmBox('Alle Daten auf diesem Gerät löschen? Ein verbundener Tresor auf dem Server bleibt erhalten.', async () => {
  app.state = emptyState();
  await saveNow();
  app.sync.cfg = null; app.sync.keys = null;
  await saveCfg();
  go('home');
  toast('Lokale Daten gelöscht');
}, 'Alles löschen');

// ---------- settings view ----------

const THEMES = [['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']];

acts.setTheme = (d) => {
  app.prefs.theme = d.theme;
  savePrefs();
  applyTheme();
  render();
};

app.views.settings = {
  render() {
    const s = app.sync;
    const theme = app.prefs.theme || 'auto';
    const server = s.server === null ? '<span class="muted">wird geprüft …</span>'
      : s.server ? '<b class="ok">verfügbar</b>' : '<b class="warn">nicht verfügbar</b> – nur Datei-Sync (bei reinem Static-Hosting)';
    const rules = live(app.state, 'rules');
    const counts = COLLECTIONS.map((c) => [c, live(app.state, c).length]);
    return `<div class="toolbar"><h2 class="grow">Sync & Einstellungen</h2><span class="badge">v${APP_VERSION}</span></div>
    <section class="card"><h3>🎨 Darstellung</h3>
      <p class="muted small">Automatisch folgt der Einstellung des Systems. Die Wahl wird nur auf diesem Gerät gespeichert.</p>
      <div class="seg">${THEMES.map(([k, l]) => `<button type="button" class="${theme === k ? 'on' : ''}" data-act="setTheme" data-theme="${k}">${l}</button>`).join('')}</div>
    </section>
    <section class="card"><h3>🔐 Verschlüsselter Sync</h3>
      <p>Server-Sync: ${server}</p>
      ${!s.cfg ? `<p>Noch kein Tresor. Lege auf dem ersten Gerät einen an und verbinde danach die anderen Geräte mit Tresor-ID + Passphrase.</p>
        <div class="actions wrap"><button class="btn primary" data-act="vaultNew">Neuen Tresor anlegen</button><button class="btn" data-act="vaultConnect">Mit Tresor verbinden</button></div>`
      : `<div class="stats"><div><span>Tresor-ID</span><b class="mono">${esc(s.cfg.vaultId)}</b> <button class="btn small ghost" data-act="copyVault">kopieren</button></div>
          <div><span>Status</span>${s.keys ? (s.cfg.remember ? 'entsperrt, gemerkt' : 'entsperrt bis zum Schließen') : '<b class="warn">gesperrt</b>'}</div>
          <div><span>Letzter Sync</span>${s.cfg.lastSync ? new Date(s.cfg.lastSync).toLocaleString('de-DE') : '–'}</div>
          ${s.status === 'error' ? `<div><span>Fehler</span><b class="bad">${esc(s.message)}</b></div>` : ''}</div>
        <div class="actions wrap">
          ${s.keys ? `${s.server ? '<button class="btn primary" data-act="syncNow">Jetzt synchronisieren</button>' : ''}<button class="btn" data-act="vaultLock">Passphrase vergessen</button>` : '<button class="btn primary" data-act="vaultUnlock">Entsperren</button>'}
          <button class="btn" data-act="vaultForget">Gerät trennen</button>
          ${s.keys && s.server ? '<button class="btn danger ghost" data-act="vaultDelete">Tresor auf Server löschen</button>' : ''}
        </div>
        <p class="muted small">Weiteres Gerät: diese Seite öffnen → Einstellungen → „Mit Tresor verbinden“ → Tresor-ID und Passphrase eingeben.</p>`}
    </section>
    <section class="card"><h3>📄 Datei-Sync (ohne Server)</h3>
      <p class="muted">Erstellt eine mit dem Tresor verschlüsselte Datei, die du z. B. per Messenger oder Cloud-Ordner aufs andere Gerät bringst und dort einliest. Inhaltlich ist das derselbe Stand wie im Tresor auf dem Server – nur ohne Server. Beim Einlesen fragt die App wie bei der JSON-Sicherung, ob zusammengeführt oder überschrieben werden soll.</p>
      <div class="actions wrap"><button class="btn" data-act="fileSyncExport">Sync-Datei erstellen / teilen</button>
        <label class="btn">Sync-Datei einlesen<input type="file" accept=".fpvault,.json,application/octet-stream" hidden data-change="fileSyncImport"></label></div>
    </section>
    <section class="card"><div class="card-head"><h3>🏷️ Import-Regeln</h3><button class="btn small" data-act="newRule">+ Regel</button></div>
      <p class="muted small">Setzen beim Import automatisch Tags, z. B. „REWE“ → #lebensmittel.</p>
      <ul class="list">${rules.map((r) => `<li class="item" data-act="editRule" data-id="${r.id}"><div class="main"><div class="title mono">${esc(r.match)}</div>
        <div class="sub">→ ${tagChips(r.tags)}${r.payee ? ' · Empfänger „' + esc(r.payee) + '“' : ''}${r.accountId ? ' · nur ' + accName(r.accountId) : ''}</div></div></li>`).join('') || '<li class="muted">Keine Regeln.</li>'}</ul>
    </section>
    <section class="card"><h3>💾 Sicherung</h3>
      <div class="actions wrap"><button class="btn" data-act="backupExport">JSON-Sicherung exportieren (unverschlüsselt)</button>
        <label class="btn">JSON-Sicherung einlesen<input type="file" accept=".json,application/json" hidden data-change="backupImport"></label></div>
      <p class="muted small">Vor dem Einlesen fragt die App, ob <b>zusammengeführt</b> (nichts wird überschrieben,
        nur Fehlendes und Neueres kommt dazu) oder <b>überschrieben</b> werden soll – und ob vorher automatisch eine
        Sicherung des aktuellen Stands angelegt wird. Danach zeigt sie, wie viele Buchungen dazugekommen sind.</p>
    </section>
    <section class="card"><h3>🧪 Daten</h3>
      <p class="muted small">${counts.map(([c, n]) => `${c}: ${n}`).join(' · ')}</p>
      <div class="actions wrap"><button class="btn" data-act="loadDemo">Beispieldaten laden</button><button class="btn danger ghost" data-act="wipeLocal">Alle lokalen Daten löschen</button></div>
      <p class="muted small">Version ${APP_VERSION} · Daten liegen im Browser dieses Geräts (IndexedDB).</p>
    </section>`;
  },
};

// ---------- import wizard ----------

const FIELDS = [
  ['date', 'Buchungsdatum *'], ['valuta', 'Wertstellung'], ['amount', 'Betrag (mit Vorzeichen)'], ['debit', 'Soll / Ausgang'],
  ['credit', 'Haben / Eingang'], ['sign', 'Soll/Haben-Kennzeichen'], ['payee', 'Empfänger / Auftraggeber'], ['purpose', 'Verwendungszweck'], ['text', 'Buchungstext'],
];
const STATUS = {
  new: 'neu', dup: 'schon importiert', manual: 'schon erfasst', counter: 'Gegenbuchung einer Umbuchung', plan: 'geplante Buchung',
};

app.views.import = {
  render() {
    const imp = app.ui.imp || { step: 'file' };
    if (!accounts().length) return '<section class="card"><p>Lege zuerst ein Konto an.</p><button class="btn primary" data-act="newAccount">Konto anlegen</button></section>';
    if (imp.step === 'file') {
      return `<h2>Kontoauszug importieren</h2><section class="card">
        <p>Unterstützt: <b>CSV</b> (alle Banken, Spalten werden zugeordnet und gemerkt), <b>CAMT.052/053</b> (XML) und <b>MT940</b> (.sta).</p>
        <label class="field"><span>In Konto</span><select data-change="impAccount">${accountOptions(imp.accountId || app.prefs.lastAccountId)}</select></label>
        <label class="btn primary">Datei wählen …<input type="file" accept=".csv,.txt,.xml,.sta,.mt940,.940" hidden data-change="impFile"></label>
        <p class="muted small">Die Datei wird nur in diesem Browser gelesen. Doppelte Zeilen werden erkannt, Handy-Einträge und geplante Buchungen automatisch zugeordnet.</p>
        <p class="muted small">Tipp (Android): In der Banking-App „Teilen“ wählen und MoneyPlanZ als Ziel – der Import startet dann direkt.</p>
      </section>`;
    }
    if (imp.step === 'map') {
      const header = imp.csv.rows[imp.csv.headerIdx] || [];
      const { rows, errors } = csvToRows(imp.csv.rows, imp.csv.headerIdx, imp.csv.map);
      const sel = (field) => `<select data-change="impMap" data-field="${field}"><option value="-1">–</option>${header.map((h, i) => `<option value="${i}"${imp.csv.map[field] === i ? ' selected' : ''}>${esc(h || 'Spalte ' + (i + 1))}</option>`).join('')}</select>`;
      return `<h2>Spalten zuordnen</h2><section class="card">
        <p class="muted">${esc(imp.fileName)} · Trennzeichen „${imp.csv.delim === '\t' ? 'Tab' : esc(imp.csv.delim)}“ · ${imp.csv.rows.length} Zeilen${imp.profile ? ' · <b>gespeicherte Zuordnung verwendet</b>' : ''}</p>
        <label class="field"><span>Kopfzeile</span><select data-change="impHeader">${imp.csv.rows.slice(0, 30).map((r, i) => `<option value="${i}"${i === imp.csv.headerIdx ? ' selected' : ''}>${i + 1}: ${esc(r.join(' | ').slice(0, 90))}</option>`).join('')}</select></label>
        <div class="grid2">${FIELDS.map(([f, l]) => `<label class="field"><span>${l}</span>${sel(f)}</label>`).join('')}</div>
        <p class="muted small">Entweder „Betrag“ oder „Soll“/„Haben“ zuordnen.</p>
      </section>
      <section class="card"><h3>Vorschau</h3><p class="muted small">${rows.length} erkannte Buchungen${errors.length ? ` · ${errors.length} Zeilen ohne Datum/Betrag übersprungen` : ''}</p>
        <div class="table-wrap"><table class="table"><thead><tr><th>Datum</th><th>Empfänger</th><th>Zweck</th><th class="r">Betrag</th></tr></thead>
        <tbody>${rows.slice(0, 8).map((r) => `<tr><td>${fmtDateShort(r.date)}</td><td>${esc(r.payee)}</td><td>${esc(r.purpose.slice(0, 60))}</td><td class="r">${money(r.amount)}</td></tr>`).join('')}</tbody></table></div>
        <div class="actions"><button class="btn" data-act="impReset">Abbrechen</button><span class="spacer"></span><button class="btn primary" data-act="impMapDone"${rows.length ? '' : ' disabled'}>Weiter</button></div></section>`;
    }
    const rows = imp.prepared;
    const n = (a) => rows.filter((r) => r.action === a).length;
    const range = rows.length ? `${fmtDate(rows.reduce((m, r) => (r.date < m ? r.date : m), rows[0].date))} – ${fmtDate(rows.reduce((m, r) => (r.date > m ? r.date : m), rows[0].date))}` : '';
    return `<h2>Import prüfen</h2><section class="card">
      <p class="muted">${esc(imp.fileName)} · ${imp.format.toUpperCase()} · ${rows.length} Buchungen · ${range}${imp.iban ? ' · IBAN ' + esc(imp.iban) : ''}</p>
      <label class="field"><span>In Konto</span><select data-change="impAccountPrep">${accountOptions(imp.accountId)}</select></label>
      <div class="sumline"><span>neu: ${n('new')}</span><span>geplant zugeordnet: ${n('plan')}</span><span>verknüpft: ${n('link')}</span><span>übersprungen: ${n('skip')}</span></div>
      <div class="table-wrap"><table class="table import"><thead><tr><th>Aktion</th><th>Datum</th><th>Empfänger / Zweck</th><th>Tags</th><th class="r">Betrag</th></tr></thead>
      <tbody>${rows.map((r, i) => {
        const opts = [['new', 'neu anlegen'], ['skip', 'überspringen']];
        if (r.linkTx) opts.splice(1, 0, ['link', 'verknüpfen']);
        if (r.match) opts.splice(1, 0, ['plan', 'als geplant buchen']);
        const info = r.status === 'plan' ? `→ ${esc(r.match.label)} (${fmtDateShort(r.match.date)})`
          : r.linkTx ? `→ ${esc(r.linkTx.payee || 'Buchung')} (${fmtDateShort(r.linkTx.date)})` : '';
        return `<tr class="st-${r.status}${r.action === 'skip' ? ' skip' : ''}"><td><select data-change="impAction" data-i="${i}">${opts.map(([v, l]) => `<option value="${v}"${v === r.action ? ' selected' : ''}>${l}</option>`).join('')}</select>
          <div class="small muted">${STATUS[r.status]} ${info}</div></td>
          <td>${fmtDateShort(r.date)}</td><td><b>${esc(r.payee)}</b><div class="small muted">${esc((r.purpose || '').slice(0, 90))}</div></td>
          <td><input class="tags-in" value="${esc((r.tags || []).join(', '))}" data-change="impTags" data-i="${i}"></td>
          <td class="r">${money(r.amount)}</td></tr>`;
      }).join('')}</tbody></table></div>
      <div class="actions"><button class="btn" data-act="impReset">Abbrechen</button><span class="spacer"></span>
        <button class="btn primary" data-act="impCommit">${n('new') + n('plan') + n('link')} übernehmen</button></div></section>`;
  },
};

acts.impAccount = (d, el) => { app.ui.imp = { ...(app.ui.imp || { step: 'file' }), accountId: el.value }; };
acts.impReset = () => { app.ui.imp = null; render(); };

export async function beginImport(file) {
  if (!accounts().length) { toast('Lege zuerst ein Konto an', 'warn'); return false; }
  const text = await readFileText(file);
  const accountId = app.ui.imp?.accountId || app.prefs.lastAccountId || accounts()[0].id;
  const format = detectFormat(file.name, text);
  const imp = { fileName: file.name, format, accountId };
  try {
    if (format === 'csv') {
      const csv = parseCsvText(text);
      csv.headerIdx = detectHeader(csv.rows);
      const sig = headerSignature(csv.rows[csv.headerIdx] || []);
      const profile = live(app.state, 'profiles').find((p) => p.signature === sig);
      csv.map = profile ? { ...profile.map } : guessMapping(csv.rows[csv.headerIdx] || []);
      Object.assign(imp, { step: 'map', csv, profile: !!profile });
    } else {
      const parsed = format === 'camt' ? parseCamt(text) : parseMt940(text);
      if (!parsed.rows.length) throw new Error('Keine Buchungen in der Datei gefunden');
      const byIban = parsed.iban && accounts().find((a) => a.iban && a.iban === parsed.iban);
      if (byIban) imp.accountId = byIban.id;
      Object.assign(imp, { step: 'preview', parsed, iban: parsed.iban });
      imp.prepared = prepareImport(app.state, parsed, imp.accountId);
    }
    app.ui.imp = imp;
    render();
    return true;
  } catch (e) { toast(e.message, 'bad'); return false; }
}

acts.impFile = async (d, el) => {
  const file = el.files?.[0];
  el.value = '';
  if (file) await beginImport(file);
};

acts.impHeader = (d, el) => {
  const imp = app.ui.imp;
  imp.csv.headerIdx = Number(el.value);
  imp.csv.map = guessMapping(imp.csv.rows[imp.csv.headerIdx] || []);
  render();
};
acts.impMap = (d, el) => {
  const v = Number(el.value);
  if (v < 0) delete app.ui.imp.csv.map[d.field]; else app.ui.imp.csv.map[d.field] = v;
  render();
};
acts.impMapDone = () => {
  const imp = app.ui.imp;
  const header = imp.csv.rows[imp.csv.headerIdx] || [];
  const sig = headerSignature(header);
  const existing = live(app.state, 'profiles').find((p) => p.signature === sig);
  commit((s) => upsert(s, 'profiles', { id: existing?.id, signature: sig, map: imp.csv.map, name: imp.fileName }));
  imp.parsed = { rows: csvToRows(imp.csv.rows, imp.csv.headerIdx, imp.csv.map).rows };
  imp.prepared = prepareImport(app.state, imp.parsed, imp.accountId);
  imp.step = 'preview';
  render();
};
acts.impAccountPrep = (d, el) => {
  const imp = app.ui.imp;
  imp.accountId = el.value;
  imp.prepared = prepareImport(app.state, imp.parsed, imp.accountId);
  render();
};
acts.impAction = (d, el) => { app.ui.imp.prepared[Number(d.i)].action = el.value; render(); };
acts.impTags = (d, el) => { app.ui.imp.prepared[Number(d.i)].tags = parseTags(el.value); };
acts.impCommit = () => {
  const imp = app.ui.imp;
  const counts = commit((s) => commitImport(s, imp.prepared, upsert));
  app.prefs.lastAccountId = imp.accountId;
  app.ui.imp = null;
  app.ui.txf = { q: '', account: imp.accountId, tag: '', month: '', type: '' };
  go('tx');
  toast(`Importiert: ${counts.new} neu, ${counts.plan} geplant, ${counts.link} verknüpft`);
};
