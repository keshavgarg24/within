import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, Share, Text, useWindowDimensions, View } from 'react-native';
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CircleHeader } from '@/components/CircleHeader';
import { Events, Lists, Pets, Places } from '@/components/circle/Sections';
import { Glass } from '@/components/Glass';
import { CircleMap } from '@/components/map/CircleMap';
import type { MapHandle, MapPerson } from '@/components/map/types';
import { MapSheet, type MapSheetHandle } from '@/components/MapSheet';
import { MapTypeSheet } from '@/components/MapTypeSheet';
import { MemberRow } from '@/components/MemberRow';
import { PinnedCard } from '@/components/PinnedCard';
import { distance } from '@/lib/geo';
import { defaultPinned, usePinned } from '@/store/pinned';
import { SosButton } from '@/components/SosButton';
import { Banner, Button, Card, ListSkeleton, type IconName } from '@/components/ui';
import { useCircle } from '@/hooks/useCircle';
import { useFlag } from '@/store/flags';
import { duration } from '@/lib/format';
import { currentPoint, requestTracking, startTracking, trackingPermission, TrackingState } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useLive } from '@/store/live';
import { useUi } from '@/store/ui';
import { TAB_INSET, type, useTheme, z } from '@/theme';

type Section = 'people' | 'pets' | 'places' | 'lists' | 'events';
const SECTIONS: [Section, IconName, string][] = [
  ['people', 'people', 'People'],
  ['pets', 'paw', 'Pets'],
  ['places', 'business', 'Places'],
  ['lists', 'checkbox', 'Lists'],
  ['events', 'calendar', 'Events'],
];

