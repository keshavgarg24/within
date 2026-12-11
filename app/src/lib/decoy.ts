import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

// A second code that opens Within showing only the chats the person picked, for when someone insists on looking.
// It lives only on this phone. It is a screen-level cover, not a separate encrypted account, and notifications that
// have already arrived on the lock screen are the system's, not ours.

const KEY = 'within.decoy.v1';
type Saved = { hash: string; rooms: string[] };

type DecoyState = {
  configured: boolean;
  rooms: string[];
  /** True while the app was opened with the decoy code. */
  active: boolean;
  load(): Promise<void>;
  setCode(code: string | null): Promise<void>;
  toggleRoom(id: string): Promise<void>;
  matches(code: string): Promise<boolean>;
  clear(): Promise<void>;
};

const hash = (code: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `within-decoy:${code}`);
const read = async (): Promise<Saved | null> => {
  const v = await SecureStore.getItemAsync(KEY).catch(() => null);
  try {
    return v ? (JSON.parse(v) as Saved) : null;
  } catch {
    return null;
  }
};

export const useDecoy = create<DecoyState>((set, get) => ({
  configured: false,
  rooms: [],
  active: false,
  async load() {
    const s = await read();
    set({ configured: !!s, rooms: s?.rooms ?? [] });
  },
  async setCode(code) {
    if (!code) await SecureStore.deleteItemAsync(KEY);
    else await SecureStore.setItemAsync(KEY, JSON.stringify({ hash: await hash(code), rooms: get().rooms }));
    await get().load();
  },
  async toggleRoom(id) {
    const s = await read();
    if (!s) return;
    const rooms = s.rooms.includes(id) ? s.rooms.filter((x) => x !== id) : [...s.rooms, id];
    await SecureStore.setItemAsync(KEY, JSON.stringify({ ...s, rooms }));
    set({ rooms });
  },
  async matches(code) {
    const s = await read();
    return !!s && s.hash === (await hash(code));
  },
  async clear() {
    await SecureStore.deleteItemAsync(KEY).catch(() => {});
    set({ configured: false, rooms: [], active: false });
  },
}));

/** True when a chat may be shown right now. */
export const mayShow = (roomId: string) => {
  const d = useDecoy.getState();
  return !d.active || d.rooms.includes(roomId);
};
