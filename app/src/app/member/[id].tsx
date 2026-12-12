import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { EVENT_KINDS, EventRow } from '@/components/driving';
import { Glass } from '@/components/Glass';
import { CircleMap } from '@/components/map/CircleMap';
import type { MapHandle, MapPerson } from '@/components/map/types';
import { MapTypeSheet } from '@/components/MapTypeSheet';
import { Battery, useWhere } from '@/components/MemberRow';
import { MapSheet } from '@/components/MapSheet';
import { Timeline } from '@/components/Timeline';
import { Button, Card, Row, Toggle, type IconName } from '@/components/ui';
import { useCircle } from '@/hooks/useCircle';
import { useQuery } from '@/hooks/useQuery';
import { useWatch } from '@/hooks/useWatch';
import { sendDraft } from '@/lib/chat/store';
import { api } from '@/lib/api';
import { duration, since } from '@/lib/format';
import { directions, distance, roughEta } from '@/lib/geo';
import { usePinned } from '@/store/pinned';
import { PersonAlerts } from '@/components/PersonAlerts';
import { weekStart } from '@/lib/week';
import { useAuth } from '@/store/auth';
import { useLive } from '@/store/live';
import { useToasts } from '@/store/toasts';
import { useUi } from '@/store/ui';
import { type, useFullHeight, useTheme } from '@/theme';
import type { MemberDriving, Segment } from '@/types';

const QUICK = ['❤️ Love ya!', '⌚ ETA?', "👋 What's up?", '📍 Where are you?', '🏠 Come home'];