export default function Circles() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const me = useAuth((s) => s.me)!;
  const { circle, circles, members, places, loading, refetch } = useCircle();
  const meetupsOn = useFlag('meetups');
  const linksOn = useFlag('live_links');
  const { mapType, showPlaces } = useUi();
  const map = useRef<MapHandle>(null);
  const sheet = useRef<MapSheetHandle>(null);
  const position = useSharedValue(height);
  const [section, setSection] = useState<Section>('people');
  const [layers, setLayers] = useState(false);
  const [perm, setPerm] = useState<TrackingState | null>(null);
  const inset = insets.bottom + TAB_INSET;

  useEffect(() => {
    trackingPermission().then(setPerm);
  }, []);

  // who the screen follows: the person's own pick, else the other person, else whoever is furthest away
  const chosen = usePinned((s) => (circle ? s.byCircle[circle.id] : undefined));
  const located = members.filter((m) => m.location);
  const fallback = defaultPinned(
    located.find((m) => m.user.id === me.id)?.location ? { id: me.id, ...located.find((m) => m.user.id === me.id)!.location! } : undefined,
    located.filter((m) => m.user.id !== me.id).map((m) => ({ id: m.user.id, lat: m.location!.lat, lng: m.location!.lng })),
    distance,
  );
  const pinnedId = chosen && located.some((m) => m.user.id === chosen) ? chosen : fallback;
  const pinnedMember = members.find((m) => m.user.id === pinnedId);

  const people = useMemo<MapPerson[]>(
    () =>
      members.flatMap((m) => {
        const l = m.location;
        if (!l) return [];
        const stayed = m.since && l.speed <= 0.7 ? Date.now() - new Date(m.since).getTime() : 0;
        return [{
          id: m.user.id,
          name: m.user.display_name,
          avatarKey: m.user.avatar_key,
          lat: l.lat,
          lng: l.lng,
          battery: l.battery,
          charging: l.charging,
          bubble: m.bubble && m.user.id !== me.id ? m.bubble.radius : undefined,
          caption: stayed > 10 * 60_000 ? `here for ${duration(stayed)}` : undefined,
          captionIcon: m.place?.icon,
          selected: m.user.id === me.id && m.user.id !== pinnedId,
          pinned: m.user.id === pinnedId,
          accuracy: l.accuracy,
          stale: Date.now() - new Date(l.ts).getTime() > 20 * 60_000,
        }];
      }),
    [members, me.id, pinnedId],
  );

  // Frame the followed person together with me, once per space and whenever the choice changes.
  const framed = useRef('');
  useEffect(() => {
    const key = `${circle?.id}:${pinnedId}`;
    if (!circle || framed.current === key || people.length === 0) return;
    framed.current = key;
    const view = people.filter((p) => p.pinned || p.id === me.id);
    setTimeout(() => map.current?.fit(view.length ? view : people), 300);
  }, [circle?.id, pinnedId, people.length > 0]);
  useEffect(() => {
    void usePinned.getState().load();
  }, []);

  const recentre = async () => {
    const mine = useLive.getState().positions[me.id] ?? (await currentPoint());
    if (mine) map.current?.focus(mine);
  };

  const invite = () => (circle ? router.push({ pathname: '/circle/invite', params: { id: circle.id } }) : router.push('/join'));

  // The floating buttons ride on top of the sheet and fade away as it opens.
  const floating = useAnimatedStyle(() => ({
    transform: [{ translateY: position.value - height }],
    opacity: interpolate(position.value, [height * 0.4, height * 0.58], [0, 1], 'clamp'),
  }));

  const needsPermission = perm && perm !== 'granted';

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CircleMap
        ref={map}
        mapType={mapType}
        people={people}
        places={showPlaces ? places : []}
        bottomInset={Math.round(height * 0.4)}
        onPressPerson={(id) => router.push(`/member/${id}`)}
      />
      <CircleHeader circles={circles} circle={circle} />
      {pinnedMember && pinnedMember.user.id !== me.id && pinnedMember.location ? (
        <PinnedCard m={pinnedMember} from={located.find((x) => x.user.id === me.id)?.location} top={insets.top + z(64)} onOpen={() => router.push(`/member/${pinnedMember.user.id}`)} onFocus={() => map.current?.focus(pinnedMember.location!)} />
      ) : null}

      {circle ? (
        <View style={{ position: 'absolute', right: 14, top: insets.top + z(60) }}>
          <Glass onPress={() => router.push(`/chat/${circle.room_id}`)} label="Space chat" style={{ width: z(44), height: z(44), borderRadius: 14 }}>
            <Ionicons name="chatbubble-ellipses-outline" size={z(21)} color={t.text} />
          </Glass>
        </View>
      ) : null}

      <Animated.View pointerEvents="box-none" style={[{ position: 'absolute', left: 14, right: 14, bottom: 0, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingBottom: 14 }, floating]}>
        <SosButton />
        <View style={{ gap: 10 }}>
          <Glass onPress={recentre} label="Show my location" style={{ width: z(44), height: z(44), borderRadius: 14 }}>
            <Ionicons name="locate" size={z(21)} color={t.text} />
          </Glass>
          <Glass onPress={() => setLayers(true)} label="Map type and details" style={{ width: z(44), height: z(44), borderRadius: 14 }}>
            <Ionicons name="layers-outline" size={z(21)} color={t.text} />
          </Glass>
          {circle ? (
            <Glass onPress={() => router.push({ pathname: '/place', params: { circle: circle.id } } as never)} label="Add a place" style={{ width: z(44), height: z(44), borderRadius: 14 }}>
              <Ionicons name="add" size={z(23)} color={t.text} />
            </Glass>
          ) : null}
        </View>
      </Animated.View>

      <MapSheet
        ref={sheet}
        position={position}
        snapPoints={[inset + 138, '52%', '90%']}
        contentInset={inset}
        header={
          <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 10 }}>
            <Text numberOfLines={1} style={[type.h1, { color: t.text, paddingHorizontal: 4 }]}>
              {circle ? `${circle.emoji ? circle.emoji + ' ' : ''}${circle.name}` : 'Welcome'}
            </Text>
            {circle ? (
              <View style={{ flexDirection: 'row', backgroundColor: t.surface, borderRadius: 14, padding: 4 }}>
                {SECTIONS.map(([id, icon, label]) => {
                  const on = section === id;
                  return (
                    <Pressable key={id} onPress={() => setSection(id)} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: on }} style={{ flex: 1, height: z(45), borderRadius: 11, alignItems: 'center', justifyContent: 'center', gap: 2, backgroundColor: on ? t.accentSoft : 'transparent' }}>
                      <Ionicons name={icon} size={18} color={on ? t.accent : t.textDim} />
                      <Text numberOfLines={1} style={{ fontSize: 11, fontWeight: on ? '700' : '500', color: on ? t.accent : t.textDim }}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>
        }
      >
        {needsPermission ? (
          <Banner
            tone="warning"
            icon="location"
            title={perm === 'foreground-only' ? 'Set location to "Always"' : perm === 'denied' ? 'Location is off' : 'Share your location'}
            body="So your people see you and get arrival alerts, even when the app is closed."
            action={perm === 'undetermined' ? 'Allow location' : 'Open Settings'}
            onAction={async () => {
              if (perm !== 'undetermined') return void Linking.openSettings();
              setPerm(await requestTracking());
              startTracking();
            }}
          />
        ) : null}

        {!circle ? (
          loading ? (
            <ListSkeleton rows={3} />
          ) : (
            <Card style={{ gap: 12 }}>
              <Text style={[type.h1, { color: t.text }]}>Always know where your people are</Text>
              <Text style={[type.body, { color: t.textDim }]}>A space keeps everyone close, no check-ins needed.</Text>
              <Button title="Create or join a space" variant="accent" onPress={() => router.push('/join')} />
            </Card>
          )
        ) : section === 'people' ? (
          <>
            {circle.pending_requests ? (
              <Banner tone="info" icon="person-add" title={`${circle.pending_requests} waiting to join`} action="Review" onAction={() => router.push(`/circle/requests?circle=${circle.id}`)} />
            ) : null}
            <Card style={{ gap: 20 }}>
              {members.map((m) => (
                <MemberRow key={m.user.id} m={m} isMe={m.user.id === me.id} onPress={() => router.push(`/member/${m.user.id}`)} />
              ))}
              <Button title="Add a person" variant="soft" icon="person-add" onPress={invite} />
            </Card>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              {meetupsOn ? <Button title="Meet up" icon="flag" variant="soft" size="md" style={{ flex: 1 }} onPress={() => router.push(`/meetup?circle=${circle.id}`)} /> : null}
              {linksOn ? <Button title="Live link" icon="link" variant="soft" size="md" style={{ flex: 1 }} onPress={() => router.push('/share-links')} /> : null}
            </View>
          </>
        ) : section === 'places' ? (
          <Places circleId={circle.id} places={places} refetch={refetch} onFocus={(p) => (sheet.current?.snapToIndex(0), map.current?.focus(p))} />
        ) : section === 'pets' ? (
          <Pets circleId={circle.id} members={members} />
        ) : section === 'lists' ? (
          <Lists circleId={circle.id} />
        ) : (
          <Events circleId={circle.id} />
        )}
      </MapSheet>
      <MapTypeSheet visible={layers} onClose={() => setLayers(false)} />
    </View>
  );
}
