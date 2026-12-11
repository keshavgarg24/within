import { AppState } from 'react-native';
import { create } from 'zustand';
import { api, ApiError, uploadMedia } from '@/lib/api';
import { realtime } from '@/lib/realtime';
import { useUi } from '@/store/ui';
import { closeKeys, ensureKeys, forgetRoomKeys, recipients, reveal, revealAll, sealFor } from '../e2e';
import { forgetFileKeys } from '../e2e/fileKeys';
import { mayShow } from '../decoy';
import * as db from './db';
import { discardFile, encryptFile, keepCopy, localMedia, wipeChatMedia } from './media';
import type { ChatMessage, ChatPrefs, ChatRoom, Draft, SyncResponse } from './types';

// The sync engine. Everything the chat screens show lives here or in the local database; the network only ever
// updates them. Sending goes through an outbox, so a message written offline is sent when the phone reconnects.

type Activity = { kind: 'typing' | 'recording'; at: number };

type ChatState = {
  me: string;
  ready: boolean;
  rooms: Record<string, ChatRoom>;
  last: Record<string, ChatMessage | undefined>;
  /** Bumped whenever a room's messages change; message screens reload from the database. */
  version: Record<string, number>;
  activity: Record<string, Record<string, Activity>>;
  starred: Set<number>;
  prefs: ChatPrefs;
};

export const useChats = create<ChatState>(() => ({
  me: '',
  ready: false,
  rooms: {},
  last: {},
  version: {},
  activity: {},
  starred: new Set(),
  prefs: {
    notification_content: 'full',
    mentions_override_mute: true,
    keep_archived: true,
    read_on_reply: false,
    silence_unknown_callers: false,
    link_previews: true,
    auto_download: true,
  },
}));

const set = useChats.setState;
const get = useChats.getState;
const cursors = new Map<string, number>();
let offs: (() => void)[] = [];
let syncing: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;

const bumpRooms = (ids: Iterable<string>) =>
  set((s) => {
    const version = { ...s.version };
    for (const id of ids) version[id] = (version[id] ?? 0) + 1;
    return { version };
  });

async function refreshLast() {
  const last: ChatState['last'] = {};
  for (const m of await db.lastMessages()) last[m.room_id] = m;
  set({ last });
}

function patchRoom(id: string, f: (r: ChatRoom) => ChatRoom) {
  const r = get().rooms[id];
  if (!r) return;
  const next = f(r);
  set((s) => ({ rooms: { ...s.rooms, [id]: next } }));
  db.saveRooms([next], { [id]: cursors.get(id) ?? 0 }).catch(() => {});
}

export async function startChats(me: string) {
  if (get().me === me && get().ready) return;
  await stopChats();
  await db.openChatDb(me);
  await ensureKeys(me).catch(() => {});
  const stored = await db.loadRooms();
  const rooms: ChatState['rooms'] = {};
  for (const { room, cursor } of stored) {
    rooms[room.id] = room;
    cursors.set(room.id, cursor);
  }
  const starred = (await db.getKv<number[]>('starred')) ?? [];
  const prefs = await db.getKv<ChatPrefs>('prefs');
  set((s) => ({ me, ready: true, rooms, starred: new Set(starred), prefs: prefs ?? s.prefs }));
  await refreshLast();
  listen();
  syncChats().catch(() => {});
}

export async function stopChats(wipe = false) {
  offs.forEach((f) => f());
  offs = [];
  if (timer) clearTimeout(timer);
  const me = get().me;
  cursors.clear();
  set({ me: '', ready: false, rooms: {}, last: {}, version: {}, activity: {}, starred: new Set() });
  closeKeys();
  forgetFileKeys();
  await db.closeChatDb(wipe && me ? me : undefined);
  if (wipe) wipeChatMedia();
}

