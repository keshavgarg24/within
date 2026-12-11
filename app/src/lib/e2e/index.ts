// The app's side of end-to-end encryption: this phone's keys, everyone else's public keys, and turning a message
// into ciphertext and back. The server only ever holds public keys and ciphertext.
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import nacl from 'tweetnacl';
import { api } from '@/lib/api';
import * as db from '@/lib/chat/db';
import type { ChatMessage, ChatRoom, Meta } from '@/lib/chat/types';
import { useToasts } from '@/store/toasts';
import { type Envelope, type Keys, newKeys, open, type PublicDevice, publicDevice, rotate, seal, verifyDevice } from './crypto';

nacl.setPRNG((x, n) => x.set(Crypto.getRandomBytes(n)));

const KEY_OPTS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const FRESH = 5 * 60_000;

let keys: Keys | null = null;
let owner = '';
let published = '';
/** The identity keys already seen for each person. A message is only believed if it comes from one of them. */
let pins: Record<string, string[]> = {};
const rooms = new Map<string, { at: number; devices: Record<string, PublicDevice[]> }>();

/** Loads (or makes) this phone's keys for the account and publishes the public halves. */
export async function ensureKeys(userId: string): Promise<void> {
  const name = `within.e2e.${userId}`;
  const saved = await SecureStore.getItemAsync(name, KEY_OPTS);
  const before = saved ? (JSON.parse(saved) as Keys) : newKeys();
  keys = rotate(before);
  if (!saved || keys !== before) await SecureStore.setItemAsync(name, JSON.stringify(keys), KEY_OPTS);
  owner = userId;
  pins = (await db.getKv<Record<string, string[]>>('pins')) ?? {};
  if (!pins[owner]?.includes(keys.signPub)) await pin(owner, [keys.signPub]);
  await publish().catch(() => {}); // offline: tried again before the next send
}

async function publish() {
  if (!keys) throw new Error('no keys yet');
  const mine = publicDevice(keys);
  const memo = `${mine.device_id}:${mine.key_id}`;
  if (published === memo) return;
  await api.put('/v1/e2e/keys', mine);
  published = memo;
}

export function forgetRoomKeys(room?: string) {
  if (room) rooms.delete(room);
  else rooms.clear();
}

export function closeKeys() {
  keys = null;
  owner = '';
  published = '';
  pins = {};
  rooms.clear();
}

export const myIdentity = () => keys?.signPub;

async function pin(user: string, identities: string[]) {
  pins[user] = [...new Set([...(pins[user] ?? []), ...identities])].slice(-8);
  await db.setKv('pins', pins);
}

/** Remembers each person's identity keys and says so when a new one appears: a new phone, or someone in between. */
async function watchIdentities(room: ChatRoom | undefined, devices: Record<string, PublicDevice[]>) {
  for (const [user, list] of Object.entries(devices)) {
    const known = pins[user] ?? [];
    const fresh = list.map((d) => d.sign_pub).filter((k) => !known.includes(k));
    if (!fresh.length) continue;
    if (known.length) {
      // kept until the person looks at the code, so a warning is never lost with a dismissed banner
      await db.setKv(`keyAlert:${user}`, true);
      const name = room?.members.find((m) => m.id === user)?.name ?? 'Someone';
      useToasts.getState().push(
        user === owner
          ? { title: 'A new phone can read your chats', body: 'If that was not you, change your password and sign out your other devices.', icon: 'warning', tone: 'danger', href: '/settings/account' }
          : { title: 'Security code changed', body: `${name} signed in on a new phone. You can compare codes in the chat's details.`, icon: 'key' },
      );
    }
    await pin(user, fresh);
  }
}

export async function roomDevices(roomId: string, force = false, room?: ChatRoom): Promise<Record<string, PublicDevice[]>> {
  const hit = rooms.get(roomId);
  if (hit && !force && Date.now() - hit.at < FRESH) return hit.devices;
  const devices = await api.get<Record<string, PublicDevice[]>>(`/v1/rooms/${roomId}/keys`);
  for (const [user, list] of Object.entries(devices)) devices[user] = list.filter(verifyDevice);
  rooms.set(roomId, { at: Date.now(), devices });
  if (owner) await watchIdentities(room, devices);
  return devices;
}

