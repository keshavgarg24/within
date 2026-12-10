// The message encryption itself, built only on TweetNaCl (audited). No app imports, so node can test it.
//
// Each phone has a long-term identity (Ed25519) and a message key (X25519) that it signs and replaces weekly.
// A message is encrypted once with a fresh random key; that key is then sealed to every phone in the chat with the
// sender's and the recipient's message keys, together with a fingerprint of the ciphertext, the chat and the sender,
// so nothing can be swapped, moved to another chat or put in someone else's name.
//
// What this is not: it is not the Double Ratchet. A stolen phone key can read messages of that week or so.
import nacl from 'tweetnacl';
import { fromBase64, toBase64, utf8, utf8Decode } from '../bytes.ts';

export type PublicDevice = { device_id: string; sign_pub: string; key_id: number; pub: string; sig: string };
export type MessageKey = { id: number; pub: string; secret: string; at: number };
export type Keys = { deviceId: string; signPub: string; signSecret: string; msg: MessageKey[] };
export type Envelope = { v: 1; sk: PublicDevice; n: string; c: string; w: Record<string, { k: number; b: string }> };
export type Where = { room: string; sender: string };

const WEEK = 7 * 24 * 3600_000;
const KEPT_KEYS = 6; // how many weeks back a message can still be opened if it arrives late

const signed = (device: string, id: number, pub: string) => utf8(`within-msgkey|${device}|${id}|${pub}`);

function messageKey(id: number, now: number): MessageKey {
  const k = nacl.box.keyPair();
  return { id, pub: toBase64(k.publicKey), secret: toBase64(k.secretKey), at: now };
}

export function newKeys(now = Date.now()): Keys {
  const sign = nacl.sign.keyPair();
  const deviceId = Array.from(nacl.randomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
  return { deviceId, signPub: toBase64(sign.publicKey), signSecret: toBase64(sign.secretKey), msg: [messageKey(1, now)] };
}

/** The same keys, or with a fresh message key if the current one is a week old. */
export function rotate(keys: Keys, now = Date.now()): Keys {
  const current = keys.msg[0]!;
  if (now - current.at < WEEK) return keys;
  return { ...keys, msg: [messageKey(current.id + 1, now), ...keys.msg].slice(0, KEPT_KEYS) };
}

export function publicDevice(keys: Keys): PublicDevice {
  const k = keys.msg[0]!;
  const sig = nacl.sign.detached(signed(keys.deviceId, k.id, k.pub), fromBase64(keys.signSecret));
  return { device_id: keys.deviceId, sign_pub: keys.signPub, key_id: k.id, pub: k.pub, sig: toBase64(sig) };
}

const verified = new Map<string, boolean>();

export function verifyDevice(d: PublicDevice): boolean {
  const memo = `${d.sign_pub}|${d.device_id}|${d.key_id}|${d.pub}|${d.sig}`;
  let ok = verified.get(memo);
  if (ok === undefined) {
    try {
      ok = nacl.sign.detached.verify(signed(d.device_id, d.key_id, d.pub), fromBase64(d.sig), fromBase64(d.sign_pub));
    } catch {
      ok = false;
    }
    verified.set(memo, ok);
  }
  return ok;
}

// The key agreement is the slow part, so each pair is worked out once.
const shared = new Map<string, Uint8Array>();
function agree(theirPub: string, mySecret: string): Uint8Array {
  const memo = `${theirPub}|${mySecret}`;
  let k = shared.get(memo);
  if (!k) shared.set(memo, (k = nacl.box.before(fromBase64(theirPub), fromBase64(mySecret))));
  return k;
}

const fingerprint = (cipher: string, at: Where) => nacl.hash(utf8(`${cipher}|${at.room}|${at.sender}`)).subarray(0, 32);

export function seal(payload: unknown, at: Where, keys: Keys, recipients: PublicDevice[]): Envelope {
  const key = nacl.randomBytes(32);
  const n = nacl.randomBytes(24);
  const c = toBase64(nacl.secretbox(utf8(JSON.stringify(payload)), n, key));
  const inner = new Uint8Array(64);
  inner.set(key);
  inner.set(fingerprint(c, at), 32);
  const mine = keys.msg[0]!;
  const w: Envelope['w'] = {};
  for (const d of [publicDevice(keys), ...recipients]) {
    if (w[d.device_id] || !verifyDevice(d)) continue;
    const nonce = nacl.randomBytes(24);
    const boxed = nacl.box.after(inner, nonce, agree(d.pub, mine.secret));
    const out = new Uint8Array(24 + boxed.length);
    out.set(nonce);
    out.set(boxed, 24);
    w[d.device_id] = { k: d.key_id, b: toBase64(out) };
  }
  return { v: 1, sk: publicDevice(keys), n: toBase64(n), c, w };
}

/** Returns what was sealed, or null when this phone cannot (or must not) read it. */
export function open<T>(env: Envelope, at: Where, keys: Keys): T | null {
  try {
    const slot = env.w[keys.deviceId];
    const mine = slot && keys.msg.find((m) => m.id === slot.k);
    if (env.v !== 1 || !slot || !mine || !verifyDevice(env.sk)) return null;
    const raw = fromBase64(slot.b);
    const inner = nacl.box.open.after(raw.subarray(24), raw.subarray(0, 24), agree(env.sk.pub, mine.secret));
    if (!inner || inner.length !== 64 || !nacl.verify(inner.subarray(32), fingerprint(env.c, at))) return null;
    const plain = nacl.secretbox.open(fromBase64(env.c), fromBase64(env.n), inner.subarray(0, 32));
    return plain ? (JSON.parse(utf8Decode(plain)) as T) : null;
  } catch {
    return null;
  }
}

/** Two people compare this number out loud to be sure nobody sits between them. It is the same on both phones. */
export function safetyNumber(a: string[], b: string[]): string {
  const sides = [[...a].sort().join(','), [...b].sort().join(',')].sort();
  const h = nacl.hash(utf8(`within-safety|${sides[0]}|${sides[1]}`));
  const groups: string[] = [];
  for (let i = 0; i < 12; i++) {
    const n = ((h[i * 3]! << 16) | (h[i * 3 + 1]! << 8) | h[i * 3 + 2]!) % 100000;
    groups.push(String(n).padStart(5, '0'));
  }
  return groups.join(' ');
}
