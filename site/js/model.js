import { uid, stableStringify } from './util.js';

// Synced collections. Every record carries id, updatedAt (ms) and optionally deleted.
// Deleted records stay as tombstones so a merge cannot resurrect them.
export const COLLECTIONS = ['accounts', 'transactions', 'schedules', 'budgets', 'goals', 'loans', 'rules', 'profiles', 'reports'];

export const ACCOUNT_TYPES = {
  giro: 'Girokonto',
  spar: 'Sparkonto',
  bar: 'Bargeld',
  karte: 'Kreditkarte',
  depot: 'Depot',
  sonst: 'Sonstiges',
};

export const FREQ = {
  once: 'einmalig',
  day: 'Tag(e)',
  week: 'Woche(n)',
  month: 'Monat(e)',
  year: 'Jahr(e)',
};

export const PERIODS = {
  week: 'pro Woche',
  month: 'pro Monat',
  quarter: 'pro Quartal',
  year: 'pro Jahr',
};

export function emptyState() {
  const s = { format: 'finanzplan', version: 1 };
  for (const c of COLLECTIONS) s[c] = {};
  return s;
}

export function normalizeState(input) {
  const s = emptyState();
  if (!input || typeof input !== 'object') return s;
  for (const c of COLLECTIONS) {
    const src = input[c];
    if (src && typeof src === 'object') {
      for (const [id, rec] of Object.entries(src)) {
        if (rec && typeof rec === 'object') s[c][id] = { ...rec, id };
      }
    }
  }
  return s;
}

export function live(state, coll) {
  return Object.values(state[coll]).filter((r) => !r.deleted);
}

let clockSkewGuard = 0;
function stamp() {
  // Strictly increasing on this device even if two edits land in the same millisecond.
  const now = Date.now();
  clockSkewGuard = now > clockSkewGuard ? now : clockSkewGuard + 1;
  return clockSkewGuard;
}

export function upsert(state, coll, rec) {
  const id = rec.id || uid();
  const prev = state[coll][id];
  const next = { ...(prev && !prev.deleted ? prev : {}), ...rec, id, updatedAt: stamp() };
  delete next.deleted;
  state[coll][id] = next;
  return next;
}

export function remove(state, coll, id) {
  if (!state[coll][id]) return;
  state[coll][id] = { id, deleted: true, updatedAt: stamp() };
}

function pick(a, b) {
  if (!a) return b;
  if (!b) return a;
  if ((a.updatedAt || 0) !== (b.updatedAt || 0)) return (a.updatedAt || 0) > (b.updatedAt || 0) ? a : b;
  // Deterministic tie-break so every device converges on the same record.
  return stableStringify(a) >= stableStringify(b) ? a : b;
}

// Per-record last-writer-wins merge; commutative and idempotent.
export function merge(a, b) {
  const out = emptyState();
  for (const c of COLLECTIONS) {
    const ids = new Set([...Object.keys(a[c] || {}), ...Object.keys(b[c] || {})]);
    for (const id of ids) out[c][id] = pick(a[c]?.[id], b[c]?.[id]);
  }
  return out;
}

// What `incoming` would add, change or bring back on the next import. Used for the import
// summary, so a stale backup file is visible instead of silently doing nothing.
export function incomingStats(local, incoming) {
  const added = {};
  const updated = {};
  const restore = {};
  for (const c of COLLECTIONS) {
    added[c] = 0;
    updated[c] = 0;
    restore[c] = 0;
    for (const [id, rec] of Object.entries(incoming[c] || {})) {
      const cur = local[c]?.[id];
      if (!cur) added[c]++;
      else if (cur.deleted && !rec.deleted) restore[c]++;
      else if (pick(cur, rec) === rec) updated[c]++;
    }
  }
  return { added, updated, restore };
}

// Import merge: a record that exists live in the file is restored even if it was deleted here, and
// it gets a fresh stamp so the tombstone also loses on the next sync with the other devices.
// `merge` itself stays untouched – the sync must never resurrect what was deleted on purpose.
export function mergeImport(local, incoming, restore = true) {
  const out = merge(local, incoming);
  if (!restore) return out;
  for (const c of COLLECTIONS) {
    for (const [id, rec] of Object.entries(incoming[c] || {})) {
      if (!rec || rec.deleted) continue;
      if (out[c][id]?.deleted) out[c][id] = { ...rec, updatedAt: stamp() };
    }
  }
  return out;
}

export function fingerprint(state) {
  const o = {};
  for (const c of COLLECTIONS) o[c] = state[c];
  return stableStringify(o);
}

// Drops tombstones older than maxAgeDays to keep the vault small.
export function compact(state, maxAgeDays = 180) {
  const limit = Date.now() - maxAgeDays * 86400000;
  for (const c of COLLECTIONS) {
    for (const [id, r] of Object.entries(state[c])) {
      if (r.deleted && r.updatedAt < limit) delete state[c][id];
    }
  }
  return state;
}
