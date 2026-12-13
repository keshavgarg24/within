import * as AppIntents from 'expo-app-intents';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { api } from '@/lib/api';
import { followSeasonIcon } from '@/lib/appIcon';
import { initCalls } from '@/lib/call/engine';
import { watchPrivacyRules } from '@/lib/privacy/store';
import { startChats, useChats } from '@/lib/chat/store';
import { warmKeyboard } from '@/lib/chat/warm';
import { previewText, roomTitle } from '@/lib/chat/text';
import { onCrash } from '@/lib/crash';
import { since } from '@/lib/format';
import { handleNotificationAction, pushData, registerForPush, routeFor, syncBadge } from '@/lib/push';
import { askToKeepRunning } from '@/lib/keepRunning';
import { isOnboarded } from '@/lib/onboarding';
import { realtime } from '@/lib/realtime';
import { endActivity, provisionSiri, publishPeople, registerActivities, updateWidget } from '@/lib/system';
import { currentPoint, onOwnPoint, reportDeviceState, sendPoints, startTracking, syncGeofences, watchFor } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useFlags } from '@/store/flags';
import { useLive } from '@/store/live';
import type { Season } from '@/store/season';
import { useSettings } from '@/store/settings';
import { useToasts } from '@/store/toasts';
import { prepareMap } from '@/lib/mapStyle';
import { usePeople } from '@/store/people';
import { maybeAskNotifications, maybeSuggestPlace, type PlaceIdea } from '@/store/prompts';
import { useUi } from '@/store/ui';
import type { Circle, Member, Point } from '@/types';

