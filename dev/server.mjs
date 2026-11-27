// Local test server: serves site/ and emulates the Netlify function at /api/sync.
//   node dev/server.mjs [--port 8787] [--no-api]
// --no-api simulates a plain Netlify Drop deployment (no function -> file sync only).
import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandler, memoryStore } from '../netlify/functions/sync/handler.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = join(root, 'site');
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]) || 8787;
const noApi = args.includes('--no-api');
const dataFile = join(root, 'dev', '.data', 'blobs.json');

const initial = new Map(existsSync(dataFile) ? Object.entries(JSON.parse(readFileSync(dataFile, 'utf8'))) : []);
const store = memoryStore(initial);
const handler = createHandler(() => store);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
};

async function persist() {
  await mkdir(dirname(dataFile), { recursive: true });
  await writeFile(dataFile, JSON.stringify(Object.fromEntries(store._data)));
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/api/sync' && !noApi) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const r = await handler(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body }));
      if (req.method !== 'GET') await persist();
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    if (!p || p.endsWith('\\') || p.endsWith('/')) p += 'index.html';
    const file = join(siteDir, p);
    if (!file.startsWith(siteDir) || !existsSync(file)) {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end('<h1>Not found</h1>');
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(await readFile(file));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(String(e?.stack || e));
  }
}).listen(port, () => console.log(`http://localhost:${port}/  ${noApi ? '(ohne /api/sync)' : '(mit /api/sync)'}`));
