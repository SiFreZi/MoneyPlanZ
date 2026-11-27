import { parseMoney, isValidISO, hash53, toDays } from './util.js';
import { parseXml, all, first, path, child, text } from './xml.js';
import { live } from './model.js';
import { findPlanMatch, realizedKeys } from './engine.js';

// Every parser returns { format, iban, rows: [{ date, amount (cents), payee, purpose, ref }] }.

// ---------- format detection ----------

export function detectFormat(name, content) {
  const head = content.slice(0, 2000);
  if (/<\?xml|<Document[\s>]/i.test(head) && /camt\.05[234]|BkToCstmr/i.test(content.slice(0, 20000))) return 'camt';
  if (/^\s*:20:/m.test(head) && /:61:/.test(content)) return 'mt940';
  if (/\.(sta|mt940|940)$/i.test(name)) return 'mt940';
  return 'csv';
}

// ---------- dates ----------

export function parseDate(s) {
  s = String(s || '').trim();
  let m;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return valid(`${m[1]}-${m[2]}-${m[3]}`);
  if ((m = /^(\d{1,2})[./](\d{1,2})[./](\d{2,4})/.exec(s))) {
    let y = m[3];
    if (y.length === 2) y = (Number(y) < 80 ? '20' : '19') + y;
    return valid(`${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  }
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return valid(`${m[1]}-${m[2]}-${m[3]}`);
  return null;
}
const valid = (iso) => (isValidISO(iso) ? iso : null);

// ---------- CSV ----------

export function parseCsvText(textIn) {
  const src = textIn.replace(/^\uFEFF/, '');
  const sample = src.split(/\r?\n/).slice(0, 40).join('\n');
  const delim = [';', '\t', ','].map((d) => [d, countOutsideQuotes(sample, d)]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return { delim, rows: rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x)) };
}

function countOutsideQuotes(s, d) {
  let n = 0, q = false;
  for (const c of s) {
    if (c === '"') q = !q;
    else if (c === d && !q) n++;
  }
  return n;
}

const HEADER_HINT = /datum|date|buchung|betrag|amount|umsatz|valuta|wertstellung/i;

export function detectHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const r = rows[i];
    if (r.filter(Boolean).length < 3) continue;
    if (!r.some((c) => HEADER_HINT.test(c))) continue;
    const next = rows[i + 1];
    if (next && next.length >= r.length - 1 && next.some((c) => parseDate(c))) return i;
  }
  return 0;
}

const GUESS = [
  ['date', /^(buchungstag|buchungsdatum|buchung|datum|date|booking date|transaktionsdatum)$/i],
  ['date', /buchungs?tag|buchungsdatum|^datum|date/i],
  ['valuta', /valuta|wertstellung|value date/i],
  ['amount', /^(betrag|umsatz|amount|betrag \(€\)|betrag \(eur\)|betrag in eur|betrag \(euro\))$/i],
  ['amount', /^betrag|umsatz in|amount/i],
  ['debit', /^(soll|belastung|ausgang|debit|ausgabe)/i],
  ['credit', /^(haben|gutschrift|eingang|credit|einnahme)/i],
  ['sign', /^(soll\/haben|s\/h|kennzeichen|debit\/credit)$/i],
  ['payee', /zahlungsempf|empfänger|auftraggeber|begünstigter|beguenstigter|name zahlungsbeteiligter|^name$|payee|partner|gegenseite/i],
  ['purpose', /verwendungszweck|purpose|beschreibung|description|memo/i],
  ['text', /buchungstext|vorgang|umsatzart|transaktionstyp|type/i],
];

export function guessMapping(header) {
  const map = {};
  for (const [field, re] of GUESS) {
    if (map[field] !== undefined) continue;
    const idx = header.findIndex((h, i) => re.test(h) && !Object.values(map).includes(i));
    if (idx > -1) map[field] = idx;
  }
  if (map.date === undefined && map.valuta !== undefined) map.date = map.valuta;
  return map;
}

export const headerSignature = (header) => hash53(header.map((h) => h.toLowerCase()).join('|'));

export function csvToRows(rows, headerIdx, map) {
  const out = [];
  const errors = [];
  const get = (r, k) => (map[k] !== undefined && map[k] !== '' && map[k] > -1 ? (r[map[k]] ?? '') : '');
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const date = parseDate(get(r, 'date')) || parseDate(get(r, 'valuta'));
    let amount;
    if (map.amount !== undefined && map.amount > -1) amount = parseMoney(get(r, 'amount'));
    else {
      const d = parseMoney(get(r, 'debit')), c = parseMoney(get(r, 'credit'));
      amount = (Number.isFinite(c) ? Math.abs(c) : 0) - (Number.isFinite(d) ? Math.abs(d) : 0);
      if (!Number.isFinite(d) && !Number.isFinite(c)) amount = NaN;
    }
    const sign = get(r, 'sign').toUpperCase();
    if (Number.isFinite(amount) && /^(S|D|DBIT|SOLL)$/.test(sign)) amount = -Math.abs(amount);
    if (!date || !Number.isFinite(amount)) {
      if (r.some(Boolean)) errors.push(i + 1);
      continue;
    }
    const purpose = [get(r, 'purpose'), get(r, 'text')].filter(Boolean).join(' · ');
    out.push({ date, amount, payee: get(r, 'payee'), purpose });
  }
  return { rows: out, errors };
}

// ---------- CAMT.052/053/054 ----------

export function parseCamt(xml) {
  const doc = parseXml(xml);
  const iban = text(first(first(doc, 'Acct'), 'IBAN'));
  const rows = [];
  for (const e of all(doc, 'Ntry')) {
    const sts = text(child(e, 'Sts')) || text(path(e, 'Sts/Cd'));
    if (/PDNG|INFO/i.test(sts)) continue;
    const amtNode = child(e, 'Amt');
    const cents = Math.round(parseFloat(text(amtNode)) * 100);
    if (!Number.isFinite(cents)) continue;
    const credit = text(child(e, 'CdtDbtInd')) === 'CRDT';
    const rvsl = text(child(e, 'RvslInd')) === 'true';
    const amount = (credit !== rvsl ? 1 : -1) * Math.abs(cents);
    const bd = child(e, 'BookgDt') || child(e, 'ValDt');
    const date = parseDate(text(child(bd, 'Dt')) || text(child(bd, 'DtTm')));
    if (!date) continue;
    const tx = first(e, 'TxDtls');
    const party = first(tx, credit ? 'Dbtr' : 'Cdtr') || first(tx, credit ? 'UltmtDbtr' : 'UltmtCdtr');
    const payee = text(first(party, 'Nm'));
    const ustrd = all(tx, 'Ustrd').map(text).filter(Boolean).join(' ');
    const purpose = [ustrd || text(first(tx, 'AddtlTxInf')), text(child(e, 'AddtlNtryInf'))]
      .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · ');
    const ref = text(child(e, 'AcctSvcrRef')) || text(first(tx, 'EndToEndId'));
    rows.push({ date, amount, payee, purpose, ref: ref && ref !== 'NOTPROVIDED' ? ref : '' });
  }
  return { format: 'camt', iban, rows };
}

// ---------- MT940 ----------

export function parseMt940(src) {
  const lines = src.replace(/\r/g, '').split('\n');
  const fields = [];
  for (const line of lines) {
    const m = /^:(\d{2}[A-Z]?):(.*)$/.exec(line);
    if (m) fields.push({ tag: m[1], value: m[2] });
    else if (fields.length && line !== '-' && line.trim() !== '') fields[fields.length - 1].value += '\n' + line;
  }
  let account = '';
  const rows = [];
  let cur = null;
  for (const f of fields) {
    if (f.tag === '25') account = f.value.trim();
    if (f.tag === '61') {
      const m = /^(\d{2})(\d{2})(\d{2})(\d{4})?(R?[CD])([A-Z])?(\d+,\d{0,2})/.exec(f.value);
      if (!m) { cur = null; continue; }
      const y = (Number(m[1]) < 80 ? '20' : '19') + m[1];
      const date = valid(`${y}-${m[2]}-${m[3]}`);
      const cents = parseMoney(m[7]);
      const sign = m[5] === 'C' || m[5] === 'RD' ? 1 : -1;
      const refM = /\/\/(\S+)/.exec(f.value);
      cur = date ? { date, amount: sign * cents, payee: '', purpose: '', ref: refM ? refM[1] : '' } : null;
      if (cur) rows.push(cur);
    } else if (f.tag === '86' && cur) {
      const v = f.value.replace(/\n/g, '');
      if (/\?\d{2}/.test(v)) {
        const parts = {};
        for (const p of v.split('?').slice(1)) parts[p.slice(0, 2)] = (parts[p.slice(0, 2)] || '') + p.slice(2);
        const purpose = ['20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '60', '61', '62', '63']
          .map((k) => parts[k] || '').join('');
        cur.purpose = purpose.replace(/\s+/g, ' ').trim() || (parts['00'] || '').trim();
        cur.payee = ((parts['32'] || '') + (parts['33'] || '')).trim();
      } else {
        cur.purpose = v.trim();
      }
    }
  }
  const ibanM = /[A-Z]{2}\d{2}[A-Z0-9]{10,30}/.exec(account);
  return { format: 'mt940', iban: ibanM ? ibanM[0] : '', account, rows };
}

// ---------- rules ----------

export function ruleMatches(rule, textIn) {
  const m = (rule.match || '').trim();
  if (!m) return false;
  if (m.length > 2 && m.startsWith('/') && m.endsWith('/')) {
    try { return new RegExp(m.slice(1, -1), 'i').test(textIn); } catch { return false; }
  }
  return textIn.toLowerCase().includes(m.toLowerCase());
}

export function applyRules(state, row) {
  const hay = `${row.payee || ''} ${row.purpose || ''}`;
  const tags = new Set(row.tags || []);
  let payee = row.payee;
  for (const r of live(state, 'rules')) {
    if (r.accountId && r.accountId !== row.accountId) continue;
    if (!ruleMatches(r, hay)) continue;
    for (const t of r.tags || []) tags.add(t);
    if (r.payee) payee = r.payee;
  }
  return { ...row, tags: [...tags], payee };
}

// ---------- import preparation ----------

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9äöüß]/g, '');

export const hashesOf = (t) => t.importHashes || [];

// A manually entered (never imported) transaction that is very likely the same booking.
function findManualMatch(txs, row, used) {
  let best = null;
  for (const t of txs) {
    if (used.has(t.id) || t.kind === 'transfer' || hashesOf(t).length || t.accountId !== row.accountId) continue;
    if (t.amount !== row.amount) continue;
    const dd = Math.abs(toDays(t.date) - toDays(row.date));
    if (dd > 6) continue;
    if (!best || dd < best.dd) best = { t, dd };
  }
  return best?.t || null;
}

// The other side of an already booked transfer (e.g. importing the savings account after the giro account).
function findTransferSide(txs, row, used) {
  let best = null;
  for (const t of txs) {
    if (used.has(t.id) || t.kind !== 'transfer' || Math.abs(t.amount) !== Math.abs(row.amount)) continue;
    const side = row.amount > 0 ? t.toAccountId : t.accountId;
    if (side !== row.accountId) continue;
    if ((t.sides || []).includes(row.accountId)) continue;
    const dd = Math.abs(toDays(t.date) - toDays(row.date));
    if (dd > 5) continue;
    if (!best || dd < best.dd) best = { t, dd };
  }
  return best?.t || null;
}

// status: dup | manual | counter | plan | new; action: skip | link | plan | new
export function prepareImport(state, parsed, accountId) {
  const txs = live(state, 'transactions');
  const existing = new Set(txs.flatMap(hashesOf));
  const seen = new Map();
  const usedPlan = new Set();
  const usedTx = new Set();
  const realized = realizedKeys(state);
  return parsed.rows.map((r) => {
    const base = `${accountId}|${r.date}|${r.amount}|${r.ref ? 'ref:' + r.ref : norm(r.payee + r.purpose)}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const importHash = hash53(`${base}#${n}`);
    const row = applyRules(state, { ...r, accountId, importHash });
    if (existing.has(importHash)) return { ...row, status: 'dup', action: 'skip' };
    const manual = findManualMatch(txs, row, usedTx);
    if (manual) { usedTx.add(manual.id); return { ...row, status: 'manual', linkTx: manual, action: 'link' }; }
    const counter = findTransferSide(txs, row, usedTx);
    if (counter) { usedTx.add(counter.id); return { ...row, status: 'counter', linkTx: counter, action: 'link' }; }
    const match = findPlanMatch(state, row, usedPlan, realized);
    if (match) { usedPlan.add(match.key); return { ...row, status: 'plan', match, action: 'plan' }; }
    return { ...row, status: 'new', action: 'new' };
  });
}

