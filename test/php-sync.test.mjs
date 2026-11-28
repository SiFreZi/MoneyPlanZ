// Prüft site/api/sync.php gegen dasselbe Protokoll wie netlify/functions/sync/handler.mjs.
// Läuft nur, wenn PHP im PATH liegt (Netlify und die meisten CI-Umgebungen haben keins).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { syncWithServer } from '../site/js/sync.js';
import { deriveKeys, newVaultId } from '../site/js/crypto.js';
import { emptyState, upsert, merge } from '../site/js/model.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = join(root, 'site');
const endpoint = join(siteDir, 'api', 'sync.php').replace(/\\/g, '/');

const hasPhp = (() => {
  try {
    return Number(execFileSync('php', ['-r', 'echo PHP_VERSION_ID;'], { encoding: 'utf8' }).trim()) >= 70100;
  } catch {
    return false;
  }
})();
const skip = hasPhp ? false : 'PHP nicht installiert oder zu alt';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// Bildet die Apache-Regel /api/sync -> api/sync.php nach (der PHP-Entwicklungsserver kennt .htaccess nicht).
async function startPhp() {
  const dir = await mkdtemp(join(tmpdir(), 'mpz-php-'));
  const router = join(dir, 'router.php');
  await writeFile(router, `<?php
if (parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) === '/api/sync') {
    require '${endpoint}';
    return true;
}
return false;
`);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', siteDir, router], {
    env: { ...process.env, MONEYPLANZ_DATA_DIR: join(dir, 'data') },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${base}/index.html`);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  return { base, stop: async () => { child.kill(); await rm(dir, { recursive: true, force: true }); } };
}

test('php sync endpoint: auth, create-only, conditional update, conflict, delete', { skip }, async (t) => {
  const { base, stop } = await startPhp();
  t.after(stop);

  const tok = 'a'.repeat(64);
  const req = (method, body, auth = `Bearer ${tok}`) => fetch(`${base}/api/sync`, {
    method, headers: auth ? { Authorization: auth } : {}, body: body ? JSON.stringify(body) : undefined,
  });

  assert.equal((await req('GET', null, null)).status, 401);
  assert.equal((await req('GET', null, 'Bearer probe')).status, 401);
  const probe = await req('GET', null, 'Bearer probe');
  assert.match(probe.headers.get('content-type') || '', /application\/json/);
  assert.equal((await req('GET')).status, 404);

  const data = '{"format":"finanzplan-vault"}';
  const c1 = await req('PUT', { base: null, data });
  assert.equal(c1.status, 200);
  const { etag } = await c1.json();
  assert.equal((await req('PUT', { base: null, data })).status, 409);
  assert.equal((await req('PUT', { base: etag, data: '{"format":"finanzplan-vault","v":2}' })).status, 200);
  const stale = await req('PUT', { base: etag, data });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).etag, (await (await req('GET')).json()).etag);
  assert.equal((await req('PUT', { base: null, data: 'plain' })).status, 400);
  assert.equal((await req('DELETE')).status, 204);
  assert.equal((await req('GET')).status, 404);
});

test('php sync endpoint: two devices converge', { skip }, async (t) => {
  const { base, stop } = await startPhp();
  t.after(stop);

  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, init) => realFetch(new URL(url, `${base}/`), init);
  t.after(() => { globalThis.fetch = realFetch; });

  const vault = newVaultId();
  const keys = await deriveKeys(vault, 'pw', 1000);
  let a = emptyState();
  let b = emptyState();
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

  assert.deepEqual(Object.values(a.transactions).map((x) => x.tags[0]).sort(), ['kaffee', 'taschengeld']);
});
