// Dates are ISO strings 'YYYY-MM-DD'; arithmetic runs in UTC to avoid DST drift.
// Money is stored as integer cents.

const DAY = 86400000;

export function toDays(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

export function fromDays(n) {
  const dt = new Date(n * DAY);
  return dt.toISOString().slice(0, 10);
}

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(iso, n) {
  return fromDays(toDays(iso) + n);
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// Keeps the anchor day of month; clamps to the last day (31 Jan + 1 month = 28/29 Feb).
export function addMonths(iso, n, anchorDay) {
  const [y, m, d] = iso.split('-').map(Number);
  const day = anchorDay || d;
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12 + 1;
  const nd = Math.min(day, daysInMonth(ny, nm));
  return `${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

export function diffDays(a, b) {
  return toDays(b) - toDays(a);
}

export function monthsBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am) + (bd >= ad ? 0 : -1);
}

export function weekday(iso) {
  // 1 = Monday ... 7 = Sunday
  const wd = new Date(toDays(iso) * DAY).getUTCDay();
  return wd === 0 ? 7 : wd;
}

export function isValidISO(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  return fromDays(toDays(s)) === s;
}

const DATE_FMT = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const DATE_SHORT = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
const MONTH_FMT = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const WD_FMT = new Intl.DateTimeFormat('de-DE', { weekday: 'short', timeZone: 'UTC' });

export function fmtDate(iso) { return iso ? DATE_FMT.format(new Date(toDays(iso) * DAY)) : ''; }
export function fmtDateShort(iso) { return iso ? DATE_SHORT.format(new Date(toDays(iso) * DAY)) : ''; }
export function fmtMonth(iso) { return MONTH_FMT.format(new Date(toDays(iso) * DAY)); }
export function fmtWeekday(iso) { return WD_FMT.format(new Date(toDays(iso) * DAY)); }

const MONEY = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const MONEY0 = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

export function fmtMoney(cents, round) {
  return (round ? MONEY0 : MONEY).format((cents || 0) / 100);
}

// Accepts "12,50", "12.50", "1.234,56", "1,234.56", "-5", "+3,2".
export function parseMoney(input) {
  if (typeof input === 'number') return Math.round(input * 100);
  let s = String(input || '').trim().replace(/[€\s\u00a0]/g, '').replace(/EUR/i, '');
  if (!s) return NaN;
  let sign = 1;
  if (/^[-−]/.test(s)) { sign = -1; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  if (/[-−]$/.test(s)) { sign = -1; s = s.slice(0, -1); }
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (lastComma > -1) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > -1 && /^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  if (!/^\d*\.?\d*$/.test(s) || s === '.') return NaN;
  return sign * Math.round(parseFloat(s) * 100);
}

export function centsToInput(cents) {
  return ((cents || 0) / 100).toFixed(2).replace('.', ',');
}

export function uid() {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 16);
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function normTag(t) {
  return String(t || '').trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');
}

export function parseTags(s) {
  return [...new Set(String(s || '').split(/[,;\s]+/).map(normTag).filter(Boolean))];
}

export function activeTagToken(value, caret = value.length) {
  let start = caret, end = caret;
  while (start > 0 && !/[,;\s]/.test(value[start - 1])) start--;
  while (end < value.length && !/[,;\s]/.test(value[end])) end++;
  return { start, end, query: normTag(value.slice(start, caret)) };
}

// Replaces the token at [start, end) with a chosen tag and leaves the caret right after it.
// At the end of the field a separator is added so the next tag can be typed immediately.
export function insertTagToken(value, start, end, tag) {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const sep = !after || !/^[\s,;]/.test(after) ? ', ' : '';
  const insert = tag + sep;
  return { value: before + insert + after, caret: before.length + insert.length };
}

export function rankTags(tags, query) {
  query = normTag(query);
  const compare = (a, b) => b.adjacent - a.adjacent ||
    a.indices.reduce((order, pos, i) => order || pos - b.indices[i], 0);
  return tags.map((tag) => {
    const text = tag.toLowerCase();
    let matches = [];
    for (let q = 0; q < query.length; q++) {
      const next = [];
      for (let i = 0; i < text.length; i++) {
        if (text[i] !== query[q]) continue;
        if (!q) next.push({ adjacent: 0, indices: [i] });
        else {
          let best;
          for (const prev of matches) {
            const last = prev.indices.at(-1);
            if (last >= i) continue;
            const candidate = { adjacent: prev.adjacent + (last + 1 === i ? 1 : 0), indices: [...prev.indices, i] };
            if (!best || compare(candidate, best) < 0) best = candidate;
          }
          if (best) next.push(best);
        }
      }
      matches = next;
    }
    // Keep the best alignment per ending position, not a greedy first-letter match.
    const best = matches.sort(compare)[0];
    return { tag, indices: best?.indices || [], adjacent: best?.adjacent || 0 };
  }).sort((a, b) => Number(!!b.indices.length) - Number(!!a.indices.length) || compare(a, b));
}

export function suggestTags(tags, query, limit = 24) {
  const q = normTag(query);
  return rankTags(tags, query)
    .filter((m) => !q || m.indices.length)
    .slice(0, limit)
    .map((m) => m.tag);
}

// cyrb53: fast, stable, non-cryptographic string hash used for import de-duplication.
export function hash53(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort()
    .map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}

export function sum(arr, f = (x) => x) {
  let s = 0;
  for (const x of arr) s += f(x);
  return s;
}
