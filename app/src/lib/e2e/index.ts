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
let published = '';
const rooms = new Map<string, { at: number; devices: Record<string, PublicDevice[]> }>();

/** Loads (or makes) this phone's keys for the account and publishes the public halves. */
export async function ensureKeys(userId: string): Promise<void> {
  const name = `within.e2e.${userId}`;
  const saved = await SecureStore.getItemAsync(name, KEY_OPTS);
  const before = saved ? (JSON.parse(saved) as Keys) : newKeys();
  keys = rotate(before);
  if (!saved || keys !== before) await SecureStore.setItemAsync(name, JSON.stringify(keys), KEY_OPTS);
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
  published = '';
  rooms.clear();
}

export const myIdentity = () => keys?.signPub;

export async function roomDevices(room: string, force = false): Promise<Record<string, PublicDevice[]>> {
  const hit = rooms.get(room);
  if (hit && !force && Date.now() - hit.at < FRESH) return hit.devices;
  const devices = await api.get<Record<string, PublicDevice[]>>(`/v1/rooms/${room}/keys`);
  for (const [user, list] of Object.entries(devices)) devices[user] = list.filter(verifyDevice);
  rooms.set(room, { at: Date.now(), devices });
  return devices;
}

export type Recipients = { list: PublicDevice[]; missing: string[] };

/** Who a message must be sealed to, and which members have no phone able to receive it. */
export async function recipients(room: ChatRoom | undefined, roomId: string, me: string, force = false): Promise<Recipients> {
  await publish();
  const devices = await roomDevices(roomId, force);
  const missing = Object.entries(devices).filter(([user, list]) => user !== me && !list.length).map(([user]) => user);
  if (!missing.length) await watchIdentities(room, me, devices);
  return { list: Object.values(devices).flat(), missing };
}

/** Remembers each person's identity keys and says so when a new one appears (a new phone, or someone in between). */
async function watchIdentities(room: ChatRoom | undefined, me: string, devices: Record<string, PublicDevice[]>) {
  const pins = (await db.getKv<Record<string, string[]>>('pins')) ?? {};
  let changed = false;
  for (const [user, list] of Object.entries(devices)) {
    if (user === me) continue;
    const known = pins[user] ?? [];
    const fresh = list.map((d) => d.sign_pub).filter((k) => !known.includes(k));
    if (!fresh.length) continue;
    if (known.length) {
      const name = room?.members.find((m) => m.id === user)?.name ?? 'Someone';
      useToasts.getState().push({ title: 'Security code changed', body: `${name} signed in on a new phone. You can compare codes in the chat's details.`, icon: 'key' });
    }
    pins[user] = [...known, ...fresh].slice(-8);
    changed = true;
  }
  if (changed) await db.setKv('pins', pins);
}

type Private = { body: string; meta: Meta };

export function sealFor(roomId: string, me: string, to: PublicDevice[], payload: Private): Envelope {
  if (!keys) throw new Error('no keys yet');
  return seal(payload, { room: roomId, sender: me }, keys, to);
}

export const LOCKED_OUT = 'Sent before this phone was set up, so it cannot be read here.';

/** Turns a message from the server into what the app shows. Plain messages pass through untouched. */
export function reveal<T extends Pick<ChatMessage, 'meta' | 'body' | 'room_id' | 'sender_id' | 'kind' | 'media_key'>>(m: T): T {
  const env = (m.meta as Meta | undefined)?.enc;
  if (!env) return m;
  const { enc: _enc, poll_count: _n, poll_multi: _multi, ...visible } = m.meta;
  const inner = keys ? open<Private>(env, { room: m.room_id, sender: m.sender_id }, keys) : null;
  if (!inner) return { ...m, kind: 'text', body: LOCKED_OUT, media_key: null, meta: { ...visible, sealed: true, undecryptable: true } };
  return { ...m, body: inner.body, meta: { ...visible, ...inner.meta, sealed: true } };
}
