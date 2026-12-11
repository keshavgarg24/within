import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { noteFileKeys } from '../e2e/fileKeys';
import type { ChatMessage, ChatRoom } from './types';

// The phone's copy of the chats. Screens read from here, so they open instantly and work offline; the sync engine
// (store.ts) is the only writer. The file is encrypted with SQLCipher using a key kept in the Keychain / Keystore.

const KEY_NAME = 'within.chatdb.key';
let db: SQLite.SQLiteDatabase | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** Runs database work one piece at a time, so a transaction is never interleaved with other statements. */
function serial<T>(fn: (d: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
  const run = queue.then(() => {
    if (!db) throw new Error('chat database is closed');
    return fn(db);
  });
  queue = run.catch(() => {});
  return run;
}

async function dbKey(): Promise<string> {
  let k = await SecureStore.getItemAsync(KEY_NAME);
  if (!k) {
    k = Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, '0')).join('');
    await SecureStore.setItemAsync(KEY_NAME, k, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  }
  return k;
}

const fileFor = (userId: string) => `chat-${userId}.db`;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, json TEXT NOT NULL, cursor INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS messages (k TEXT PRIMARY KEY, id INTEGER UNIQUE, room_id TEXT NOT NULL, ts INTEGER NOT NULL, json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS messages_room ON messages(room_id, ts DESC);
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(body, k UNINDEXED, room_id UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS outbox (k TEXT PRIMARY KEY, room_id TEXT NOT NULL, draft TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`;

export async function openChatDb(userId: string) {
  const key = await dbKey();
  const open = async () => {
    const d = await SQLite.openDatabaseAsync(fileFor(userId));
    await d.execAsync(`PRAGMA key = "x'${key}'";`);
    await d.execAsync(SCHEMA);
    return d;
  };
  try {
    db = await open();
  } catch {
    // a file written with a lost key (restored phone) cannot be read: start again, the server has the history
    await SQLite.deleteDatabaseAsync(fileFor(userId)).catch(() => {});
    db = await open();
  }
}

export async function closeChatDb(deleteFor?: string) {
  await queue.catch(() => {});
  await db?.closeAsync().catch(() => {});
  db = null;
  if (deleteFor) await SQLite.deleteDatabaseAsync(fileFor(deleteFor)).catch(() => {});
}

export const rowKey = (m: { id: number; client_id?: string }) => m.client_id ?? `s${m.id}`;

type Row = { json: string };
const parse = <T>(rows: Row[]) => rows.map((r) => JSON.parse(r.json) as T);
const messagesFrom = (rows: Row[]) => {
  const list = parse<ChatMessage>(rows);
  noteFileKeys(list);
  return list;
};

async function putMessage(d: SQLite.SQLiteDatabase, m: ChatMessage) {
  const found =
    (m.id ? await d.getFirstAsync<{ k: string; json: string }>('SELECT k, json FROM messages WHERE id = ?', m.id) : null) ??
    (m.client_id ? await d.getFirstAsync<{ k: string; json: string }>('SELECT k, json FROM messages WHERE k = ?', m.client_id) : null);
  const k = found?.k ?? rowKey(m);
  if (found) {
    const old = JSON.parse(found.json) as ChatMessage;
    if (old.rev > m.rev && m.id) return; // an older copy arriving late
    // a message opened once stays readable even after the key that opened it has been retired
    if (m.meta?.undecryptable && !old.meta?.undecryptable && old.edited_at === m.edited_at && !m.deleted) m = { ...m, kind: old.kind, body: old.body, media_key: old.media_key, meta: old.meta };
    // fields only this phone knows
    m = { ...m, client_id: m.client_id ?? old.client_id, local_uri: m.local_uri ?? old.local_uri, viewed: m.viewed || old.viewed };
  }
  await d.runAsync(
    'INSERT INTO messages (k, id, room_id, ts, json) VALUES (?, ?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET id = excluded.id, ts = excluded.ts, json = excluded.json',
    k, m.id || null, m.room_id, Date.parse(m.created_at), JSON.stringify(m),
  );
  await d.runAsync('DELETE FROM search WHERE k = ?', k);
  noteFileKeys([m]);
  const text = [m.meta?.undecryptable ? '' : m.body, m.meta?.name, m.meta?.poll?.question, m.meta?.link?.title].filter(Boolean).join(' ');
  if (text && !m.deleted && !m.view_once) await d.runAsync('INSERT INTO search (body, k, room_id) VALUES (?, ?, ?)', text, k, m.room_id);
}

export const saveMessages = (list: ChatMessage[]) =>
  serial((d) =>
    d.withTransactionAsync(async () => {
      for (const m of list) await putMessage(d, m);
    }),
  );

/** Newest first. */
export const roomMessages = (roomId: string, limit: number, topic?: string | null) =>
  serial(async (d) => {
    const rows = await d.getAllAsync<Row>(
      `SELECT json FROM messages WHERE room_id = ? ${topic ? "AND json_extract(json, '$.topic_id') = ?" : ''} ORDER BY ts DESC, id DESC LIMIT ?`,
      topic ? [roomId, topic, limit] : [roomId, limit],
    );
    const now = Date.now();
    return messagesFrom(rows).filter((m) => !m.expires_at || Date.parse(m.expires_at) > now);
  });

export const messagesById = (idList: number[]) =>
  serial(async (d) => (idList.length ? messagesFrom(await d.getAllAsync<Row>(`SELECT json FROM messages WHERE id IN (${idList.map(() => '?').join(',')})`, idList)) : []));

export const lastMessages = () =>
  serial(async (d) => messagesFrom(await d.getAllAsync<Row>('SELECT json FROM (SELECT json, ROW_NUMBER() OVER (PARTITION BY room_id ORDER BY ts DESC) n FROM messages) WHERE n = 1')));

export const searchMessages = (query: string, roomId?: string) =>
  serial(async (d) => {
    // each word becomes a prefix match; quoting keeps punctuation from being read as search syntax
    const match = query.trim().split(/\s+/).map((w) => `"${w.replace(/"/g, '""')}"*`).join(' ');
    if (!match) return [];
    const rows = await d.getAllAsync<Row>(
      `SELECT m.json FROM search s JOIN messages m ON m.k = s.k WHERE search MATCH ? ${roomId ? 'AND s.room_id = ?' : ''} ORDER BY m.ts DESC LIMIT 60`,
      roomId ? [match, roomId] : [match],
    );
    return parse<ChatMessage>(rows);
  });

