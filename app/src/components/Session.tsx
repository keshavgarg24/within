import * as Location from 'expo-location';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { api } from '@/lib/api';
import { registerForPush } from '@/lib/push';
import { realtime } from '@/lib/realtime';
import { currentPoint, sendPoints, startTracking, trackingPermission } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useLive } from '@/store/live';
import { useToasts } from '@/store/toasts';
import { useUi } from '@/store/ui';
import type { Point } from '@/types';

const km = (ms: number) => Math.round(ms * 3.6);

/** Everything that runs while signed in: the live socket, in-app banners, push registration and location sharing. */
export function Session() {
  const me = useAuth((s) => s.me);

  useEffect(() => {
    if (!me) return;
    realtime.start();
    const push = useToasts.getState().push;
    const off: (() => void)[] = [];

    off.push(realtime.on('loc', (d: Point, f) => f.u && useLive.getState().setPosition(f.u, d)));
    off.push(realtime.on('presence', (d: { online: boolean }, f) => f.u && useLive.getState().setOnline(f.u, d.online)));

    off.push(
      realtime.on('event', (d: any, f) => {
        const who = String(d?.data?.name ?? '');
        switch (d.kind) {
          case 'arrive':
            return push({ title: 'Arrived', body: `Someone arrived at ${d.data?.place}`, icon: 'location', href: '/' });
          case 'leave':
            return push({ title: 'Left a place', body: `Someone left ${d.data?.place}`, icon: 'walk', href: '/' });
          case 'sos':
            return push({ title: 'SOS', body: 'A circle member needs help. Open the map.', icon: 'warning', tone: 'danger', href: '/' });
          case 'crash':
            return push({ title: 'Possible crash', body: 'A circle member may have been in a crash.', icon: 'car', tone: 'danger', href: '/' });
          case 'checkin':
            return push({ title: 'Checked in', body: String(d.data?.message || 'A circle member checked in'), icon: 'checkmark-circle' });
          case 'low_battery':
            return push({ title: 'Low battery', body: `Battery is at ${d.data?.battery}%`, icon: 'battery-dead' });
          case 'join':
            return push({ title: 'New member', body: `${who} joined`, icon: 'person-add' });
        }
      }),
    );

    off.push(
      realtime.on('notif', (d: any) => {
        useUi.getState().bumpUnread();
        const name = String(d?.data?.name ?? 'Someone');
        const text: Record<string, [string, string, string]> = {
          friend_request: ['Friend request', `${name} wants to connect`, 'person-add'],
          friend_accepted: ['Friend added', `${name} accepted your request`, 'people'],
          post_like: ['New like', `${name} liked your post`, 'heart'],
          post_comment: ['New comment', `${name}: ${d?.data?.body ?? ''}`, 'chatbubble'],
        };
        const t = text[d.kind];
        if (t) push({ title: t[0], body: t[1], icon: t[2], href: '/notifications' });
      }),
    );

    off.push(
      realtime.on('msg', (d: any, f) => {
        if (f.u === me.id || useUi.getState().activeRoom === d.room_id) return;
        const body = d.kind === 'snap' ? 'Sent you a snap' : d.kind === 'image' ? 'Sent a photo' : String(d.body ?? '');
        push({ title: 'New message', body, icon: 'chatbubble-ellipses', href: `/chat/${d.room_id}` });
      }),
    );

    // "Request location": a circle member asked this phone to report where it is right now.
    off.push(
      realtime.on('ping', async () => {
        const p = await currentPoint();
        if (p) sendPoints([p]).catch(() => {});
      }),
    );

    registerForPush().catch(() => {});
    api.get<{ unread: number }>('/v1/notifications').then((r) => useUi.getState().setUnread(r.unread)).catch(() => {});
    trackingPermission().then((s) => { if (s === 'granted') startTracking(); }).catch(() => {});

    return () => {
      off.forEach((f) => f());
      realtime.stop();
    };
  }, [me?.id]);

  // Faster updates while the app is open (the background task covers the rest).
  useEffect(() => {
    if (!me) return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    const begin = async () => {
      const perm = await Location.getForegroundPermissionsAsync();
      if (perm.status !== 'granted' || sub || cancelled) return;
      sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, timeInterval: 5000, distanceInterval: 10 }, async (l) => {
        const p: Point = {
          ts: new Date(l.timestamp).toISOString(),
          lat: l.coords.latitude,
          lng: l.coords.longitude,
          accuracy: l.coords.accuracy ?? 0,
          speed: Math.max(0, l.coords.speed ?? 0),
          heading: Math.max(0, l.coords.heading ?? 0),
          battery: -1,
          charging: false,
          activity: (l.coords.speed ?? 0) > 5 ? 'driving' : (l.coords.speed ?? 0) > 0.7 ? 'walking' : 'still',
        };
        useLive.getState().setPosition(me.id, p);
        const full = await currentPointWithBattery(p);
        sendPoints([full]).catch(() => {});
      });
    };
    const end = () => {
      sub?.remove();
      sub = null;
    };
    begin();
    const s = AppState.addEventListener('change', (st) => (st === 'active' ? begin() : end()));
    return () => {
      cancelled = true;
      end();
      s.remove();
    };
  }, [me?.id]);

  return null;
}

async function currentPointWithBattery(p: Point): Promise<Point> {
  try {
    const Battery = await import('expo-battery');
    const level = Math.round((await Battery.getBatteryLevelAsync()) * 100);
    const st = await Battery.getBatteryStateAsync();
    return { ...p, battery: level, charging: st === Battery.BatteryState.CHARGING || st === Battery.BatteryState.FULL };
  } catch {
    return p;
  }
}

export { km };
