import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, upsert, remove, live, merge, mergeImport, fingerprint, incomingStats } from '../site/js/model.js';
import {
  detectFormat, parseCsvText, detectHeader, guessMapping, csvToRows, parseCamt, parseMt940, prepareImport, commitImport, parseDate,
} from '../site/js/importers.js';
import { deriveKeys, encryptState, decryptEnvelope, newVaultId, normalizeVaultId } from '../site/js/crypto.js';
import { createHandler, memoryStore } from '../netlify/functions/sync/handler.mjs';
import { planned } from '../site/js/engine.js';

const SPARKASSE = `"Auftragskonto";"Buchungstag";"Valutadatum";"Buchungstext";"Verwendungszweck";"Beguenstigter/Zahlungspflichtiger";"Kontonummer/IBAN";"BIC (SWIFT-Code)";"Betrag";"Waehrung";"Info"
"DE11";"27.11.26";"27.11.26";"KARTENZAHLUNG";"REWE SAGT DANKE 1234";"REWE Markt GmbH";"DE22";"BIC";"-23,45";"EUR";"Umsatz gebucht"
"DE11";"25.11.26";"25.11.26";"GUTSCHRIFT";"Lohn 11/2026";"Arbeitgeber AG";"DE33";"BIC";"3.100,00";"EUR";"Umsatz gebucht"
"DE11";"01.11.26";"01.11.26";"DAUERAUFTRAG";"Miete November";"Vermieter";"DE44";"BIC";"-1.050,00";"EUR";"Umsatz gebucht"`;

const DKB = `"Kontonummer:";"DE12 3456";
"Kontostand vom 27.11.2026:";"1.234,56 EUR";

"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"
"26.11.26";"26.11.26";"Gebucht";"Ich";"Stadtwerke";"Strom Abschlag";"Ausgang";"DE55";"-85,00";"";"";""`;

