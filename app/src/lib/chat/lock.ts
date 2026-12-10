import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import { usePrivacy } from '@/lib/privacy/store';

// Locks are a gate on this phone: which chats are locked syncs with the account, but Face ID and the secret code
// never leave the device.

const CODE = 'within.vault.code';
const ARCHIVE = 'within.archive.lock';
let openUntil = new Set<string>();
let leftAt = 0;

// Unlocked things lock again once the app has been away for as long as the person chose (0 = at once).
AppState.addEventListener('change', (s) => {
  if (s === 'background') {
    leftAt = Date.now();
    if (usePrivacy.getState().relockMinutes === 0) openUntil = new Set();
  } else if (s === 'active' && leftAt && Date.now() - leftAt >= usePrivacy.getState().relockMinutes * 60_000) {
    openUntil = new Set();
  }
});

export async function authenticate(reason: string): Promise<boolean> {
  const enrolled = await LocalAuthentication.getEnrolledLevelAsync().catch(() => 0);
  if (!enrolled) return true; // a phone with no passcode has nothing to ask for
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: reason, fallbackLabel: 'Use passcode' }).catch(() => ({ success: false }));
  return r.success;
}

/** Asks once, then stays open until the person has been away for their chosen time. */
export async function unlock(what: string, reason: string): Promise<boolean> {
  if (openUntil.has(what)) return true;
  const ok = await authenticate(reason);
  if (ok) openUntil.add(what);
  return ok;
}

const hash = (code: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `within-vault:${code}`);

export const hasSecretCode = async () => !!(await SecureStore.getItemAsync(CODE));
export async function setSecretCode(code: string | null) {
  if (code) await SecureStore.setItemAsync(CODE, await hash(code));
  else await SecureStore.deleteItemAsync(CODE);
}
export async function matchesSecretCode(code: string) {
  const stored = await SecureStore.getItemAsync(CODE);
  return !!stored && code.length >= 4 && stored === (await hash(code));
}

export const archiveLocked = async () => (await SecureStore.getItemAsync(ARCHIVE)) === '1';
export const setArchiveLocked = (v: boolean) => (v ? SecureStore.setItemAsync(ARCHIVE, '1') : SecureStore.deleteItemAsync(ARCHIVE));

/** The secret code and archive lock belong to the account that set them: forget them on sign-out. */
export async function clearLocks() {
  openUntil = new Set();
  await Promise.all([SecureStore.deleteItemAsync(CODE), SecureStore.deleteItemAsync(ARCHIVE)]).catch(() => {});
}