export const keyAlert = (user: string) => db.getKv<boolean>(`keyAlert:${user}`).then(Boolean);
export const clearKeyAlert = (user: string) => db.setKv(`keyAlert:${user}`, false);

export type Recipients = { list: PublicDevice[]; missing: string[] };

/** Who a message must be sealed to, and which members have no phone able to receive it. */
export async function recipients(room: ChatRoom | undefined, roomId: string, me: string, force = false): Promise<Recipients> {
  await publish();
  const devices = await roomDevices(roomId, force, room);
  const missing = Object.entries(devices).filter(([user, list]) => user !== me && !list.length).map(([user]) => user);
  return { list: Object.values(devices).flat(), missing };
}

// What travels inside the encryption. The kind and attachment are in here too, so the server cannot swap them.
export type Private = { body: string; meta: Meta; kind: ChatMessage['kind']; media: string | null; once?: boolean };

export function sealFor(roomId: string, me: string, to: PublicDevice[], payload: Private): Envelope {
  if (!keys) throw new Error('no keys yet');
  return seal(payload, { room: roomId, sender: me }, keys, to);
}

export const LOCKED_OUT = 'Sent before this phone was set up, so it cannot be read here.';
export const UNVERIFIED = 'This message could not be verified as coming from its sender, so it is not shown.';

type Revealable = Pick<ChatMessage, 'meta' | 'body' | 'room_id' | 'sender_id' | 'kind' | 'media_key' | 'view_once'>;

const hidden = <T extends Revealable>(m: T, why: string): T => ({ ...m, kind: 'text', body: why, media_key: null, meta: { silent: m.meta.silent, sealed: true, undecryptable: true } });

/** Opens a message whose sender has already been checked. */
function openInto<T extends Revealable>(m: T): T {
  const env = m.meta.enc!;
  const inner = keys ? open<Private>(env, { room: m.room_id, sender: m.sender_id }, keys) : null;
  if (!inner) return hidden(m, LOCKED_OUT);
  // only these two come from the server; everything else is what the sender sealed
  const { silent, live } = m.meta;
  const { system: _system, call: _call, enc: _enc, ...private_ } = inner.meta;
  return { ...m, kind: inner.kind, media_key: m.media_key === null ? null : inner.media, view_once: m.view_once || !!inner.once, body: inner.body, meta: { ...private_, silent, live, sealed: true } };
}

const trusted = (sender: string, identity: string) => (sender === owner && identity === keys?.signPub) || !!pins[sender]?.includes(identity);

/**
 * Turns a message from the server into what the app shows. Plain messages pass through untouched. An encrypted one
 * is only believed when it was sealed by a phone this app knows belongs to the sender. Throws when that cannot be
 * checked right now (offline), so the sync is tried again rather than storing a wrong answer.
 */
export async function reveal<T extends Revealable>(m: T): Promise<T> {
  const env = m.meta?.enc;
  if (!env) {
    // only this phone may mark something as encrypted
    const { sealed: _sealed, undecryptable: _broken, fk: _fk, ...meta } = m.meta ?? {};
    return { ...m, meta };
  }
  if (!trusted(m.sender_id, env.sk.sign_pub)) {
    const hit = rooms.get(m.room_id);
    await roomDevices(m.room_id, !hit || Date.now() - hit.at > 10_000);
    if (!trusted(m.sender_id, env.sk.sign_pub)) return hidden(m, UNVERIFIED);
  }
  return openInto(m);
}

export async function revealAll<T extends Revealable>(list: T[]): Promise<T[]> {
  const out: T[] = [];
  for (const m of list) out.push(await reveal(m));
  return out;
}

/** For what this phone sealed itself (scheduled messages). */
export const revealOwn = <T extends Revealable>(m: T): T => (m.meta?.enc && m.meta.enc.sk.sign_pub === keys?.signPub ? openInto(m) : m);
