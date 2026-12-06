import * as SecureStore from 'expo-secure-store';

// Tokens live in the iOS Keychain / Android Keystore. An in-memory copy keeps requests fast and also works
// in the headless background-location task, which runs without any React state.
const KEY = 'within.tokens.v1';

type Stored = { access: string; refresh: string; accessExpiresAt: number };
let cache: Stored | null | undefined;

export const tokens = {
  async load(): Promise<Stored | null> {
    if (cache !== undefined) return cache;
    try {
      const raw = await SecureStore.getItemAsync(KEY);
      cache = raw ? (JSON.parse(raw) as Stored) : null;
    } catch {
      cache = null;
    }
    return cache;
  },
  async set(access: string, refresh: string, expiresInSec: number) {
    cache = { access, refresh, accessExpiresAt: Date.now() + expiresInSec * 1000 };
    await SecureStore.setItemAsync(KEY, JSON.stringify(cache), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK });
  },
  async clear() {
    cache = null;
    await SecureStore.deleteItemAsync(KEY).catch(() => {});
  },
};
