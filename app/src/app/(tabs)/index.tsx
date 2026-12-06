import { Ionicons } from '@expo/vector-icons';
import { Camera, CameraRef, Map, ViewAnnotation } from '@maplibre/maplibre-react-native';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { Button, Pill } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { MAP_STYLE } from '@/lib/config';
import { ago, motion } from '@/lib/format';
import { realtime } from '@/lib/realtime';
import { currentPoint, requestTracking, startTracking, trackingPermission, TrackingState } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useLive } from '@/store/live';
import { useToasts } from '@/store/toasts';
import { useUi } from '@/store/ui';
import { radius, space, TAB_BAR_SPACE, type, useTheme } from '@/theme';
import type { Circle, Member, Point } from '@/types';

export default function MapScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const camera = useRef<CameraRef>(null);
  const positions = useLive((s) => s.positions);
  const online = useLive((s) => s.online);
  const { circleId, setCircle, unread } = useUi();
  const [switcher, setSwitcher] = useState(false);
  const [perm, setPerm] = useState<TrackingState | null>(null);

  const circles = useQuery(() => api.get<Circle[]>('/v1/circles'), []);
  const active = circles.data?.find((c) => c.id === circleId) ?? circles.data?.[0];
  const members = useQuery(() => (active ? api.get<Member[]>(`/v1/circles/${active.id}/members`) : Promise.resolve([] as Member[])), [active?.id]);

  // Keep the lists fresh when the server tells us membership or sharing changed.
  useEffect(() => {
    const refresh = () => {
      circles.refetch();
      members.refetch();
    };
    const offs = [realtime.on('open', refresh), realtime.on('sharing', refresh), realtime.on('member_left', refresh), realtime.on('event', (d: any) => d?.kind === 'join' && refresh())];
    return () => offs.forEach((f) => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id]);

  useEffect(() => {
    trackingPermission().then(setPerm);
  }, []);

  const pointOf = useCallback((m: Member): Point | null => positions[m.user.id] ?? m.location, [positions]);

  const placed = useMemo(() => (members.data ?? []).map((m) => ({ m, p: pointOf(m) })).filter((x): x is { m: Member; p: Point } => !!x.p), [members.data, pointOf]);

  const fly = (p: { lat: number; lng: number }) => camera.current?.flyTo({ center: [p.lng, p.lat], zoom: 15.5, duration: 700 });

  const centerOnMe = async () => {
    const p = positions[me.id] ?? (await currentPoint());
    if (p) fly(p);
  };

  // Frame everyone once the first positions arrive.
  const framed = useRef(false);
  useEffect(() => {
    if (framed.current || placed.length === 0) return;
    framed.current = true;
    if (placed.length === 1) return void fly(placed[0].p);
    const lngs = placed.map((x) => x.p.lng);
    const lats = placed.map((x) => x.p.lat);
    camera.current?.fitBounds([Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)], { padding: { top: 160, bottom: 300, left: 60, right: 60 }, duration: 800 });
  }, [placed]);

  const sos = async () => {
    if (!active) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    const p = positions[me.id] ?? (await currentPoint());
    try {
      await api.post(`/v1/circles/${active.id}/sos`, p ? { lat: p.lat, lng: p.lng } : {});
      useToasts.getState().push({ title: 'SOS sent', body: `${active.name} has been alerted with your location.`, icon: 'warning', tone: 'danger' });
    } catch {
      useToasts.getState().push({ title: 'Could not send SOS', body: 'Check your connection and try again.', icon: 'cloud-offline', tone: 'danger' });
    }
  };

  const checkIn = async () => {
    if (!active) return;
    const p = positions[me.id] ?? (await currentPoint());
    await api.post(`/v1/circles/${active.id}/checkin`, p ? { lat: p.lat, lng: p.lng, message: "I'm safe" } : { message: "I'm safe" }).catch(() => {});
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    useToasts.getState().push({ title: 'Checked in', body: `${active.name} knows you are safe.`, icon: 'checkmark-circle' });
  };

  const bottom = TAB_BAR_SPACE + 4;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Map style={{ flex: 1 }} mapStyle={t.scheme === 'dark' ? MAP_STYLE.dark : MAP_STYLE.light} logo={false} attribution compass={false}>
        <Camera ref={camera} initialViewState={{ center: [78.9629, 20.5937], zoom: 3.2 }} />
        {placed.map(({ m, p }) => (
          <ViewAnnotation key={m.user.id} id={m.user.id} lngLat={[p.lng, p.lat]} anchor="bottom" onPress={() => fly(p)}>
            <MemberMarker member={m} point={p} isMe={m.user.id === me.id} online={m.user.id === me.id || online[m.user.id] === true} />
          </ViewAnnotation>
        ))}
      </Map>

      {/* top bar */}
      <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 8, left: 12, right: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Pressable
            onPress={() => setSwitcher((v) => !v)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, paddingHorizontal: 16, borderRadius: 23, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, flexShrink: 1 }}
          >
            <Ionicons name="people" size={18} color={t.accent} />
            <Text numberOfLines={1} style={[type.h2, { color: t.text, flexShrink: 1 }]}>{active?.name ?? 'No circle yet'}</Text>
            <Ionicons name={switcher ? 'chevron-up' : 'chevron-down'} size={16} color={t.textDim} />
          </Pressable>
          <View style={{ flex: 1 }} />
          <RoundButton icon="notifications-outline" onPress={() => router.push('/notifications')} badge={unread} />
        </View>
        {switcher && circles.data ? (
          <View style={{ marginTop: 8, borderRadius: radius.lg, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, overflow: 'hidden', maxWidth: 320 }}>
            {circles.data.map((c) => (
              <Pressable
                key={c.id}
                onPress={() => {
                  setCircle(c.id);
                  framed.current = false;
                  setSwitcher(false);
                }}
                style={{ padding: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <Text style={[type.body, { color: t.text, fontWeight: c.id === active?.id ? '800' : '500' }]}>{c.name}</Text>
                <Text style={[type.small, { color: t.textDim }]}>{c.members} people</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      {/* side controls */}
      <View pointerEvents="box-none" style={{ position: 'absolute', right: 12, bottom: bottom + 150, gap: 10 }}>
        <RoundButton icon="locate" onPress={centerOnMe} />
        <RoundButton icon="checkmark-done" onPress={checkIn} disabled={!active} />
        <Pressable
          onLongPress={sos}
          delayLongPress={1200}
          accessibilityLabel="Hold to send SOS"
          style={({ pressed }) => ({ width: 56, height: 56, borderRadius: 28, backgroundColor: t.danger, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.92 : 1 }], shadowColor: t.danger, shadowOpacity: 0.5, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8 })}
        >
          <Text style={{ color: '#fff', fontWeight: '900', fontSize: 15 }}>SOS</Text>
        </Pressable>
      </View>

      {/* permission prompts */}
      {perm && perm !== 'granted' ? (
        <View style={{ position: 'absolute', left: 12, right: 12, bottom: bottom + 150, marginRight: 80 }}>
          <View style={{ backgroundColor: t.surface, borderRadius: radius.lg, padding: space.lg, gap: 10, borderWidth: 1, borderColor: t.border }}>
            <Text style={[type.h2, { color: t.text }]}>{perm === 'foreground-only' ? 'Allow location "Always"' : 'Share your location'}</Text>
            <Text style={[type.small, { color: t.textDim }]}>
              {perm === 'denied' ? 'Location is off. Turn it on in Settings so your circle can see you are safe.' : 'So your people see you on the map and get arrival alerts, even when the app is closed.'}
            </Text>
            <Button
              title={perm === 'denied' || perm === 'foreground-only' ? 'Open Settings' : 'Allow location'}
              onPress={async () => {
                if (perm === 'undetermined') {
                  const s = await requestTracking();
                  setPerm(s);
                  if (s === 'granted') startTracking();
                } else Linking.openSettings();
              }}
              style={{ height: 44 }}
            />
          </View>
        </View>
      ) : null}

      {/* member cards */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom }}>
        {members.loading || circles.loading ? (
          <ActivityIndicator color={t.accent} />
        ) : !active ? (
          <View style={{ marginHorizontal: 16, backgroundColor: t.surface, borderRadius: radius.lg, padding: space.lg, gap: 10, borderWidth: 1, borderColor: t.border }}>
            <Text style={[type.h2, { color: t.text }]}>Start your first circle</Text>
            <Text style={[type.small, { color: t.textDim }]}>Create a family circle or join one with an invite code.</Text>
            <Button title="Open Family" onPress={() => router.navigate('/family')} style={{ height: 44 }} />
          </View>
        ) : (
          <FlatList
            horizontal
            showsHorizontalScrollIndicator={false}
            data={members.data ?? []}
            keyExtractor={(m) => m.user.id}
            contentContainerStyle={{ paddingHorizontal: 12, gap: 10 }}
            renderItem={({ item: m }) => {
              const p = pointOf(m);
              return (
                <Pressable
                  onPress={() => p && fly(p)}
                  style={{ width: 232, flexDirection: 'row', gap: 12, alignItems: 'center', padding: 12, borderRadius: radius.lg, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border }}
                >
                  <Avatar name={m.user.display_name} avatarKey={m.user.avatar_key} size={46} ring={m.user.id === me.id || online[m.user.id] ? t.success : undefined} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text numberOfLines={1} style={[type.h2, { color: t.text }]}>{m.user.id === me.id ? 'You' : m.user.display_name}{m.label ? ` · ${m.label}` : ''}</Text>
                    <Text numberOfLines={1} style={[type.small, { color: t.textDim }]}>
                      {!m.sharing ? 'Sharing paused' : p ? motion(p.speed) : 'No location yet'}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
                      {p && p.battery >= 0 ? <Pill text={`${p.charging ? '⚡ ' : ''}${p.battery}%`} tone={p.battery <= 15 && !p.charging ? 'danger' : 'soft'} /> : null}
                      {p ? <Text style={[type.tiny, { color: t.textDim }]}>{ago(p.ts)}</Text> : null}
                    </View>
                  </View>
                </Pressable>
              );
            }}
          />
        )}
      </View>
    </View>
  );
}

function RoundButton({ icon, onPress, badge, disabled }: { icon: keyof typeof Ionicons.glyphMap; onPress: () => void; badge?: number; disabled?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={icon}
      style={({ pressed }) => ({ width: 46, height: 46, borderRadius: 23, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.5 : pressed ? 0.8 : 1 })}
    >
      <Ionicons name={icon} size={22} color={t.accent} />
      {badge ? (
        <View style={{ position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: t.danger, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}>
          <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>{badge > 9 ? '9+' : badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function MemberMarker({ member, point, isMe, online }: { member: Member; point: Point; isMe: boolean; online: boolean }) {
  const t = useTheme();
  const low = point.battery >= 0 && point.battery <= 15 && !point.charging;
  return (
    <View style={{ alignItems: 'center' }}>
      <View style={{ backgroundColor: t.surface, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2, marginBottom: 3, borderWidth: 1, borderColor: t.border }}>
        <Text style={{ color: t.text, fontSize: 11, fontWeight: '700' }}>{isMe ? 'You' : member.user.display_name.split(' ')[0]}</Text>
      </View>
      <View style={{ padding: 3, borderRadius: 30, backgroundColor: isMe ? t.primary : low ? t.danger : online ? t.success : t.border }}>
        <Avatar name={member.user.display_name} avatarKey={member.user.avatar_key} size={44} />
      </View>
      <View style={{ width: 0, height: 0, borderLeftWidth: 6, borderRightWidth: 6, borderTopWidth: 8, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: isMe ? t.primary : online ? t.success : t.border }} />
    </View>
  );
}
