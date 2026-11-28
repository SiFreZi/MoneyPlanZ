import test from 'node:test';
import assert from 'node:assert/strict';
import { bumpVersion, withManifestVersion, withAppVersion, withServiceWorkerVersion } from '../dev/version.mjs';

test('version bump: patch / minor / major', () => {
  assert.equal(bumpVersion('0.3.8'), '0.3.9');
  assert.equal(bumpVersion('0.3.9'), '0.3.10');
  assert.equal(bumpVersion('0.3.8', 'minor'), '0.4.0');
  assert.equal(bumpVersion('0.3.8', 'major'), '1.0.0');
  assert.throws(() => bumpVersion('1.0'), /Ungültige Version/);
  assert.throws(() => bumpVersion('1.0.0', 'huge'), /Unbekannter Teil/);
});

test('version bump: manifests keep their other fields', () => {
  const pkg = withManifestVersion('{"name":"x","version":"0.3.8","dependencies":{"a":"1.0.1"}}', '0.3.9');
  assert.equal(JSON.parse(pkg).version, '0.3.9');
  assert.equal(JSON.parse(pkg).dependencies.a, '1.0.1');
  assert.ok(pkg.endsWith('}\n'));

  const lock = withManifestVersion('{"version":"0.3.8","packages":{"":{"version":"0.3.8"}}}', '0.3.9');
  assert.equal(JSON.parse(lock).packages[''].version, '0.3.9');
});

test('version bump: app and service-worker sources', () => {
  assert.equal(withAppVersion("export const APP_VERSION = '0.3.8';", '0.3.9'), "export const APP_VERSION = '0.3.9';");
  assert.equal(withServiceWorkerVersion("const VERSION = 'mpz-0.3.8';", '0.3.9'), "const VERSION = 'mpz-0.3.9';");
  assert.throws(() => withAppVersion("const x = '0.3.8';", '0.3.9'), /nicht gefunden/);
  assert.throws(() => withServiceWorkerVersion("const VERSION = 'x';", '0.3.9'), /nicht gefunden/);
});
