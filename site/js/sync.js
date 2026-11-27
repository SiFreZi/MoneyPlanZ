import { encryptState, decryptEnvelope } from './crypto.js';
import { merge, normalizeState, fingerprint } from './model.js';

const ENDPOINT = 'api/sync';

// True only if the Netlify function answers (a plain static host returns 404 HTML).
export async function probeServer() {
  try {
    const r = await fetch(ENDPOINT, { headers: { Authorization: 'Bearer probe' }, cache: 'no-store' });
    return r.status === 401 && (r.headers.get('content-type') || '').includes('application/json');
  } catch {
    return false;
  }
}

async function call(method, keys, body) {
  const r = await fetch(ENDPOINT, {
    method,
    cache: 'no-store',
    headers: { Authorization: `Bearer ${keys.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await r.json(); } catch { /* empty body */ }
  return { status: r.status, json };
}

// Pull, merge, push. `getLocal` is re-read after every await so concurrent edits survive.
export async function syncWithServer({ keys, vaultId, getLocal, applyMerged }) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const got = await call('GET', keys);
    let remote = null;
    let etag = null;
    if (got.status === 200) {
      etag = got.json.etag;
      remote = normalizeState(await decryptEnvelope(keys, got.json.data));
    } else if (got.status !== 404) {
      throw new Error(got.json?.error || `Server antwortet mit ${got.status}`);
    }
    let merged = remote ? merge(getLocal(), remote) : getLocal();
    if (remote && fingerprint(merged) !== fingerprint(getLocal())) merged = await applyMerged(merged);
    if (remote && fingerprint(merged) === fingerprint(remote)) return { etag, uploaded: false, created: false };
    const data = await encryptState(keys, vaultId, merged);
    const put = await call('PUT', keys, { base: etag, data });
    if (put.status === 409) continue;
    if (put.status !== 200) throw new Error(put.json?.error || `Hochladen fehlgeschlagen (${put.status})`);
    return { etag: put.json.etag, uploaded: true, created: !remote };
  }
  throw new Error('Sync-Konflikt – bitte erneut versuchen');
}

// Checks credentials without touching local data; returns null if the vault does not exist.
export async function fetchVault(keys) {
  const got = await call('GET', keys);
  if (got.status === 404) return null;
  if (got.status !== 200) throw new Error(got.json?.error || `Server antwortet mit ${got.status}`);
  return normalizeState(await decryptEnvelope(keys, got.json.data));
}

export async function deleteVault(keys) {
  const r = await call('DELETE', keys);
  if (r.status !== 204 && r.status !== 404) throw new Error(`Löschen fehlgeschlagen (${r.status})`);
}