export const removeMessages = (idList: number[]) =>
  serial(async (d) => {
    for (const id of idList) {
      const r = await d.getFirstAsync<{ k: string }>('SELECT k FROM messages WHERE id = ?', id);
      if (r) {
        await d.runAsync('DELETE FROM messages WHERE k = ?', r.k);
        await d.runAsync('DELETE FROM search WHERE k = ?', r.k);
      }
    }
  });

export const removeByKey = (k: string) =>
  serial(async (d) => {
    await d.runAsync('DELETE FROM messages WHERE k = ?', k);
    await d.runAsync('DELETE FROM outbox WHERE k = ?', k);
  });

export const clearRoom = (roomId: string, alsoRoom = false) =>
  serial(async (d) => {
    await d.runAsync('DELETE FROM messages WHERE room_id = ?', roomId);
    await d.runAsync('DELETE FROM search WHERE room_id = ?', roomId);
    await d.runAsync('DELETE FROM outbox WHERE room_id = ?', roomId);
    if (alsoRoom) await d.runAsync('DELETE FROM rooms WHERE id = ?', roomId);
  });

export const saveRooms = (rooms: ChatRoom[], cursors: Record<string, number>) =>
  serial((d) =>
    d.withTransactionAsync(async () => {
      for (const r of rooms) {
        await d.runAsync(
          'INSERT INTO rooms (id, json, cursor) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, cursor = excluded.cursor',
          r.id, JSON.stringify(r), cursors[r.id] ?? 0,
        );
      }
    }),
  );

export const loadRooms = () =>
  serial(async (d) => {
    const rows = await d.getAllAsync<{ json: string; cursor: number }>('SELECT json, cursor FROM rooms');
    return rows.map((r) => ({ room: JSON.parse(r.json) as ChatRoom, cursor: r.cursor }));
  });

export const enqueue = (k: string, roomId: string, draft: unknown) =>
  serial((d) => d.runAsync('INSERT OR REPLACE INTO outbox (k, room_id, draft, created) VALUES (?, ?, ?, ?)', k, roomId, JSON.stringify(draft), Date.now()));
export const updateQueued = (k: string, draft: unknown) => serial((d) => d.runAsync('UPDATE outbox SET draft = ? WHERE k = ?', JSON.stringify(draft), k));
export const dequeue = (k: string) => serial((d) => d.runAsync('DELETE FROM outbox WHERE k = ?', k));
export const outbox = () =>
  serial(async (d) => (await d.getAllAsync<{ k: string; room_id: string; draft: string }>('SELECT k, room_id, draft FROM outbox ORDER BY created')).map((r) => ({ k: r.k, roomId: r.room_id, draft: JSON.parse(r.draft) })));

export const getKv = <T>(k: string) =>
  serial(async (d) => {
    const r = await d.getFirstAsync<{ v: string }>('SELECT v FROM kv WHERE k = ?', k);
    return r ? (JSON.parse(r.v) as T) : null;
  });
export const setKv = (k: string, v: unknown) => serial((d) => d.runAsync('INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)', k, JSON.stringify(v)));
