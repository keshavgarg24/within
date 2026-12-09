import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { api } from './api';
import { currentPoint, sendPoints, watchFor } from './tracking';

const BG_PUSH_TASK = 'within-silent-push';

// The app draws its own banners while open; only emergencies also use the system banner.
Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const d = pushData(n);
    const urgent = d.type === 'sos' || d.type === 'crash' || d.type === 'crash_check';
    return { shouldShowBanner: urgent, shouldShowList: urgent, shouldPlaySound: urgent, shouldSetBadge: false };
  },
});

/** Custom keys arrive in different places for APNs, FCM and local notifications. */
export function pushData(raw: unknown): { type?: string; user_id?: string; circle_id?: string; room_id?: string } {
  const seen = new Set<unknown>();
  const find = (v: any, depth: number): any => {
    if (typeof v === 'string' && v.startsWith('{')) {
      try {
        v = JSON.parse(v);
      } catch {
        return null;
      }
    }
    if (!v || typeof v !== 'object' || depth > 5 || seen.has(v)) return null;
    seen.add(v);
    if (typeof v.type === 'string' && v.type !== 'push') return v;
    for (const child of Object.values(v)) {
      const hit = find(child, depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  return find(raw, 0) ?? {};
}

/** Where tapping a notification should go. */
export function routeFor(d: ReturnType<typeof pushData>): string | null {
  if (d.room_id) return `/chat/${d.room_id}`;
  if (d.type === 'crash_check') return '/sos?mode=crash';
  if (d.user_id) return `/member/${d.user_id}`;
  if (d.type?.startsWith('friend') || d.type?.startsWith('post')) return '/notifications';
  return d.type ? '/' : null;
}

// "Where are you?" and "someone is watching" wake the app silently, even when it is closed.
TaskManager.defineTask(BG_PUSH_TASK, async ({ data }) => {
  const d = pushData(data);
  if (d.type !== 'ping' && d.type !== 'watch') return;
  if (d.type === 'watch') watchFor(45);
  const p = await currentPoint();
  if (p) await sendPoints([p]).catch(() => {});
});

let token: string | null = null;

/** Registers this phone's native push token (APNs on iOS, FCM on Android) with the server. */
export async function registerForPush(): Promise<'ok' | 'denied' | 'unsupported'> {
  if (!Device.isDevice) return 'unsupported'; // simulators have no push token
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'Within', importance: Notifications.AndroidImportance.HIGH, lightColor: '#a63d60' });
  }
  let perm = await Notifications.getPermissionsAsync();
  if (perm.status !== 'granted') perm = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } });
  if (perm.status !== 'granted') return 'denied';
  await Notifications.registerTaskAsync(BG_PUSH_TASK).catch(() => {});
  token = String((await Notifications.getDevicePushTokenAsync()).data);
  await api.put('/v1/me/device', { platform: Platform.OS === 'ios' ? 'ios' : 'android', push_token: token });
  return 'ok';
}

/** Called before sign-out so this phone stops receiving the family's alerts. */
export async function unregisterPush() {
  if (token) await api.del('/v1/me/device', { push_token: token }).catch(() => {});
  token = null;
}
