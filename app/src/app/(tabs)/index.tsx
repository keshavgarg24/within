import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Share, Text, useWindowDimensions, View } from 'react-native';
import { CircleHeader } from '@/components/CircleHeader';
import { Events, Lists, Pets, Places } from '@/components/circle/Sections';
import { Glass } from '@/components/Glass';
import { CircleMap } from '@/components/map/CircleMap';
import type { MapHandle, MapPerson } from '@/components/map/types';
import { MapTypeSheet } from '@/components/MapTypeSheet';
import { MemberRow } from '@/components/MemberRow';
import { Sheet } from '@/components/Sheet';
import { Button, Card, type IconName } from '@/components/ui';
import { useCircle } from '@/hooks/useCircle';
import { duration } from '@/lib/format';
import { currentPoint, requestTracking, startTracking, trackingPermission, TrackingState } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useLive } from '@/store/live';
import { useUi } from '@/store/ui';
import { TAB_BAR_SPACE, type, useTheme } from '@/theme';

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
  const { height } = useWindowDimensions();
  const me = useAuth((s) => s.me)!;
  const { circle, circles, members, places, loading, refetch } = useCircle();
  const { mapType, showPlaces } = useUi();
  const map = useRef<MapHandle>(null);
  const [section, setSection] = useState<Section>('people');
  const [sheet, setSheet] = useState(height * 0.45);
  const [layers, setLayers] = useState(false);
  const [perm, setPerm] = useState<TrackingState | null>(null);

  useEffect(() => {
    trackingPermission().then(setPerm);
  }, []);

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
          selected: m.user.id === me.id,
        }];
      }),
    [members, me.id],
  );

  // Frame everyone once per circle, as soon as positions arrive.
  const framed = useRef('');
  useEffect(() => {
    if (!circle || framed.current === circle.id || people.length === 0) return;
    framed.current = circle.id;
    setTimeout(() => map.current?.fit(people), 300);
  }, [circle?.id, people]);

  const recentre = async () => {
    const mine = useLive.getState().positions[me.id] ?? (await currentPoint());
    if (mine) map.current?.focus(mine);
  };

  const invite = () =>
    circle?.invite_code
      ? Share.share({ message: `Join my circle "${circle.name}" on Within with this code: ${circle.invite_code}` })
      : router.push(`/circle/${circle!.id}`);

  const collapsed = sheet < height * 0.6;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CircleMap
        ref={map}
        mapType={mapType}
        people={people}
        places={showPlaces ? places : []}
        bottomInset={Math.min(sheet, height * 0.45)}
        onPressPerson={(id) => router.push(`/member/${id}`)}
      />
      <CircleHeader circles={circles} circle={circle} />

      {circle ? (
        <View style={{ position: 'absolute', right: 14, top: 128 }}>
          <Glass onPress={() => router.push(`/chat/${circle.room_id}`)} label="Circle chat" style={{ width: 52, height: 52, borderRadius: 20 }}>
            <Ionicons name="chatbubble-outline" size={24} color={t.text} />
          </Glass>
        </View>
      ) : null}

      {collapsed ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 14, right: 14, bottom: sheet + 12, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <Glass onPress={() => router.push('/sos')} label="SOS" style={{ height: 52, borderRadius: 20, paddingHorizontal: 18, flexDirection: 'row', gap: 8 }}>
            <Ionicons name="warning" size={22} color={t.danger} />
            <Text style={[type.h2, { color: t.text }]}>SOS</Text>
          </Glass>
          <View style={{ gap: 10 }}>
            <Glass onPress={recentre} label="Show my location" style={{ width: 52, height: 52, borderRadius: 20 }}>
              <Ionicons name="locate" size={24} color={t.text} />
            </Glass>
            <Glass onPress={() => setLayers(true)} label="Map type" style={{ width: 52, height: 52, borderRadius: 20 }}>
              <Ionicons name="layers-outline" size={24} color={t.text} />
            </Glass>
            {circle ? (
              <Glass onPress={() => router.push({ pathname: '/place', params: { circle: circle.id } } as never)} label="Add a place" style={{ width: 52, height: 52, borderRadius: 20 }}>
                <Ionicons name="add" size={28} color={t.text} />
              </Glass>
            ) : null}
          </View>
        </View>
      ) : null}

      <Sheet
        onSnap={setSheet}
        bottomPad={TAB_BAR_SPACE}
        header={
          <View style={{ paddingHorizontal: 20, paddingBottom: 12, gap: 12 }}>
            <Text numberOfLines={1} style={[type.title, { color: t.text }]}>{circle?.name ?? 'Welcome'}</Text>
            {circle ? (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {SECTIONS.map(([id, icon, label]) => (
                  <Pressable
                    key={id}
                    onPress={() => setSection(id)}
                    accessibilityRole="tab"
                    accessibilityLabel={label}
                    accessibilityState={{ selected: section === id }}
                    style={{ flex: section === id ? 2.4 : 1, height: 50, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: section === id ? t.primary : t.surface }}
                  >
                    <Ionicons name={icon} size={23} color={section === id ? t.onPrimary : t.text} />
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        }
      >
        {perm && perm !== 'granted' ? (
          <Card style={{ gap: 10 }}>
            <Text style={[type.h2, { color: t.text }]}>{perm === 'foreground-only' ? 'Set location to "Always"' : 'Share your location'}</Text>
            <Text style={[type.small, { color: t.textDim }]}>So your people see you and get arrival alerts even when the app is closed.</Text>
            <Button
              title={perm === 'undetermined' ? 'Allow location' : 'Open Settings'}
              onPress={async () => {
                if (perm !== 'undetermined') return void Linking.openSettings();
                setPerm(await requestTracking());
                startTracking();
              }}
            />
          </Card>
        ) : null}

        {!circle ? (
          loading ? (
            <ActivityIndicator color={t.accent} />
          ) : (
            <Card style={{ gap: 12 }}>
              <Text style={[type.h1, { color: t.text }]}>Always know where your people are</Text>
              <Text style={[type.body, { color: t.textDim }]}>A circle keeps everyone close, no check-ins needed.</Text>
              <Button title="Create or join a circle" onPress={() => router.push('/join')} />
            </Card>
          )
        ) : section === 'people' ? (
          <Card style={{ gap: 20 }}>
            {members.map((m) => (
              <MemberRow key={m.user.id} m={m} isMe={m.user.id === me.id} onPress={() => router.push(`/member/${m.user.id}`)} />
            ))}
            <Button title="Add a person" variant="soft" icon="person-add" onPress={invite} />
          </Card>
        ) : section === 'places' ? (
          <Places circleId={circle.id} places={places} refetch={refetch} onFocus={(p) => map.current?.focus(p)} />
        ) : section === 'pets' ? (
          <Pets circleId={circle.id} members={members} />
        ) : section === 'lists' ? (
          <Lists circleId={circle.id} />
        ) : (
          <Events circleId={circle.id} />
        )}
      </Sheet>
      <MapTypeSheet visible={layers} onClose={() => setLayers(false)} />
    </View>
  );
}