/** Everything that runs while signed in: live socket, banners, push, location, widgets and Siri. */
export function Session() {
  const me = useAuth((s) => s.me);

  useEffect(() => {
    if (!me) return;
    realtime.start();
    warmKeyboard();
    if (Platform.OS === 'android') setTimeout(() => prepareMap(), 800); // the map's style is fetched and kept before it is needed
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
          case 'drive_start':
            return push({ title: who, body: 'Started driving', icon: 'car', href });
          case 'drive_end':
            return push({ title: who, body: `Finished a ${((d.data?.distance_m ?? 0) / 1000).toFixed(1)} km drive`, icon: 'flag', href });
          case 'speeding':
            return push({ title: who, body: `Travelling at ${d.data?.kmh} km/h`, icon: 'speedometer', tone: 'danger', href });
          case 'meetup':
            return push({ title: who, body: `Wants to meet at ${d.data?.place}`, icon: 'flag', href: `/meetup?circle=${d.circle_id}` });
          case 'meetup_arrive':
            return push({ title: who, body: `Arrived at ${d.data?.place}`, icon: 'checkmark-circle', href: `/meetup?circle=${d.circle_id}` });
          case 'overdue':
            return push({ title: `${who} has not arrived`, body: `Expected at ${d.data?.destination}`, icon: 'warning', tone: 'danger', href });
          case 'location_off':
            return push({ title: who, body: 'Turned off location services', icon: 'location-outline', href });
          case 'phone_off':
            return push({ title: who, body: 'Phone may be off or out of signal', icon: 'power', href });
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
          checkin_request: ['Check-in request', `${name} would like you to check in`, 'shield-checkmark'],
          join_request: ['Join request', `${name} asked to join`, 'person-add'],
          story_react: ['Story reaction', `${name} reacted ${d?.data?.emoji ?? ''} to your story`, 'happy'],
          limit: ['Limit request', String(d?.data?.status ? `Your request was ${d.data.status}` : 'About your limits'), 'speedometer'],
          role: ['Space role', 'Your role in a space changed', 'ribbon'],
          removed: ['Removed from space', String(d?.data?.circle ?? ''), 'exit'],
          join_approved: ['Join request', d?.data?.approved ? 'You were let in' : 'Your request was declined', 'people'],
          post_like: ['New like', `${name} liked your post`, 'heart'],
          post_comment: ['New comment', `${name}: ${d?.data?.body ?? ''}`, 'chatbubble'],
        };
        const t = text[d.kind];
        if (t) push({ title: t[0], body: t[1], icon: t[2], href: '/notifications' });
      }),
    );

    startChats(me.id).catch((e) => console.warn('chat database', e));
    off.push(initCalls());
    off.push(watchPrivacyRules());
    off.push(
      realtime.on('msg', (d: any, f) => {
        const room = useChats.getState().rooms[d.room_id];
        if (f.u === me.id || useUi.getState().activeRoom === d.room_id || d.kind === 'system' || d.meta?.silent) return;
        // hidden and muted chats stay quiet; others show only as much as the person chose
        if (room?.mine.hidden || (room?.mine.muted_until && !d.mentions?.includes(me.id))) return;
        const content = useChats.getState().prefs.notification_content;
        const preview = room?.mine.preview ?? 'full';
        const show = content === 'full' && preview === 'full';
        const named = content !== 'hidden' && preview !== 'none';
        push({ title: room && named ? roomTitle(room, me.id) : 'New message', body: show ? previewText(d) : 'New message', icon: 'chatbubble-ellipses', href: `/chat/${d.room_id}` });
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
    const open = async (r: Notifications.NotificationResponse) => {
      if (r.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER && (await handleNotificationAction(r))) return;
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
    // a message or alert that arrives while the app is open: a small banner with the sender's picture
    const shown = Notifications.addNotificationReceivedListener((n) => {
      const c = n.request.content;
      const d = pushData(n);
      if (!c.title && !c.body) return;
      if (d.type === 'sos' || d.type === 'crash' || d.type === 'crash_check' || d.type === 'overdue') return;
      if (d.room_id && useUi.getState().activeRoom === d.room_id) return;
      const who = d.user_id ? usePeople.getState().byId[d.user_id] : undefined;
      const href = routeFor(d);
      push({ title: c.title ?? '', body: c.body ?? undefined, icon: d.room_id ? 'chatbubble' : 'notifications', href: href ?? undefined, avatar: who ? { name: who.display_name, key: who.avatar_key } : c.title ? { name: c.title } : undefined });
    });
    off.push(() => shown.remove());

    // new accounts see the welcome screens first (the root layout shows them), which ask for permissions at the right moment
    isOnboarded(me.id).then((done) => {
      if (done && !useAuth.getState().needsName) {
        registerForPush().then(() => reportDeviceState()).catch(() => {});
        setTimeout(() => void maybeAskNotifications(true), 25_000); // a calm nudge, well after the app has opened
        setTimeout(() => void maybeSuggestPlace(() => api.get<PlaceIdea[]>('/v1/place-suggestions')), 45_000);
        // once per launch, if there is a spot worth adding to the places journal
        setTimeout(() => {
          api.get<{ together: boolean; minutes: number }[]>('/v1/visited-suggestions').then((s) => {
            if (s.length) push({ title: s[0]!.together ? 'You went somewhere together' : 'Add a place you have been?', body: 'Tap to add it to your places, with photos.', icon: 'location', href: '/visited' });
          }).catch(() => {});
        }, 60_000);
      }
    });
    useSettings.getState().load();
    provisionSiri();
    startTracking().then((state) => {
      // once, after location is allowed: ask the phone not to put the app to sleep
      if (state === 'granted') setTimeout(() => void askToKeepRunning(), 4000);
      return reportDeviceState();
    }).catch(() => {});
    refreshSystem(me.id);
    const app = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      startTracking().then(() => reportDeviceState()).catch(() => {});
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
      if (intent.name === 'openChats') router.push('/(tabs)/chat' as never);
      if (intent.name === 'openMap') router.push('/' as never);
      if (intent.name === 'liveLink') router.push('/share-links' as never);
      if (intent.name === 'messagePerson') {
        const uid = String(intent.params.id);
        api.post<{ id: string }>('/v1/rooms', { kind: 'dm', user_ids: [uid] }).then((r) => router.push(`/chat/${r.id}` as never)).catch(() => router.push('/(tabs)/chat' as never));
      }
      if (intent.name === 'findPerson') router.push(`/member/${String(intent.params.id)}` as never);
    }
  });

  return null;
}

/** Keeps the home screen widget and Siri's list of people current. */
async function refreshSystem(myId: string) {
  try {
    const boot = await api.get<{ circles: Circle[]; unread_notifications: number; badge: number; flags?: Record<string, boolean>; season?: Season | null; config?: Record<string, string> }>('/v1/bootstrap');
    useFlags.getState().apply({ flags: boot.flags, season: boot.season, config: boot.config });
    // the console can pin one icon; otherwise the festival calendar decides
    followSeasonIcon(boot.config?.app_icon || boot.season?.icon);
    useUi.getState().setUnread(boot.unread_notifications);
    syncBadge(boot.badge);
    const circles = boot.circles;
    const circle = circles.find((c) => c.id === useUi.getState().circleId) ?? circles[0];
    if (!circle) return updateWidget({ circle: '', people: [] });
    const places = await api.get<{ id: string; lat: number; lng: number; radius: number }[]>(`/v1/circles/${circle.id}/places`).catch(() => []);
    syncGeofences(places);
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
