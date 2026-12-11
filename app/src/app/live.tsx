import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Glass } from '@/components/Glass';
import { CircleMap } from '@/components/map/CircleMap';
import type { MapHandle, MapPerson } from '@/components/map/types';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { useChats } from '@/lib/chat/store';
import { ago, clock } from '@/lib/format';
import { realtime } from '@/lib/realtime';
import { useTheme } from '@/theme';

type Live = { message_id: number; room_id: string; user_id: string; until: string; lat: number | null; lng: number | null; updated_at: string };

/** Everyone sharing live into one chat, on a map that follows them. */
export default function LiveMap() {
  const { room } = useLocalSearchParams<{ room: string }>();
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useChats((s) => s.me);
  const members = useChats((s) => s.rooms[room]?.members);
  const [shares, setShares] = useState<Record<number, Live>>({});
  const [loaded, setLoaded] = useState(false);
  const map = useRef<MapHandle>(null);
  const framed = useRef(false);

  useEffect(() => {
    const load = () =>
      api
        .get<Live[]>(`/v1/rooms/${room}/live`)
        .then((l) => {
          setShares(Object.fromEntries(l.map((x) => [x.message_id, x])));
          setLoaded(true);
        })
        .catch(() => setLoaded(true));
    load();
    const off = realtime.on('live', (d: Live) => {
      if (d.room_id !== room) return;
      setShares((s) => {
        const next = { ...s };
        if (Date.parse(d.until) <= Date.now() + 500 || d.lat === null) delete next[d.message_id];
        else next[d.message_id] = d;
        return next;
      });
    });
    const timer = setInterval(load, 30_000);
    return () => {
      off();
      clearInterval(timer);
    };
  }, [room]);

  const list = Object.values(shares).filter((x) => x.lat !== null && Date.parse(x.until) > Date.now());
  const people = useMemo<MapPerson[]>(
    () =>
      list.map((x) => {
        const m = members?.find((v) => v.id === x.user_id);
        return { id: x.user_id, name: x.user_id === me ? 'You' : (m?.name ?? 'Someone'), avatarKey: m?.avatar_key ?? null, lat: x.lat!, lng: x.lng!, battery: -1, charging: false, caption: ago(x.updated_at) };
      }),
    [shares, members],
  );
  useEffect(() => {
    if (!people.length || framed.current) return;
    framed.current = true;
    setTimeout(() => (people.length > 1 ? map.current?.fit(people) : map.current?.focus(people[0]!, 600)), 300);
  }, [people.length]);

  const mine = list.find((x) => x.user_id === me);
  const first = list.find((x) => x.user_id !== me) ?? list[0];

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CircleMap ref={map} people={people} bottomInset={200} />
      <View style={{ position: 'absolute', top: insets.top + 4, left: 14 }}>
        <Glass onPress={() => router.back()} label="Back" style={{ width: 52, height: 52, borderRadius: 20 }}>
          <Ionicons name="chevron-back" size={26} color={t.text} />
        </Glass>
      </View>
      <View style={{ position: 'absolute', left: 12, right: 12, bottom: insets.bottom + 12, backgroundColor: t.surface, borderRadius: 24, padding: 18, gap: 10 }}>
        <Text style={{ color: t.text, fontSize: 18, fontWeight: '800' }}>{list.length ? `${list.length} sharing live` : loaded ? 'Live sharing has ended' : 'Loading…'}</Text>
        {first ? <Text style={{ color: t.textDim }}>Updated {ago(first.updated_at)}. Ends at {clock(first.until)}.</Text> : null}
        {first ? (
          <Button title="Directions" variant="soft" onPress={() => void Linking.openURL(Platform.OS === 'ios' ? `maps://?daddr=${first.lat},${first.lng}` : `geo:${first.lat},${first.lng}?q=${first.lat},${first.lng}`)} />
        ) : null}
        {mine ? <Button title="Stop sharing my location" variant="danger" onPress={() => void api.del(`/v1/rooms/${room}/live`).then(() => router.back()).catch(() => {})} /> : null}
      </View>
    </View>
  );
}
