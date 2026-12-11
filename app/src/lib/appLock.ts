import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { useDecoy } from './decoy';

const KEY = 'within.applock.v1';

type LockState = {
  enabled: boolean;
  locked: boolean;
  available: boolean;
  load(): Promise<void>;
  setEnabled(v: boolean): Promise<boolean>;
  lock(): void;
  unlock(): Promise<boolean>;
};

/** Optional Face ID / Touch ID / passcode gate in front of the app. The only thing stored is the on/off switch (Keychain). */
export const useAppLock = create<LockState>((set, get) => ({
  enabled: false,
  locked: false,
  available: false,
  async load() {
    const available = (await LocalAuthentication.hasHardwareAsync().catch(() => false)) && (await LocalAuthentication.isEnrolledAsync().catch(() => false));
    const enabled = available && (await SecureStore.getItemAsync(KEY).catch(() => null)) === '1';
    set({ available, enabled, locked: enabled });
  },
  async setEnabled(v) {
    // someone looking through the cover must not be able to remove the lock
    if (useDecoy.getState().active) return false;
    if (v) {
      const ok = await get().unlock();
      if (!ok) return false;
    }
    await (v ? SecureStore.setItemAsync(KEY, '1') : SecureStore.deleteItemAsync(KEY)).catch(() => {});
    set({ enabled: v, locked: false });
    return true;
  },
  lock: () => get().enabled && set({ locked: true }),
  async unlock() {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock Within', fallbackLabel: 'Use passcode' }).catch(() => ({ success: false }));
    if (r.success) {
      useDecoy.setState({ active: false });
      set({ locked: false });
    }
    return r.success;
  },
}));
