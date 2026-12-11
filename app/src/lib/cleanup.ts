import { Image } from 'expo-image';
import { clearMediaCache } from './api';
import { clearCache } from './cache';
import { forgetSaved } from './emoji/saved';
import { useDecoy } from './decoy';
import { stopChats } from './chat/store';
import { clearPrivacy } from './privacy/store';
import { clearLocks } from './chat/lock';
import { clearSaved } from '@/store/saved';
import { googleSignOut } from './google';
import { unregisterPush } from './push';
import { revokeSiri, updateWidget } from './system';
import { stopTracking } from './tracking';

/**
 * Everything that must stop or be forgotten when a person signs out (or the server locks the account):
 * location tracking, push registration, Siri access, the home screen widget and every cached picture.
 * Nothing about the person stays on the phone except what iOS needs to show the empty widget.
 */
export async function wipeLocalSession() {
  await stopTracking().catch(() => {});
  await unregisterPush().catch(() => {});
  await revokeSiri().catch(() => {});
  await googleSignOut();
  updateWidget({ circle: '', people: [] });
  clearMediaCache();
  clearCache();
  forgetSaved();
  await useDecoy.getState().clear();
  await clearPrivacy();
  await clearSaved();
  await clearLocks();
  await stopChats(true).catch(() => {}); // the local chat database and downloaded media go too
  Image.clearMemoryCache().catch(() => {});
  Image.clearDiskCache().catch(() => {});
}
