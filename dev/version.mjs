// Bumps the app version in package.json, package-lock.json, site/js/ctx.js and site/sw.js
// and commits only those files, so every deploy ships a new service-worker cache name.
//   node dev/version.mjs [--minor|--major] [--no-commit] [--dry-run]
// package.json is the source of truth; ctx.js and sw.js must already match it.
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = 'package.json';
const LOCK = 'package-lock.json';
const CTX = 'site/js/ctx.js';
const SW = 'site/sw.js';

export function bumpVersion(version, part = 'patch') {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`Ungültige Version: ${version}`);
  const [major, minor, patch] = m.slice(1).map(Number);
  if (part === 'major') return `${major + 1}.0.0`;
  if (part === 'minor') return `${major}.${minor + 1}.0`;
  if (part === 'patch') return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Unbekannter Teil: ${part}`);
}

export function withManifestVersion(json, version) {
  const data = JSON.parse(json);
  data.version = version;
  if (data.packages?.['']) data.packages[''].version = version;
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function withAppVersion(source, version) {
  const out = source.replace(/(export const APP_VERSION = ')[^']*(';)/, `$1${version}$2`);
  if (out === source) throw new Error(`APP_VERSION in ${CTX} nicht gefunden`);
  return out;
}

export function withServiceWorkerVersion(source, version) {
  const out = source.replace(/(const VERSION = 'mpz-)[^']*(';)/, `$1${version}$2`);
  if (out === source) throw new Error(`VERSION in ${SW} nicht gefunden`);
  return out;
}

function uncommitted(paths) {
  try {
    return execFileSync('git', ['status', '--porcelain', '--', ...paths], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return ''; // kein Git-Repo: der Commit unten schlägt dann ohnehin fehl
  }
}

async function main() {
  const args = process.argv.slice(2);
  const part = args.includes('--major') ? 'major' : args.includes('--minor') ? 'minor' : 'patch';
  const commit = !args.includes('--no-commit');
  const dryRun = args.includes('--dry-run');
  const read = (p) => readFile(join(root, p), 'utf8');

  const pkgText = await read(PKG);
  const oldVersion = JSON.parse(pkgText).version;
  const newVersion = bumpVersion(oldVersion, part);

  const ctxText = await read(CTX);
  const swText = await read(SW);
  if (!ctxText.includes(`APP_VERSION = '${oldVersion}'`)) {
    throw new Error(`${CTX} steht nicht auf ${oldVersion} – bitte an ${PKG} angleichen`);
  }
  if (!swText.includes(`VERSION = 'mpz-${oldVersion}'`)) {
    throw new Error(`${SW} steht nicht auf ${oldVersion} – bitte an ${PKG} angleichen`);
  }

  const edits = [
    [PKG, withManifestVersion(pkgText, newVersion)],
    [CTX, withAppVersion(ctxText, newVersion)],
    [SW, withServiceWorkerVersion(swText, newVersion)],
  ];
  if (existsSync(join(root, LOCK))) edits.splice(1, 0, [LOCK, withManifestVersion(await read(LOCK), newVersion)]);

  if (dryRun) {
    console.log(`${oldVersion} → ${newVersion} (dry run, nichts geschrieben)`);
    for (const [file] of edits) console.log(`  ${file}`);
    return;
  }

  const paths = edits.map(([file]) => file);
  if (commit) {
    // ein Pfad-Commit würde fremde Änderungen in diesen Dateien mitnehmen
    const dirty = uncommitted(paths);
    if (dirty) throw new Error(`Noch uncommittete Änderungen:\n${dirty}\nBitte zuerst committen oder mit --no-commit bumpen.`);
  }

  for (const [file, text] of edits) await writeFile(join(root, file), text);

  if (commit) {
    execFileSync('git', ['add', '--', ...paths], { cwd: root, stdio: 'inherit' });
    execFileSync('git', ['commit', '-m', `v${newVersion}`, '--', ...paths], { cwd: root, stdio: 'inherit' });
  }
  console.log(`${oldVersion} → ${newVersion}${commit ? ` (committet als v${newVersion})` : ''}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (e) {
    console.error(`Fehler: ${e.message}`);
    process.exit(1);
  }
}
