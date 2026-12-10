import * as ScreenCapture from 'expo-screen-capture';
import * as SecureStore from 'expo-secure-store';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { api } from '@/lib/api';
import { setPrefs, setRoomPrefs, useChats } from '@/lib/chat/store';
import { PROFILES, scheduledProfile, type Profile, type Schedule } from './profiles';

// Privacy choices that belong to this phone. They never leave it; the account-wide ones live on the server.

export type DevicePrivacy = {
  screenshots: 'allow' | 'chats' | 'app';
  blurMedia: boolean;
  relockMinutes: number;
  autoArchiveDays: number;
  schedules: Schedule[];
  /** The profile applied by hand, and the one a schedule has switched on over it. */
  profile: string;
  scheduled: string | null;
  lockedMessages: number[];
};

const KEY = 'within.privacy.v1';
// Lock again at once unless the person chooses otherwise (also what applies before their choice has loaded).
const DEFAULTS: DevicePrivacy = { screenshots: 'allow', blurMedia: false, relockMinutes: 0, autoArchiveDays: 0, schedules: [], profile: 'standard', scheduled: null, lockedMessages: [] };

export const usePrivacy = create<DevicePrivacy>(() => DEFAULTS);

export function savePrivacy(p: Partial<DevicePrivacy>) {
  usePrivacy.setState(p);
  SecureStore.setItemAsync(KEY, JSON.stringify(usePrivacy.getState())).catch(() => {});
}

export async function loadPrivacy() {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    if (raw) usePrivacy.setState({ ...DEFAULTS, ...(JSON.parse(raw) as Partial<DevicePrivacy>) });
  } catch {
    /* defaults */
  }
}

export async function clearPrivacy() {
  usePrivacy.setState(DEFAULTS);
  await SecureStore.deleteItemAsync(KEY).catch(() => {});
}

export const toggleMessageLock = (id: number) => {
  const have = usePrivacy.getState().lockedMessages;
  savePrivacy({ lockedMessages: have.includes(id) ? have.filter((x) => x !== id) : [...have, id].slice(-500) });
};

/**
 * Blocks screenshots and screen recording while mounted (Android blocks both; iOS hides recordings and the app
 * switcher preview, and recent iOS versions blank screenshots). Nothing can stop a second camera.
 */
export function useCaptureGuard(key: string, on: boolean) {
  useEffect(() => {
    if (!on) return;
    ScreenCapture.preventScreenCaptureAsync(key).catch(() => {});
    ScreenCapture.enableAppSwitcherProtectionAsync(0.9).catch(() => {});
    return () => {
      ScreenCapture.allowScreenCaptureAsync(key).catch(() => {});
      if (usePrivacy.getState().screenshots !== 'app') ScreenCapture.disableAppSwitcherProtectionAsync().catch(() => {});
    };
  }, [key, on]);
}

export async function applyProfile(p: Profile, bySchedule = false) {
  for (const [key, audience] of Object.entries(p.rules)) await api.put(`/v1/privacy/rules/${key}`, { audience });
  await setPrefs(p.prefs);
  savePrivacy({ screenshots: p.device.screenshots, blurMedia: p.device.blurMedia, relockMinutes: p.device.relockMinutes, ...(bySchedule ? { scheduled: p.id } : { profile: p.id, scheduled: null }) });
}

let lastArchiveRun = 0;

/** Runs the phone's own rules when the app comes to the front. Nothing polls in the background. */
export async function runPrivacyRules() {
  const s = usePrivacy.getState();
  const want = scheduledProfile(s.schedules, new Date());
  const target = want ?? (s.scheduled ? s.profile : null);
  if (target && want !== s.scheduled) {
    const p = PROFILES.find((x) => x.id === target);
    if (p) await applyProfile(p, !!want).catch(() => {});
    if (!want) savePrivacy({ scheduled: null });
  }
  if (s.autoArchiveDays && Date.now() - lastArchiveRun > 6 * 3600_000) {
    lastArchiveRun = Date.now();
    const { rooms, last } = useChats.getState();
    const cutoff = Date.now() - s.autoArchiveDays * 86_400_000;
    for (const r of Object.values(rooms)) {
      const at = Date.parse(last[r.id]?.created_at ?? r.created_at);
      if (!r.mine.archived && !r.mine.pinned && !r.mine.hidden && r.unread === 0 && at < cutoff) await setRoomPrefs(r.id, { archived: true }).catch(() => {});
    }
  }
}

/** Starts running the rules; returns the cleanup. */
export function watchPrivacyRules(): () => void {
  loadPrivacy().then(() => setTimeout(() => void runPrivacyRules(), 4000));
  const sub = AppState.addEventListener('change', (st) => st === 'active' && void runPrivacyRules());
  return () => sub.remove();
}
