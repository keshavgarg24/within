import * as AppIntents from 'expo-app-intents';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { api } from '@/lib/api';
import { onCrash } from '@/lib/crash';
import { since } from '@/lib/format';
import { pushData, registerForPush, routeFor } from '@/lib/push';
import { realtime } from '@/lib/realtime';
import { endActivity, publishPeople, registerActivities, updateWidget } from '@/lib/system';
import { currentPoint, onOwnPoint, sendPoints, startTracking, watchFor } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useLive } from '@/store/live';
import { useToasts } from '@/store/toasts';
import { useUi } from '@/store/ui';
import type { Circle, Member, Point } from '@/types';

/** Everything that runs while signed in: live socket, banners, push, location, widgets and Siri. */
export function Session() {
  const me = useAuth((s) => s.me);

  useEffect(() => {
    if (!me) return;
    realtime.start();
    const push = useToasts.getState().push;
    const off: (() => void)[] = [];

    off.push(realtime.on('loc', (d: Point, f) => f.u && useLive.getState().setPosition(f.u, d)));
    off.push(realtime.on('presence', (d: { online: boolean }, f) => f.u && useLive.getState().setOnline(f.u, d.online)));
    off.push(onOwnPoint((p) => useLive.getState().setPosition(me.id, p)));
    off.push(realtime.on('watch', (d: { seconds: number }) => watchFor(d.seconds)));

    off.push(
      realtime.on('event', (d: any, f) => {
        const who = String(d?.data?.name ?? 'Someone');
        const href = f.u ? `/member/${f.u}` : '/';
        switch (d.kind) {
          case 'arrive':
            return push({ title: who, body: `Arrived at ${d.data?.place}`, icon: 'location', href });
          case 'leave':
            return push({ title: who, body: `Left ${d.data?.place}`, icon: 'walk', href });
          case 'sos':
          case 'crash':
            return push({ title: d.kind === 'sos' ? `${who} needs help` : `${who} may have crashed`, body: 'Tap to see where they are.', icon: 'warning', tone: 'danger', href });
          case 'checkin':
            return push({ title: who, body: String(d.data?.message || 'Checked in'), icon: 'checkmark-circle', href });
          case 'low_battery':
            return push({ title: who, body: `Battery is at ${d.data?.battery}%`, icon: 'battery-dead', href });
          case 'journey_start':
            return push({ title: who, body: `On the way to ${d.data?.destination}`, icon: 'car', href });
          case 'journey_end':
            if (f.u) endActivity(f.u);
            return d.data?.arrived ? push({ title: who, body: `Arrived at ${d.data?.destination}`, icon: 'flag', href }) : undefined;
          case 'pet_care':
            return push({ title: String(d.data?.pet), body: `${who} logged ${d.data?.care}`, icon: 'paw' });
          case 'gathering':
            return push({ title: who, body: `New event: ${d.data?.title}`, icon: 'calendar' });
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

    // Tapping a notification opens the right screen, also when it launched the app.
    const open = (r: Notifications.NotificationResponse) => {
      const href = routeFor(pushData(r.notification));
      if (href) router.push(href as never);
    };
    const tap = Notifications.addNotificationResponseReceivedListener(open);
    Notifications.getLastNotificationResponseAsync().then((r) => {
      if (r) {
        open(r);
        Notifications.clearLastNotificationResponseAsync();
      }
    });
    off.push(() => tap.remove());
    off.push(onCrash((visible) => visible && router.push('/sos?mode=crash' as never)));
    off.push(registerActivities());

    registerForPush().catch(() => {});
    api.get<{ unread: number }>('/v1/notifications').then((r) => useUi.getState().setUnread(r.unread)).catch(() => {});
    startTracking().catch(() => {});
    refreshSystem(me.id);
    const app = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      startTracking().catch(() => {});
      refreshSystem(me.id);
    });
    off.push(() => app.remove());

    return () => {
      off.forEach((f) => f());
      realtime.stop();
    };
  }, [me?.id]);

  // Siri ("check in", "SOS", "where is ...")
  AppIntents.useAppIntents(async (pending) => {
    for (const intent of pending) {
      await AppIntents.removePendingInvocationAsync(intent.id);
      if (!useAuth.getState().me || Date.now() - intent.createdAt > 120_000) continue;
      if (intent.name === 'checkIn') router.push('/safety?do=checkin' as never);
      if (intent.name === 'sos') router.push('/sos' as never);
      if (intent.name === 'journey') router.push('/journey' as never);
      if (intent.name === 'findPerson') router.push(`/member/${String(intent.params.id)}` as never);
    }
  });

  return null;
}

/** Keeps the home screen widget and Siri's list of people current. */
async function refreshSystem(myId: string) {
  try {
    const circles = await api.get<Circle[]>('/v1/circles');
    const circle = circles.find((c) => c.id === useUi.getState().circleId) ?? circles[0];
    if (!circle) return updateWidget({ circle: '', people: [] });
    const members = await api.get<Member[]>(`/v1/circles/${circle.id}/members`);
    const others = members.filter((m) => m.user.id !== myId);
    updateWidget({
      circle: circle.name,
      people: others.map((m) => ({
        name: m.user.display_name.split(' ')[0]!,
        where: !m.sharing ? 'Paused' : m.place ? m.place.name : m.since ? since(m.since).replace('Since', 'Out since') : 'Unknown',
        battery: m.location?.battery ?? -1,
      })),
    });
    publishPeople(others.map((m) => ({ id: m.user.id, title: m.user.display_name })));
  } catch {
    /* offline: keep what the widget shows */
  }
}