const CAMT = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Acct><Id><IBAN>DE89370400440532013000</IBAN></Id></Acct>
<Ntry><Amt Ccy="EUR">23.45</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-11-27</Dt></BookgDt>
<AcctSvcrRef>REF1</AcctSvcrRef><NtryDtls><TxDtls><RltdPties><Cdtr><Nm>REWE &amp; Co</Nm></Cdtr></RltdPties>
<RmtInf><Ustrd>Einkauf</Ustrd><Ustrd>Filiale 12</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">3100.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><DtTm>2026-11-25T10:00:00</DtTm></BookgDt>
<NtryDtls><TxDtls><RltdPties><Dbtr><Pty><Nm>Arbeitgeber AG</Nm></Pty></Dbtr></RltdPties><RmtInf><Ustrd>Lohn</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
<Ntry><Amt Ccy="EUR">5.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><Sts>PDNG</Sts><BookgDt><Dt>2026-11-28</Dt></BookgDt></Ntry>
</Stmt></BkToCstmrStmt></Document>`;

const MT940 = `:20:STARTUMS
:25:12345678/0123456789
:28C:0
:60F:C261126EUR1000,00
:61:2611271127DR23,45NMSCNONREF
:86:106?00KARTENZAHLUNG?20REWE SAGT DANKE?2112345?32REWE MARKT?33GMBH
:61:2611251125CR3100,00NMSCNONREF//BANKREF9
:86:166?00GUTSCHRIFT?20Lohn 11/2026?32Arbeitgeber AG
:62F:C261127EUR4076,55
-`;

test('format detection', () => {
  assert.equal(detectFormat('a.csv', SPARKASSE), 'csv');
  assert.equal(detectFormat('a.xml', CAMT), 'camt');
  assert.equal(detectFormat('a.sta', MT940), 'mt940');
});

test('CSV with header on the first line (Sparkasse style)', () => {
  const { rows, delim } = parseCsvText(SPARKASSE);
  assert.equal(delim, ';');
  const h = detectHeader(rows);
  assert.equal(h, 0);
  const map = guessMapping(rows[h]);
  assert.equal(rows[h][map.date], 'Buchungstag');
  assert.equal(rows[h][map.amount], 'Betrag');
  assert.equal(rows[h][map.payee], 'Beguenstigter/Zahlungspflichtiger');
  assert.equal(rows[h][map.purpose], 'Verwendungszweck');
  const out = csvToRows(rows, h, map).rows;
  assert.deepEqual(out.map((r) => [r.date, r.amount]), [['2026-11-27', -2345], ['2026-11-25', 310000], ['2026-11-01', -105000]]);
  assert.equal(out[0].payee, 'REWE Markt GmbH');
});

test('CSV with preamble lines (DKB style)', () => {
  const { rows } = parseCsvText(DKB);
  const h = detectHeader(rows);
  assert.equal(rows[h][0], 'Buchungsdatum');
  const map = guessMapping(rows[h]);
  assert.equal(rows[h][map.amount], 'Betrag (€)');
  const out = csvToRows(rows, h, map).rows;
  assert.equal(out.length, 1);
  assert.equal(out[0].amount, -8500);
  assert.equal(out[0].date, '2026-11-26');
});

test('CAMT.053 entries, namespaces, entities and pending skip', () => {
  const p = parseCamt(CAMT);
  assert.equal(p.iban, 'DE89370400440532013000');
  assert.equal(p.rows.length, 2);
  assert.deepEqual(p.rows[0], { date: '2026-11-27', amount: -2345, payee: 'REWE & Co', purpose: 'Einkauf Filiale 12', ref: 'REF1' });
  assert.equal(p.rows[1].amount, 310000);
  assert.equal(p.rows[1].payee, 'Arbeitgeber AG');
  assert.equal(p.rows[1].date, '2026-11-25');
});

test('MT940 with structured :86: fields', () => {
  const p = parseMt940(MT940);
  assert.equal(p.rows.length, 2);
  assert.equal(p.rows[0].amount, -2345);
  assert.equal(p.rows[0].payee, 'REWE MARKTGMBH');
  assert.equal(p.rows[0].purpose, 'REWE SAGT DANKE12345');
  assert.equal(p.rows[1].amount, 310000);
  assert.equal(p.rows[1].ref, 'BANKREF9');
});

test('dates in bank formats', () => {
  assert.equal(parseDate('27.11.2026'), '2026-11-27');
  assert.equal(parseDate('1.2.26'), '2026-02-01');
  assert.equal(parseDate('2026-11-27T10:00'), '2026-11-27');
  assert.equal(parseDate('31.02.2026'), null);
});

test('import: rules, plan match, manual match, duplicates on re-import', () => {
  const s = emptyState();
  const giro = upsert(s, 'accounts', { name: 'Giro', opening: 0 });
  const miete = upsert(s, 'schedules', { name: 'Miete', kind: 'tx', amount: -105000, accountId: giro.id, start: '2026-10-01', freq: 'month', tags: ['wohnen'] });
  upsert(s, 'rules', { match: 'rewe', tags: ['lebensmittel'] });
  upsert(s, 'transactions', { date: '2026-11-24', amount: 310000, accountId: giro.id, kind: 'tx', payee: 'Gehalt (Handy)' });
  const { rows } = parseCsvText(SPARKASSE);
  const parsed = { rows: csvToRows(rows, 0, guessMapping(rows[0])).rows };
  const prep = prepareImport(s, parsed, giro.id);
  assert.deepEqual(prep.map((r) => r.status), ['new', 'manual', 'plan']);
  assert.deepEqual(prep[0].tags, ['lebensmittel']);
  assert.equal(prep[2].match.key, `s:${miete.id}@2026-11-01`);
  const counts = commitImport(s, prep, upsert);
  assert.deepEqual(counts, { new: 1, plan: 1, link: 1, skip: 0 });
  assert.equal(live(s, 'transactions').length, 3);
  assert.equal(planned(s, '2026-11-01', '2026-11-30').length, 0);
  const again = prepareImport(s, parsed, giro.id);
  assert.deepEqual(again.map((r) => r.status), ['dup', 'dup', 'dup']);
});

test('import: other side of a booked transfer is linked, not double counted', () => {
  const s = emptyState();
  const giro = upsert(s, 'accounts', { name: 'Giro', opening: 0 });
  const spar = upsert(s, 'accounts', { name: 'Spar', opening: 0 });
  upsert(s, 'transactions', { date: '2026-11-26', amount: 30000, kind: 'transfer', accountId: giro.id, toAccountId: spar.id, importHashes: ['x'], sides: [giro.id] });
  const prep = prepareImport(s, { rows: [{ date: '2026-11-27', amount: 30000, payee: 'Ich', purpose: 'Sparen' }] }, spar.id);
  assert.equal(prep[0].status, 'counter');
  commitImport(s, prep, upsert);
  assert.equal(live(s, 'transactions').length, 1);
});

test('backup import: missing records are added, newer ones win and are counted', () => {
  const local = emptyState();
  const acc = upsert(local, 'accounts', { name: 'Giro', opening: 0 });
  const keep = upsert(local, 'transactions', { date: '2026-11-28', amount: -100, accountId: acc.id, payee: 'lokal' });

  const file = emptyState();
  file.accounts[acc.id] = { ...local.accounts[acc.id] };
  file.transactions[keep.id] = { ...keep, payee: 'neu', updatedAt: keep.updatedAt + 5 };
  file.transactions['tx-von-server-a'] = {
    id: 'tx-von-server-a', date: '2026-11-28', amount: -900, accountId: acc.id, payee: 'von Server A', updatedAt: keep.updatedAt + 5,
  };

  const stats = incomingStats(local, file);
  assert.equal(stats.added.transactions, 1);
  assert.equal(stats.updated.transactions, 1);

  const merged = merge(local, file);
  assert.equal(live(merged, 'transactions').length, 2);
  assert.equal(merged.transactions[keep.id].payee, 'neu');

  // A stale copy of an existing record is neither counted nor applied.
  const stale = emptyState();
  stale.transactions[keep.id] = { ...keep, payee: 'veraltet', updatedAt: keep.updatedAt - 5 };
  assert.equal(incomingStats(local, stale).updated.transactions, 0);
  assert.equal(merge(local, stale).transactions[keep.id].payee, 'lokal');
});

test('import restores records that are only tombstones on this device', () => {
  const local = emptyState();
  const acc = upsert(local, 'accounts', { name: 'Bargeld', type: 'bar', opening: 0 });
  const tx = upsert(local, 'transactions', { date: '2026-11-28', amount: -2000, accountId: acc.id, payee: 'Lose Fischerball' });
  remove(local, 'transactions', tx.id);

  const file = emptyState();
  file.accounts[acc.id] = { ...acc };
  file.transactions[tx.id] = { ...tx };

  const stats = incomingStats(local, file);
  assert.equal(stats.restore.transactions, 1);
  assert.equal(stats.added.transactions, 0);

  // A plain merge keeps the tombstone, which is why a deleted booking never came back.
  assert.equal(live(merge(local, file), 'transactions').length, 0);
  assert.equal(live(mergeImport(local, file, false), 'transactions').length, 0);

  const restored = mergeImport(local, file);
  assert.equal(live(restored, 'transactions').length, 1);
  assert.ok(restored.transactions[tx.id].updatedAt > local.transactions[tx.id].updatedAt);
  // The fresh stamp means the tombstone also loses when the vault is merged in again.
  assert.equal(live(merge(local, restored), 'transactions').length, 1);
  assert.equal(live(merge(restored, local), 'transactions').length, 1);
});

test('vault ids are normalized', () => {
  const id = newVaultId();
  assert.match(id, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
  assert.equal(normalizeVaultId(id.toLowerCase().replace(/-/g, ' ')), id);
  assert.equal(normalizeVaultId('abc'), null);
});

test('encryption round trip; wrong passphrase and tampering fail', async () => {
  const vault = newVaultId();
  const keys = await deriveKeys(vault, 'korrekt pferd batterie', 1000);
  const state = emptyState();
  upsert(state, 'accounts', { name: 'Geheimkonto', opening: 123 });
  const env = await encryptState(keys, vault, state);
  assert.ok(!env.includes('Geheimkonto'));
  assert.equal(fingerprint(await decryptEnvelope(keys, env)), fingerprint(state));
  const wrong = await deriveKeys(vault, 'falsch', 1000);
  await assert.rejects(decryptEnvelope(wrong, env), /falsche Passphrase/);
  const e = JSON.parse(env);
  e.vault = newVaultId();
  await assert.rejects(decryptEnvelope(keys, JSON.stringify(e)), /Entschlüsselung/);
});

test('sync endpoint: auth, create-only, conditional update, conflict, delete', async () => {
  const store = memoryStore();
  const h = createHandler(() => store);
  const tok = 'a'.repeat(64);
  const req = (method, body, t = tok) => h(new Request('http://x/api/sync', {
    method, headers: t ? { Authorization: `Bearer ${t}` } : {}, body: body ? JSON.stringify(body) : undefined,
  }));
  assert.equal((await req('GET', null, null)).status, 401);
  assert.equal((await req('GET', null, 'probe')).status, 401);
  assert.equal((await req('GET')).status, 404);
  const data = '{"format":"finanzplan-vault"}';
  const c1 = await req('PUT', { base: null, data });
  assert.equal(c1.status, 200);
  const { etag } = await c1.json();
  assert.equal((await req('PUT', { base: null, data })).status, 409);
  const u = await req('PUT', { base: etag, data });
  assert.equal(u.status, 200);
  const stale = await req('PUT', { base: etag, data });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).etag, (await (await req('GET')).json()).etag);
  assert.equal((await req('PUT', { base: null, data: 'plain' })).status, 400);
  assert.ok([...store._data.keys()][0].startsWith('v1/') && ![...store._data.keys()][0].includes(tok));
  assert.equal((await req('DELETE')).status, 204);
  assert.equal((await req('GET')).status, 404);
});

test('two devices converge through the sync endpoint', async () => {
  const { syncWithServer } = await import('../site/js/sync.js');
  const store = memoryStore();
  const h = createHandler(() => store);
  globalThis.fetch = (url, init) => h(new Request(new URL(url, 'http://x/'), init));
  const vault = newVaultId();
  const keys = await deriveKeys(vault, 'pw', 1000);
  let a = emptyState(), b = emptyState();
  const acc = upsert(a, 'accounts', { name: 'Giro', opening: 0 });
  const ctx = (get, set) => ({ keys, vaultId: vault, getLocal: get, applyMerged: async (m) => set(merge(get(), m)) });
  await syncWithServer(ctx(() => a, (x) => (a = x)));
  await syncWithServer(ctx(() => b, (x) => (b = x)));
  assert.equal(b.accounts[acc.id].name, 'Giro');
  upsert(a, 'transactions', { date: '2026-11-27', amount: -350, accountId: acc.id, tags: ['kaffee'] });
  upsert(b, 'transactions', { date: '2026-11-27', amount: -1200, accountId: acc.id, tags: ['taschengeld'] });
  await syncWithServer(ctx(() => a, (x) => (a = x)));
  await syncWithServer(ctx(() => b, (x) => (b = x)));
  await syncWithServer(ctx(() => a, (x) => (a = x)));
  assert.equal(fingerprint(a), fingerprint(b));
  assert.equal(live(a, 'transactions').length, 2);
});
