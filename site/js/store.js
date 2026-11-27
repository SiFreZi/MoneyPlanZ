// Tiny IndexedDB key/value wrapper with an in-memory fallback (e.g. private browsing).
const DB = 'finanzplan';
const OS = 'kv';
let dbp = null;
const mem = new Map();

function open() {
  if (!dbp) {
    dbp = new Promise((resolve) => {
      try {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(OS);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  return dbp;
}

function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(OS, mode);
    const req = fn(t.objectStore(OS));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function get(key) {
  const db = await open();
  if (!db) return mem.get(key);
  return tx(db, 'readonly', (s) => s.get(key));
}

export async function set(key, value) {
  const db = await open();
  if (!db) { mem.set(key, value); return; }
  await tx(db, 'readwrite', (s) => s.put(value, key));
}

export async function del(key) {
  const db = await open();
  if (!db) { mem.delete(key); return; }
  await tx(db, 'readwrite', (s) => s.delete(key));
}

export async function isPersistent() {
  return !!(await open());
}