/** One round trip that brings the phone up to date. Calls made while one is running are folded into one more. */
export function syncChats(): Promise<void> {
  if (!get().ready) return Promise.resolve();
  if (syncing) {
    again = true;
    return syncing;
  }
  syncing = (async () => {
    try {
      do {
        again = false;
        const res = await api.post<SyncResponse>('/v1/chat/sync', { rooms: Object.fromEntries(cursors) });
        for (const id of res.removed) {
          cursors.delete(id);
          await db.clearRoom(id, true);
        }
        res.messages = await revealAll(res.messages);
        await db.saveMessages(res.messages);
        for (const [id, c] of Object.entries(res.cursors)) cursors.set(id, c);
        await db.saveRooms(res.rooms, res.cursors);
        if (res.hidden?.length) await db.removeMessages(res.hidden);
        await db.setKv('starred', res.starred ?? []);
        await db.setKv('prefs', res.prefs);
        set({ rooms: Object.fromEntries(res.rooms.map((r) => [r.id, r])), starred: new Set(res.starred ?? []), prefs: res.prefs });
        await refreshLast();
        bumpRooms(new Set(res.messages.map((m) => m.room_id)));
        acknowledge(res.messages);
        if (res.more.length) again = true;
      } while (again);
      await flushOutbox();
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

const soon = () => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => syncChats().catch(() => {}), 250);
};

/** Tells senders their messages reached this phone. */
function acknowledge(list: ChatMessage[]) {
  const me = get().me;
  const upTo: Record<string, number> = {};
  for (const m of list) {
    if (m.sender_id === me || !m.id) continue;
    const mine = get().rooms[m.room_id]?.members.find((x) => x.id === me);
    if (mine && mine.delivered >= m.id) continue;
    upTo[m.room_id] = Math.max(upTo[m.room_id] ?? 0, m.id);
  }
  if (Object.keys(upTo).length) api.post('/v1/chat/delivered', { rooms: upTo }).catch(() => {});
}

async function incoming(raw: ChatMessage, fresh: boolean) {
  const m = await reveal(raw).catch(() => null);
  if (!m) return soon(); // the sender could not be checked just now: the sync will bring it
  if (!get().rooms[m.room_id]) return soon(); // a chat we have not heard of yet
  const known = fresh && m.id ? (await db.messagesById([m.id])).length > 0 : true;
  await db.saveMessages([m]);
  if (cursors.get(m.room_id) === m.rev - 1) cursors.set(m.room_id, m.rev);
  const last = get().last[m.room_id];
  if (!last || Date.parse(m.created_at) >= Date.parse(last.created_at)) set((s) => ({ last: { ...s.last, [m.room_id]: m } }));
  bumpRooms([m.room_id]);
  if (!fresh || known || m.sender_id === get().me) return;
  const reading = useUi.getState().activeRoom === m.room_id && AppState.currentState === 'active';
  if (!reading && m.kind !== 'system') {
    patchRoom(m.room_id, (r) => ({ ...r, unread: r.unread + 1, mentioned: r.mentioned + (m.mentions?.includes(get().me) ? 1 : 0) }));
  }
  clearActivity(m.room_id, m.sender_id);
  acknowledge([m]);
}

function clearActivity(room: string, user: string) {
  set((s) => {
    const r = { ...s.activity[room] };
    delete r[user];
    return { activity: { ...s.activity, [room]: r } };
  });
}

function receipt(kind: 'read' | 'delivered', roomId: string, user: string, id: number) {
  patchRoom(roomId, (r) => ({
    ...r,
    members: r.members.map((m) => (m.id === user ? { ...m, [kind]: Math.max(m[kind], id), delivered: Math.max(m.delivered, id) } : m)),
    unread: kind === 'read' && user === get().me ? 0 : r.unread,
    mentioned: kind === 'read' && user === get().me ? 0 : r.mentioned,
  }));
}

function listen() {
  const activity = (kind: Activity['kind']) => (d: { room_id: string }, f: { u?: string }) => {
    const u = f.u;
    if (!u || u === get().me) return;
    const at = Date.now();
    set((s) => ({ activity: { ...s.activity, [d.room_id]: { ...s.activity[d.room_id], [u]: { kind, at } } } }));
    setTimeout(() => get().activity[d.room_id]?.[u]?.at === at && clearActivity(d.room_id, u), 4000);
  };
  offs = [
    realtime.on('open', () => void syncChats().catch(() => {})),
    realtime.on('msg', (d: ChatMessage) => void incoming(d, true)),
    realtime.on('msg_changed', (d: ChatMessage) => void incoming(d, false)),
    realtime.on('msg_hidden', async (d: { room_id: string; message_id: number }) => {
      await db.removeMessages([d.message_id]);
      await refreshLast();
      bumpRooms([d.room_id]);
    }),
    realtime.on('room', (d: { room_id?: string }) => {
      forgetRoomKeys(d?.room_id);
      soon();
    }),
    realtime.on('e2e_keys', () => forgetRoomKeys()),
    realtime.on('read', (d, f) => f.u && receipt('read', d.room_id, f.u, d.message_id)),
    realtime.on('delivered', (d, f) => f.u && receipt('delivered', d.room_id, f.u, d.message_id)),
    realtime.on('viewed', soon),
    realtime.on('star', (d: { message_id: number; on: boolean }) => markStar(d.message_id, d.on)),
    realtime.on('typing', activity('typing')),
    realtime.on('recording', activity('recording')),
  ];
  const app = AppState.addEventListener('change', (s) => s === 'active' && void syncChats().catch(() => {}));
  offs.push(() => app.remove());
}

function markStar(id: number, on: boolean) {
  set((s) => {
    const starred = new Set(s.starred);
    if (on) starred.add(id);
    else starred.delete(id);
    db.setKv('starred', [...starred]).catch(() => {});
    return { starred };
  });
}

export async function toggleStar(id: number) {
  const on = !get().starred.has(id);
  markStar(id, on);
  await (on ? api.put(`/v1/messages/${id}/star`) : api.del(`/v1/messages/${id}/star`)).catch(() => markStar(id, !on));
}

// ---- sending ----

const newClientId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export async function sendDraft(roomId: string, draft: Draft) {
  const clientId = newClientId();
  const me = get().me;
  const local: ChatMessage = {
    id: 0, room_id: roomId, sender_id: me, body: draft.body ?? '', media_key: draft.media_key ?? null, kind: draft.kind ?? 'text',
    view_once: !!draft.view_once, viewed: false, reply_to: draft.reply_to ?? null, client_id: clientId, created_at: new Date().toISOString(),
    expires_at: null, edited_at: null, deleted: false, forwarded: false, topic_id: draft.topic_id ?? null, mentions: draft.mentions ?? [],
    meta: { ...draft.meta }, rev: 0, reactions: [], votes: [], state: 'sending', local_uri: draft.file?.uri,
  };
  if (draft.reply_to) {
    const [parent] = await db.messagesById([draft.reply_to]);
    if (parent) local.meta.reply = { sender_id: parent.sender_id, body: parent.expires_at || parent.view_once ? '' : parent.body.slice(0, 140), kind: parent.kind };
  }
  await db.enqueue(clientId, roomId, draft);
  await db.saveMessages([local]);
  set((s) => ({ last: { ...s.last, [roomId]: local } }));
  bumpRooms([roomId]);
  flushOutbox().catch(() => {});
}

let flushing: Promise<void> | null = null;
let flushAgain = false;

/** Sends queued messages in order. Safe to call at any time: client_id makes a repeat harmless. */
export function flushOutbox(): Promise<void> {
  if (flushing) {
    flushAgain = true;
    return flushing;
  }
  flushing = (async () => {
    try {
      do {
        flushAgain = false;
        const blocked = new Set<string>(); // keep each chat's order: stop at the first one that cannot go yet
        for (const item of await db.outbox()) {
          if (blocked.has(item.roomId)) continue;
          if (!(await deliver(item.k, item.roomId, item.draft))) blocked.add(item.roomId);
        }
      } while (flushAgain);
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

export const DOWNGRADE = 'Someone here has no encryption keys right now. Try again to send this without end-to-end encryption.';

/** Uploads what needs uploading and returns the request, encrypted whenever everyone in the chat can read it. */
async function prepare(clientId: string, roomId: string, draft: Draft, force: boolean): Promise<Record<string, unknown>> {
  const me = get().me;
  // stickers are kept and re-used by the server across chats, so they travel as they are
  const encryptable = draft.kind !== 'sticker';
  const to = encryptable ? await recipients(get().rooms[roomId], roomId, me, force) : null;
  const sealed = !!to && !to.missing.length;
  // nothing leaves unencrypted unless the person says so for that message
  if (to?.missing.length && !draft.allowPlain) throw new ApiError(422, DOWNGRADE);

  // an attachment uploaded for the other mode cannot be reused
  if (draft.file && draft.media_key && !!draft.fileKey !== sealed) {
    draft.media_key = undefined;
    draft.fileKey = undefined;
  }
  if (draft.file && !draft.media_key) {
    if (sealed) {
      const locked = await encryptFile(draft.file.uri);
      try {
        draft.media_key = await uploadMedia(locked.uri, draft.file.mime, draft.file.purpose);
      } finally {
        discardFile(locked.uri);
      }
      draft.fileKey = locked.fk;
    } else draft.media_key = await uploadMedia(draft.file.uri, draft.file.mime, draft.file.purpose);
    if (draft.file.purpose === 'chat') keepCopy(draft.media_key, draft.file.uri, extFor(draft.file.mime));
    await db.updateQueued(clientId, draft);
  }

  const { file: _file, fileKey, allowPlain: _plain, ...plain } = draft;
  if (!sealed) return { ...plain, client_id: clientId };
  const { silent, live, ...meta } = draft.meta ?? {};
  if (draft.reply_to) {
    const [parent] = await db.messagesById([draft.reply_to]);
    if (parent) meta.reply = { sender_id: parent.sender_id, body: parent.expires_at || parent.view_once ? '' : parent.body.slice(0, 140), kind: parent.kind };
  }
  if (fileKey) meta.fk = fileKey;
  const { body = '', meta: _meta, ...rest } = plain;
  return {
    ...rest,
    client_id: clientId,
    meta: { enc: sealFor(roomId, me, to.list, { body, meta, kind: draft.kind ?? 'text', media: draft.media_key ?? null, once: draft.view_once }), silent, live, poll_count: meta.poll?.options.length, poll_multi: meta.poll?.multi },
  };
}

async function deliver(clientId: string, roomId: string, draft: Draft & { failed?: string }): Promise<boolean> {
  if (draft.failed) return true; // waiting for the person to retry; it does not hold up later messages
  try {
    const post = async (force: boolean) =>
      draft.kind === 'sticker' && draft.media_key && !draft.file
        ? api.post<ChatMessage>(`/v1/rooms/${roomId}/sticker`, { key: draft.media_key, client_id: clientId })
        : api.post<ChatMessage>(`/v1/rooms/${roomId}/messages`, await prepare(clientId, roomId, draft, force));
    const saved = await reveal(
      await post(false).catch((e) => {
        if (e instanceof ApiError && e.message === 'keys_changed') return post(true); // someone's phone changed
        throw e;
      }),
    );
    await db.dequeue(clientId);
    await db.saveMessages([{ ...saved, client_id: clientId, state: undefined, error: undefined }]);
    set((s) => (s.last[roomId]?.client_id === clientId ? { last: { ...s.last, [roomId]: saved } } : {}));
    bumpRooms([roomId]);
    return true;
  } catch (e) {
    const refused = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 401;
    if (!refused) return false; // offline or busy: it stays queued
    await db.updateQueued(clientId, { ...draft, failed: e.message });
    const rows = await db.roomMessages(roomId, 100);
    const m = rows.find((x) => x.client_id === clientId);
    if (m) await db.saveMessages([{ ...m, state: 'failed', error: e.message }]);
    bumpRooms([roomId]);
    return true;
  }
}

export const extFor = (mime: string) =>
  ({ 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'audio/mp4': '.m4a', 'application/pdf': '.pdf' })[mime] ?? '';

export async function retry(m: ChatMessage) {
  if (!m.client_id) return;
  const item = (await db.outbox()).find((x) => x.k === m.client_id);
  if (!item) return;
  if (item.draft.failed === DOWNGRADE) item.draft.allowPlain = true;
  delete item.draft.failed;
  await db.updateQueued(item.k, item.draft);
  await db.saveMessages([{ ...m, state: 'sending', error: undefined }]);
  bumpRooms([m.room_id]);
  await flushOutbox();
}

export async function discard(m: ChatMessage) {
  if (!m.client_id) return;
  await db.removeByKey(m.client_id);
  await refreshLast();
  bumpRooms([m.room_id]);
}

// ---- actions ----

/** Marks the chat read. With "read on reply" the badge clears but the sender is not told. */
export function markRead(roomId: string, messageId: number, replied = false) {
  const r = get().rooms[roomId];
  const me = get().me;
  if (!r || !messageId) return;
  const quiet = get().prefs.read_on_reply && !replied;
  const mine = r.members.find((m) => m.id === me);
  if (r.unread === 0 && !r.mine.marked_unread && (mine?.read ?? 0) >= messageId && !replied) return;
  patchRoom(roomId, (x) => ({
    ...x, unread: 0, mentioned: 0, mine: { ...x.mine, marked_unread: false, last_read_id: messageId },
    members: x.members.map((m) => (m.id === me ? { ...m, read: Math.max(m.read, messageId) } : m)),
  }));
  api.post(`/v1/rooms/${roomId}/read`, { message_id: messageId, quiet }).catch(() => {});
}

export type RoomPrefs = Partial<Omit<ChatRoom['mine'], 'role' | 'muted_until' | 'last_read_id' | 'cleared_id'>> & { mute_minutes?: number; clear?: boolean };

/** Changes how this person sees one chat: pin, mute, archive, lock, hide, preview, wallpaper, folder. */
export async function setRoomPrefs(roomId: string, p: RoomPrefs) {
  const { mute_minutes, clear, ...fields } = p;
  patchRoom(roomId, (r) => ({
    ...r,
    unread: clear ? 0 : r.unread,
    mine: {
      ...r.mine,
      ...fields,
      muted_until: mute_minutes === undefined ? r.mine.muted_until : mute_minutes === 0 ? null : new Date(Date.now() + (mute_minutes < 0 ? 3e12 : mute_minutes * 60_000)).toISOString(),
    },
  }));
  if (clear) {
    await db.clearRoom(roomId);
    await refreshLast();
    bumpRooms([roomId]);
  }
  await api.put(`/v1/rooms/${roomId}/prefs`, p);
}

/** Fetches older history than the phone holds. Returns false when there is none. */
export async function loadOlder(roomId: string, beforeId: number): Promise<boolean> {
  if (!beforeId) return false;
  const older = await api.get<ChatMessage[]>(`/v1/rooms/${roomId}/messages?before=${beforeId}&limit=50`);
  await db.saveMessages(await revealAll(older));
  bumpRooms([roomId]);
  return older.length > 0;
}

/** Changes the text of a message, encrypting it again if it was encrypted. */
export async function editMessage(m: ChatMessage, body: string) {
  if (!m.meta.sealed) await api.patch(`/v1/messages/${m.id}`, { body });
  else {
    const me = get().me;
    const to = await recipients(get().rooms[m.room_id], m.room_id, me);
    if (to.missing.length) throw new Error('Someone here has no encryption keys right now. Try again later.');
    const { sealed: _s, silent: _q, live: _l, ...meta } = m.meta;
    await api.patch(`/v1/messages/${m.id}`, { enc: sealFor(m.room_id, me, to.list, { body, meta, kind: m.kind, media: m.media_key, once: m.view_once }) });
  }
  await syncChats();
}

/** Sends a message later. It is encrypted now, for the phones in the chat now. */
export async function scheduleMessage(roomId: string, draft: Draft, when: Date, allowPlain = false) {
  const clientId = newClientId();
  const { client_id: _id, ...message } = await prepare(clientId, roomId, { ...draft, file: undefined, allowPlain }, true);
  await api.post(`/v1/rooms/${roomId}/scheduled`, { send_at: when.toISOString(), message });
}

/** Forwards messages. Encrypted ones are encrypted again by this phone; the server cannot copy what it cannot read. */
export async function forwardMessages(ids: number[], roomIds: string[]) {
  const list = await db.messagesById(ids);
  const plain = list.filter((m) => !m.meta.sealed).map((m) => m.id);
  if (plain.length) await api.post('/v1/messages/forward', { message_ids: plain, room_ids: roomIds });
  for (const m of list.filter((x) => x.meta.sealed && !x.meta.undecryptable && !x.view_once && !x.deleted)) {
    const { sealed: _s, reply: _r, live: _l, fk: _k, silent: _q, broadcast: _b, ...meta } = m.meta;
    const mime = meta.mime ?? (m.kind === 'video' ? 'video/mp4' : m.kind === 'voice' ? 'audio/mp4' : 'image/jpeg');
    const file = m.media_key ? { uri: await localMedia(m.media_key, extFor(mime)), mime, purpose: 'chat' as const } : undefined;
    for (const room of roomIds) await sendDraft(room, { kind: m.kind, body: m.body, meta: { ...meta, forwarded: true }, file });
  }
}

export async function setPrefs(p: Partial<ChatPrefs>) {
  set((s) => ({ prefs: { ...s.prefs, ...p } }));
  await api.patch('/v1/privacy/prefs', p);
}

export const totalUnread = (s: ChatState) =>
  Object.values(s.rooms).reduce((n, r) => (!mayShow(r.id) || r.mine.archived || r.mine.hidden || r.mine.muted_until ? n : n + (r.unread || (r.mine.marked_unread ? 1 : 0))), 0);