// Applies prepared rows to the state through `upsert`; returns counts per action.
export function commitImport(state, rows, upsert) {
  const counts = { new: 0, plan: 0, link: 0, skip: 0 };
  for (const r of rows) {
    const a = r.action;
    counts[a] = (counts[a] || 0) + 1;
    if (a === 'skip') continue;
    if (a === 'link' && r.linkTx) {
      const t = state.transactions[r.linkTx.id];
      const patch = { id: t.id, importHashes: [...hashesOf(t), r.importHash] };
      if (t.kind === 'transfer') patch.sides = [...(t.sides || []), r.accountId];
      else {
        patch.date = r.date;
        if (!t.note && r.purpose) patch.note = r.purpose;
        if (r.tags?.length) patch.tags = [...new Set([...(t.tags || []), ...r.tags])];
      }
      upsert(state, 'transactions', patch);
      continue;
    }
    const base = { date: r.date, payee: r.payee || '', note: r.purpose || '', tags: r.tags || [], importHashes: [r.importHash], imported: true };
    if (a === 'plan' && r.match) {
      const o = r.match;
      if (o.kind === 'transfer') {
        upsert(state, 'transactions', { ...base, kind: 'transfer', amount: Math.abs(r.amount), accountId: o.accountId,
          toAccountId: o.toAccountId, sides: [r.accountId], planKey: o.key, tags: o.tags?.length ? o.tags : base.tags });
      } else {
        upsert(state, 'transactions', { ...base, kind: 'tx', amount: r.amount, accountId: r.accountId, planKey: o.key,
          tags: [...new Set([...(o.tags || []), ...base.tags])], payee: r.payee || o.payee || o.label });
      }
      continue;
    }
    upsert(state, 'transactions', { ...base, kind: 'tx', amount: r.amount, accountId: r.accountId });
  }
  return counts;
}