export default function MemberScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const height = useFullHeight();
  const me = useAuth((s) => s.me)!;
  const mine = useLive((s) => s.positions[me.id]);
  const { circle, members, places } = useCircle();
  const { mapType, showPlaces } = useUi();
  const m = members.find((x) => x.user.id === id);
  const isMe = id === me.id;
  const where = useWhere(m);
  const map = useRef<MapHandle>(null);
  const [layers, setLayers] = useState(false);
  const [days, setDays] = useState(3);

  useWatch(isMe ? null : id);

  const timeline = useQuery(() => {
    const from = new Date(Date.now() - days * 86400_000);
    from.setHours(0, 0, 0, 0);
    return api.get<Segment[]>(`/v1/users/${id}/timeline?from=${from.toISOString()}&to=${new Date().toISOString()}`);
  }, [id, days]);
  const driving = useQuery(
    () => (circle ? api.get<MemberDriving[]>(`/v1/circles/${circle.id}/driving?start=${weekStart().toISOString()}`) : Promise.resolve([] as MemberDriving[])),
    [circle?.id],
  );
  const week = driving.data?.find((d) => d.user_id === id);

  const [personSheet, setPersonSheet] = useState(false);
  const l = m?.location;
  const pinnedHere = usePinned((s) => (circle ? s.byCircle[circle.id] === id : false));
  const people = useMemo<MapPerson[]>(
    () =>
      m && l
        ? [{ id, name: m.user.display_name, avatarKey: m.user.avatar_key, lat: l.lat, lng: l.lng, battery: l.battery, charging: l.charging, heading: l.heading, speed: l.speed, selected: true, bubble: isMe ? undefined : m.bubble?.radius }]
        : [],
    [m, l?.lat, l?.lng, l?.battery, l?.heading, l?.speed],
  );
  // follow them as they move
  useEffect(() => {
    if (l) map.current?.focus(l);
  }, [l?.lat, l?.lng]);

  const away = l && mine && !isMe ? distance(mine, l) : null;

  const text = async (body?: string) => {
    const room = await api.post<{ id: string }>('/v1/rooms', { kind: 'dm', user_ids: [id] });
    if (!body) return router.push(`/chat/${room.id}`);
    await sendDraft(room.id, { kind: 'text', body }); // through the chat outbox, so it is encrypted like any message
    useToasts.getState().push({ title: 'Sent', body, icon: 'checkmark-circle', href: `/chat/${room.id}` });
  };

  const notify = async () => {
    if (!circle) return;
    try {
      await api.post(`/v1/circles/${circle.id}/members/${id}/ping`);
      useToasts.getState().push({ title: 'Asked for an update', body: `${m?.user.display_name}'s phone will report in.`, icon: 'navigate' });
    } catch {
      useToasts.getState().push({ title: 'Try again in a moment', icon: 'time' });
    }
  };

  const askCheckIn = async () => {
    if (!circle) return;
    try {
      await api.post(`/v1/circles/${circle.id}/members/${id}/checkin-request`);
      useToasts.getState().push({ title: 'Asked', body: `${m?.user.display_name} will get a check-in request.`, icon: 'paper-plane' });
    } catch {
      useToasts.getState().push({ title: 'Try again in a few minutes', icon: 'time' });
    }
  };

  const setAlerts = async (v: boolean) => {
    await api.put(`/v1/users/${id}/alerts`, { place_alerts: v });
  };
  const [alerts, setAlertsState] = useState(true);
  useEffect(() => setAlertsState(m?.place_alerts ?? true), [m?.place_alerts]);

  const action = (icon: IconName, label: string, onPress: () => void) => (
    <Glass key={label} onPress={onPress} label={label} style={{ height: 52, borderRadius: 26, paddingHorizontal: 18, flexDirection: 'row', gap: 8 }}>
      <Ionicons name={icon} size={20} color={t.text} />
      <Text style={{ color: t.text, fontWeight: '800' }}>{label}</Text>
    </Glass>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CircleMap ref={map} mapType={mapType} people={people} places={showPlaces ? places : []} bottomInset={height * 0.45} />
      <View style={{ position: 'absolute', top: insets.top + 4, left: 14 }}>
        <Glass onPress={() => router.back()} label="Back" style={{ width: 52, height: 52, borderRadius: 20 }}>
          <Ionicons name="chevron-back" size={26} color={t.text} />
        </Glass>
      </View>
      <View style={{ position: 'absolute', top: insets.top + 4, right: 14 }}>
        <Glass onPress={() => setLayers(true)} label="Map type" style={{ width: 52, height: 52, borderRadius: 20 }}>
          <Ionicons name="layers-outline" size={24} color={t.text} />
        </Glass>
      </View>

      <MapSheet
        snapPoints={['24%', '50%', '90%']}
        index={1}
        contentInset={insets.bottom + 72}
        header={
          <View style={{ paddingHorizontal: 22, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {m ? <Avatar name={m.user.display_name} avatarKey={m.user.avatar_key} size={52} /> : null}
            <Text numberOfLines={1} style={[type.title, { color: t.text, flexShrink: 1 }]}>{isMe ? 'You' : m?.user.display_name ?? '…'}</Text>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: m?.online || isMe ? t.success : t.border }} />
            <View style={{ flex: 1 }} />
            {m ? <Battery m={m} large /> : null}
          </View>
        }
      >
        <View style={{ paddingHorizontal: 6, gap: 4 }}>
          <Text style={[type.h1, { color: t.text }]}>{where}</Text>
          {m?.since ? <Text style={[type.body, { color: t.textDim }]}>{since(m.since)}</Text> : null}
          {away !== null ? <Text style={[type.small, { color: t.textDim }]}>{(away / 1000).toFixed(1)} km from you</Text> : null}
        </View>

        {!isMe ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {QUICK.map((q) => (
              <Pressable key={q} onPress={() => text(q)} style={{ paddingHorizontal: 16, height: 44, borderRadius: 22, backgroundColor: t.surface, justifyContent: 'center' }}>
                <Text style={{ color: t.text, fontWeight: '700' }}>{q}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {!isMe ? (
          <Card style={{ padding: 4 }}>
            <Row icon="notifications" title="Place alerts" subtitle="Tell me when they arrive or leave" right={<Toggle value={alerts} onChange={(v) => { setAlertsState(v); setAlerts(v).catch(() => setAlertsState(!v)); }} />} />
          </Card>
        ) : null}

        {week ? (
          <Card style={{ gap: 14 }}>
            <Text style={[type.h2, { color: t.text }]}>This week's drives</Text>
            <Text style={[type.small, { color: t.textDim }]}>{week.week.drives} drives · {(week.week.distance_m / 1000).toFixed(1)} km · top {Math.round(week.week.max_speed * 3.6)} km/h</Text>
            {EVENT_KINDS.map(([k, label, icon, color]) => (
              <EventRow key={k} icon={icon} color={color} label={label} now={week.week[k as 'speeding']} before={week.previous[k as 'speeding']} />
            ))}
          </Card>
        ) : null}

        {timeline.loading ? <ActivityIndicator color={t.accent} /> : null}
        {timeline.error ? <Text style={[type.small, { color: t.textDim, textAlign: 'center' }]}>{timeline.error}</Text> : null}
        {timeline.data?.length === 0 ? <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>No history yet. It builds up as they move.</Text> : null}
        <Timeline segments={timeline.data ?? []} userId={id} circleId={circle?.id} />
        {days < 30 ? <Button title="Show earlier days" variant="soft" onPress={() => setDays(Math.min(30, days + 7))} /> : null}
      </MapSheet>

      {!isMe && m ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 10 }} contentContainerStyle={{ paddingHorizontal: 14, gap: 10 }}>
          {circle && !isMe && l ? action(pinnedHere ? 'pin' : 'pin-outline', pinnedHere ? 'Pinned' : 'Pin', () => usePinned.getState().pin(circle.id, pinnedHere ? null : id)) : null}
          {!isMe ? action('notifications-outline', 'Alerts', () => setPersonSheet(true)) : null}
          {l ? action('navigate', away !== null ? duration(roughEta(away) * 1000) : 'Directions', () => directions(l.lat, l.lng, m.user.display_name)) : null}
          {m.user.phone ? action('call-outline', 'Call', () => Linking.openURL(`tel:${m.user.phone!.replace(/[^+\d]/g, '')}`)) : null}
          {action('chatbubble-outline', 'Text', () => text())}
          {action('alarm-outline', 'Notify', notify)}
          {action('shield-checkmark-outline', 'Check in', askCheckIn)}
        </ScrollView>
      ) : null}
      <MapTypeSheet visible={layers} onClose={() => setLayers(false)} />
      <PersonAlerts id={id} name={m?.user.display_name ?? 'this person'} visible={personSheet} onClose={() => setPersonSheet(false)} />
    </View>
  );
}
