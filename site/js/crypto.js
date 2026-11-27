// End-to-end encryption: the passphrase never leaves the device.
// PBKDF2-SHA256 derives 512 bits: the first half is the AES-256-GCM key, the second half
// is the bearer token the server uses to locate (SHA-256 of it) and authorize the vault.

export const KDF_ITERATIONS = 600000;
const enc = new TextEncoder();
const dec = new TextDecoder();
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newVaultId() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  const chars = Array.from(b, (x) => B32[x & 31]).join('');
  return chars.match(/.{4}/g).join('-');
}

export function normalizeVaultId(s) {
  const c = String(s || '').toUpperCase().replace(/[O]/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
  if (c.length !== 16 || [...c].some((ch) => !B32.includes(ch))) return null;
  return c.match(/.{4}/g).join('-');
}

const hex = (u8) => Array.from(u8, (x) => x.toString(16).padStart(2, '0')).join('');

export function b64(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unb64(s) {
  const bin = atob(s);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

export async function deriveKeys(vaultId, passphrase, iterations = KDF_ITERATIONS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('finanzplan/v1/' + vaultId), iterations }, base, 512));
  const key = await crypto.subtle.importKey('raw', bits.slice(0, 32), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const token = hex(bits.slice(32));
  bits.fill(0);
  return { key, token, iterations };
}

async function pipe(data, stream) {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function encryptState(keys, vaultId, obj) {
  let data = enc.encode(JSON.stringify(obj));
  let z = 0;
  if (typeof CompressionStream !== 'undefined') { data = await pipe(data, new CompressionStream('gzip')); z = 1; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(vaultId) }, keys.key, data);
  return JSON.stringify({
    format: 'finanzplan-vault', v: 1, vault: vaultId,
    kdf: { name: 'PBKDF2-SHA256', iterations: keys.iterations }, z, iv: b64(iv), ct: b64(ct),
  });
}

export function readEnvelope(text) {
  let env;
  try { env = JSON.parse(text); } catch { throw new Error('Keine gültige Tresor-Datei'); }
  if (env?.format !== 'finanzplan-vault' || env.v !== 1) throw new Error('Unbekanntes Tresor-Format');
  return env;
}

export async function decryptEnvelope(keys, text) {
  const env = typeof text === 'string' ? readEnvelope(text) : text;
  let data;
  try {
    data = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(env.iv), additionalData: enc.encode(env.vault) }, keys.key, unb64(env.ct)));
  } catch {
    throw new Error('Entschlüsselung fehlgeschlagen – falsche Passphrase oder Tresor-ID?');
  }
  if (env.z) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Browser kann die Daten nicht entpacken');
    data = await pipe(data, new DecompressionStream('gzip'));
  }
  return JSON.parse(dec.decode(data));
}
