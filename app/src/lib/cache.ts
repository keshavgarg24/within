import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import nacl from 'tweetnacl';
import { fromBase64, toBase64, utf8, utf8Decode } from './bytes';

// The last answer for the screens people open most, so the app is useful without a network. It holds names and
// last known places, so it is encrypted with a key that stays in the phone's secure storage, lives outside backups
// (the cache folder), and is erased on sign-out.

const KEY_NAME = 'within.offline.key';
const KEY_OPTS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

let key: Uint8Array | null = null;
// Sign-out bumps this, so an answer that was requested before it can never be written after it.
let generation = 0;
let closed = false;

function secret(): Uint8Array {
  if (key) return key;
  const saved = SecureStore.getItem(KEY_NAME, KEY_OPTS);
  if (saved) return (key = fromBase64(saved));
  key = Crypto.getRandomBytes(32);
  SecureStore.setItem(KEY_NAME, toBase64(key), KEY_OPTS);
  return key;
}

const folder = () => new Directory(Paths.cache, 'offline');
const file = (name: string) => new File(folder(), name.replace(/[^a-z0-9_-]/gi, '_'));

/** Call before a request whose answer will be cached, and hand the result to writeCache. */
export const cacheTicket = () => generation;

/** A new session may cache again. */
export function openCache() {
  closed = false;
}

export function readCache<T>(name: string): T | undefined {
  try {
    const f = file(name);
    if (!f.exists) return undefined;
    const raw = f.bytesSync();
    const plain = nacl.secretbox.open(raw.subarray(24), raw.subarray(0, 24), secret());
    return plain ? (JSON.parse(utf8Decode(plain)) as T) : undefined;
  } catch {
    return undefined;
  }
}

export function writeCache(name: string, value: unknown, ticket = generation) {
  if (closed || ticket !== generation) return;
  try {
    const d = folder();
    if (!d.exists) d.create({ intermediates: true });
    const nonce = Crypto.getRandomBytes(24);
    const sealed = nacl.secretbox(utf8(JSON.stringify(value)), nonce, secret());
    const out = new Uint8Array(24 + sealed.length);
    out.set(nonce);
    out.set(sealed, 24);
    file(name).write(out);
  } catch {
    /* offline convenience only */
  }
}

export function clearCache() {
  generation++;
  closed = true;
  key = null;
  try {
    const d = folder();
    if (d.exists) d.delete();
  } catch {
    /* nothing there */
  }
  // overwritten synchronously, so a session that starts straight away can never pick up the old key
  try {
    SecureStore.setItem(KEY_NAME, '', KEY_OPTS);
  } catch {
    /* the folder it protected is already gone */
  }
}
