import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { useUi } from '@/store/ui';
import { readCache } from './cache';
import { api } from './api';
import { currentPoint, sendPoints, watchFor } from './tracking';

const BG_PUSH_TASK = 'within-silent-push';

// The app draws its own banners while open; only emergencies also use the system banner.
// While the app is open a notification still appears, unless it is about the chat already on screen.
Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const d = pushData(n);
    const urgent = d.type === 'sos' || d.type === 'crash' || d.type === 'crash_check' || d.type === 'overdue';
    const reading = !!d.room_id && useUi.getState().activeRoom === d.room_id;
    const silent = !n.request.content.title && !n.request.content.body;
    const show = urgent || (!reading && !silent);
    // the app's own quiet banner (with the sender's picture) covers everything but emergencies
    return { shouldShowBanner: urgent, shouldShowList: !silent, shouldPlaySound: show, shouldSetBadge: !silent };
  },
});

export type PushData = { link?: string; type?: string; user_id?: string; circle_id?: string; room_id?: string; meetup_id?: string; event_id?: string; lat?: string; lng?: string };

/** Custom keys arrive in different places for APNs, FCM and local notifications. */
export function pushData(raw: unknown): PushData {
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
export function routeFor(d: PushData): string | null {
  // a notification from the team may name a screen; only screens inside the app are accepted
  if (d.link && ['/', '/chat', '/feed', '/safety', '/driving', '/notifications', '/settings', '/settings/chat-privacy', '/settings/support', '/join', '/friends', '/visited', '/share-links', '/contacts', '/(tabs)/feed'].includes(d.link)) return d.link;
  switch (d.type) {
    case 'place_idea':
      return d.circle_id && d.lat && d.lng ? `/place?circle=${d.circle_id}&lat=${d.lat}&lng=${d.lng}` : '/';
    case 'crash_check':
      return '/sos?mode=crash';
    case 'friend_request':
    case 'friend_accepted':
    case 'post_like':
    case 'post_comment':
    case 'story_react':
    case 'broadcast':
    case 'limit':
    case 'join_approved':
    case 'role':
    case 'removed':
      return '/notifications';
    case 'join_request':
      return d.circle_id ? `/circle/${d.circle_id}` : '/notifications';
    case 'meetup':
    case 'meetup_arrive':
      return d.circle_id ? `/meetup?circle=${d.circle_id}` : '/';
    case 'reminder':
    case 'gathering':
    case 'pet_care':
    case 'list':
    case 'circle_update':
      return d.circle_id ? `/circle/${d.circle_id}` : '/';
    case 'digest':
    case 'drive_report':
      return '/driving';
    case 'checkin_request':
      return '/safety?do=checkin';
    case 'new_post':
      return '/feed';
    case 'new_story':
      return '/chat';
  }
  if (d.room_id) return `/chat/${d.room_id}`;
  if (d.user_id) return `/member/${d.user_id}`;
  return d.type ? '/' : null;
}

// "Where are you?" and "someone is watching" wake the app silently, even when it is closed.
TaskManager.defineTask(BG_PUSH_TASK, async ({ data }) => {
  const d = pushData(data);
  if (d.type === 'msg') {
    // A message arrived while the app was closed: fetch it now, which also tells the sender it was delivered.
    try {
      const { useAuth } = await import('@/store/auth');
      const me = useAuth.getState().me ?? readCache<{ id: string }>('me');
      if (me) {
        const chats = await import('./chat/store');
        await chats.startChats(me.id);
        await chats.syncChats();
      }
    } catch {
      /* the push itself already showed it */
    }
    return;
  }
  if (d.type !== 'ping' && d.type !== 'watch') return;
  if (d.type === 'watch') watchFor(45);
  const p = await currentPoint();
  if (p) await sendPoints([p]).catch(() => {});
});

const CHANNELS: [string, string, string, Notifications.AndroidImportance][] = [
  ['safety', 'Safety alerts', 'SOS, crashes, check-ins and overdue journeys', Notifications.AndroidImportance.MAX],
  ['battery', 'Battery', 'Low battery warnings', Notifications.AndroidImportance.HIGH],
  ['places', 'Places and meetups', 'Arrivals, departures and meetups', Notifications.AndroidImportance.HIGH],
  ['driving', 'Driving', 'Drives and fast driving', Notifications.AndroidImportance.DEFAULT],
  ['messages', 'Messages', 'Chat messages and reactions', Notifications.AndroidImportance.HIGH],
  ['friends', 'Friends and feed', 'Requests, posts, likes and comments', Notifications.AndroidImportance.DEFAULT],
  ['circle', 'Space activity', 'People joining, journeys, events and lists', Notifications.AndroidImportance.DEFAULT],
  ['reminders', 'Reminders', 'Upcoming events', Notifications.AndroidImportance.DEFAULT],
  ['digest', 'Weekly digest', 'Your week with Within', Notifications.AndroidImportance.LOW],
  ['news', 'News and tips', 'Announcements from Within', Notifications.AndroidImportance.DEFAULT],
  ['general', 'Within', 'Everything else', Notifications.AndroidImportance.DEFAULT],
];

/** Action buttons shown on notifications (iOS categories). */
async function registerCategories() {
  const act = (identifier: string, buttonTitle: string, o: Partial<Notifications.NotificationAction['options']> = {}, textInput?: { submitButtonTitle: string; placeholder: string }) =>
    ({ identifier, buttonTitle, options: { opensAppToForeground: false, ...o }, ...(textInput ? { textInput } : {}) }) as Notifications.NotificationAction;
  await Promise.all([
    Notifications.setNotificationCategoryAsync('message', [act('reply', 'Reply', {}, { submitButtonTitle: 'Send', placeholder: 'Message' }), act('open', 'Open', { opensAppToForeground: true })]),
    Notifications.setNotificationCategoryAsync('sos', [act('open', 'See where', { opensAppToForeground: true })]),
    Notifications.setNotificationCategoryAsync('checkin_request', [act('imok', "I'm OK"), act('open', 'Open', { opensAppToForeground: true })]),
    Notifications.setNotificationCategoryAsync('friend_request', [act('accept', 'Accept'), act('open', 'View', { opensAppToForeground: true })]),
    Notifications.setNotificationCategoryAsync('join_request', [act('approve', 'Let in'), act('decline', 'Decline', { isDestructive: true })]),
  ]).catch(() => {});
}

/** Runs the button the person tapped on a notification, without opening the app. Returns true when handled. */
export async function handleNotificationAction(r: Notifications.NotificationResponse): Promise<boolean> {
  const d = pushData(r.notification);
  const id = r.actionIdentifier;
  try {
    if (id === 'reply' && d.room_id && r.userText?.trim()) {
      // always through the chat engine and its outbox, so a reply typed here is encrypted like any other
      const chats = await import('./chat/store');
      const { useAuth } = await import('@/store/auth');
      const me = useAuth.getState().me ?? readCache<{ id: string }>('me');
      if (!me) return false;
      await chats.startChats(me.id);
      await chats.sendDraft(d.room_id, { kind: 'text', body: r.userText.trim() });
      return true;
    }
    if (id === 'imok' && d.circle_id) {
      const p = await currentPoint();
      await api.post(`/v1/circles/${d.circle_id}/checkin`, { message: "I'm safe", ...(p ? { lat: p.lat, lng: p.lng } : {}) });
      return true;
    }
    if (id === 'accept' && d.user_id) {
      await api.post(`/v1/friends/${d.user_id}/accept`);
      return true;
    }
    if ((id === 'approve' || id === 'decline') && d.circle_id && d.user_id) {
      await api.post(`/v1/circles/${d.circle_id}/requests/${d.user_id}`, { approve: id === 'approve' });
      return true;
    }
  } catch {
    /* the person can still open the app and do it there */
  }
  return false;
}

let token: string | null = null;

/** Registers this phone's native push token (APNs on iOS, FCM on Android) with the server. */
export async function registerForPush(): Promise<'ok' | 'denied' | 'unsupported'> {
  if (!Device.isDevice) return 'unsupported'; // simulators have no push token
  if (Platform.OS === 'android') {
    await Promise.all(CHANNELS.map(([id, name, description, importance]) => Notifications.setNotificationChannelAsync(id, { name, description, importance, sound: 'within.wav', lightColor: '#a63d60' })));
  }
  let perm = await Notifications.getPermissionsAsync();
  if (perm.status !== 'granted') perm = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true, allowProvisional: false } });
  if (perm.status !== 'granted') return 'denied';
  await registerCategories();
  await Notifications.registerTaskAsync(BG_PUSH_TASK).catch(() => {});
  try {
    token = String((await Notifications.getDevicePushTokenAsync()).data);
  } catch {
    return 'unsupported'; // e.g. an Android build without Firebase configured
  }
  await api.put('/v1/me/device', { platform: Platform.OS === 'ios' ? 'ios' : 'android', push_token: token });
  return 'ok';
}

/** The icon badge follows what is unread on the server. */
export async function syncBadge(n: number) {
  await Notifications.setBadgeCountAsync(Math.max(0, n)).catch(() => {});
}

/** Called before sign-out so this phone stops receiving the family's alerts. */
export async function unregisterPush() {
  if (token) await api.del('/v1/me/device', { push_token: token }).catch(() => {});
  token = null;
  await syncBadge(0);
}
