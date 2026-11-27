// Storage-agnostic sync endpoint. The server only ever sees ciphertext.
// The blob key is SHA-256(token), so the stored data cannot be mapped back to a token.

const MAX_BYTES = 4 * 1024 * 1024;
const TOKEN = /^Bearer ([0-9a-f]{64})$/;

const json = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

async function sha256hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}

export function createHandler(getStore) {
  return async (req) => {
    const m = TOKEN.exec(req.headers.get('authorization') || '');
    if (!m) return json(401, { error: 'unauthorized' });
    const store = getStore();
    const key = 'v1/' + (await sha256hex(m[1]));

    if (req.method === 'GET') {
      const r = await store.getWithMetadata(key, { type: 'text' });
      if (!r) return json(404, { error: 'not found' });
      return json(200, { etag: r.etag, data: r.data });
    }

    if (req.method === 'PUT') {
      const raw = await req.text();
      if (raw.length > MAX_BYTES) return json(413, { error: 'Datenmenge zu groß' });
      let body;
      try { body = JSON.parse(raw); } catch { return json(400, { error: 'invalid json' }); }
      if (typeof body?.data !== 'string' || !body.data.includes('"finanzplan-vault"')) {
        return json(400, { error: 'invalid payload' });
      }
      const opts = { metadata: { updated: Date.now() } };
      if (body.base) opts.onlyIfMatch = String(body.base);
      else opts.onlyIfNew = true;
      const res = await store.set(key, body.data, opts);
      if (!res.modified) {
        const cur = await store.getMetadata(key);
        return json(409, { error: 'conflict', etag: cur?.etag || null });
      }
      return json(200, { etag: res.etag });
    }

    if (req.method === 'DELETE') {
      await store.delete(key);
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    }

    return json(405, { error: 'method not allowed' });
  };
}

// In-memory store with the same conditional-write semantics as Netlify Blobs (for tests / dev).
export function memoryStore(initial = new Map()) {
  const data = initial;
  let n = 0;
  return {
    async getWithMetadata(key) {
      const e = data.get(key);
      return e ? { data: e.data, etag: e.etag, metadata: e.metadata } : null;
    },
    async getMetadata(key) {
      const e = data.get(key);
      return e ? { etag: e.etag, metadata: e.metadata } : null;
    },
    async set(key, value, opts = {}) {
      const e = data.get(key);
      if (opts.onlyIfNew && e) return { modified: false };
      if (opts.onlyIfMatch && (!e || e.etag !== opts.onlyIfMatch)) return { modified: false };
      const etag = `"${Date.now().toString(36)}-${++n}"`;
      data.set(key, { data: value, etag, metadata: opts.metadata || {} });
      return { modified: true, etag };
    },
    async delete(key) { data.delete(key); },
    _data: data,
  };
}
