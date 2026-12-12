import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EVENT_KINDS } from '@/components/driving';
import { Glass } from '@/components/Glass';
import { CircleMap } from '@/components/map/CircleMap';
import { TripOutline, tripPoints } from '@/components/TripOutline';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { clock, dayLabel, duration, km, kmh } from '@/lib/format';
import { address } from '@/lib/geo';
import { type, useTheme } from '@/theme';
import type { Segment } from '@/types';

export default function Drive() {
  const { user, start, end } = useLocalSearchParams<{ user: string; start: string; end: string }>();
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const q = useQuery(async () => {
    const from = new Date(new Date(start).getTime() - 3600_000).toISOString();
    const to = new Date(new Date(end).getTime() + 3600_000).toISOString();
    const segs = await api.get<Segment[]>(`/v1/users/${user}/timeline?from=${from}&to=${to}`);
    return segs.find((s) => s.type !== 'stay' && new Date(s.start) <= new Date(end) && new Date(s.end) >= new Date(start));
  }, [user, start, end]);
  const s = q.data;
  const points = useMemo(() => tripPoints(s?.path, s?.start, s?.end), [s?.path, s?.start, s?.end]);
  const [active, setActive] = useState(0);
  const chosen = points[active];
  const [names, setNames] = useState(['', '']);
  useEffect(() => {
    if (s) Promise.all([address(s.lat, s.lng), address(s.end_lat, s.end_lng)]).then(setNames);
  }, [s?.start]);

  const stat = (label: string, value: string) => (
    <View style={{ flex: 1 }}>
      <Text style={[type.tiny, { color: t.textDim }]}>{label}</Text>
      <Text style={[type.h2, { color: t.text }]}>{value}</Text>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ height: height * 0.55 }}>{s?.path ? <CircleMap route={s.path} events={s.events} pin={chosen ? { lat: chosen.lat, lng: chosen.lng } : undefined} /> : <ActivityIndicator style={{ marginTop: 160 }} color={t.accent} />}</View>
      {points.length ? <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top: height * 0.55 - 150 }}><TripOutline points={points} active={active} onSelect={setActive} names={{ start: names[0], end: names[1] }} /></View> : null}
      <View style={{ position: 'absolute', top: insets.top + 4, left: 14 }}>
        <Glass onPress={() => router.back()} label="Back" style={{ width: 52, height: 52, borderRadius: 20 }}>
          <Ionicons name="chevron-back" size={26} color={t.text} />
        </Glass>
      </View>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: insets.bottom + 30 }}>
        {s ? (
          <>
            <Text style={[type.h1, { color: t.text }]}>{names[0]} → {names[1]}</Text>
            <Text style={[type.body, { color: t.textDim }]}>{dayLabel(new Date(s.start))} · {clock(s.start)} – {clock(s.end)}</Text>
            <View style={{ flexDirection: 'row' }}>
              {stat('Distance', km(s.distance_m))}
              {stat('Duration', duration(new Date(s.end).getTime() - new Date(s.start).getTime()))}
              {stat('Top speed', `${kmh(s.max_speed)} km/h`)}
            </View>
            {(s.events ?? []).map((e, i) => {
              const k = EVENT_KINDS.find((x) => x[0] === e.kind)!;
              return (
                <View key={i} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                  <Ionicons name={k[2]} size={20} color={t.warning} />
                  <Text style={[type.body, { color: t.text, flex: 1 }]}>{k[1]}</Text>
                  <Text style={[type.small, { color: t.textDim }]}>{clock(e.ts)}</Text>
                </View>
              );
            })}
            {s.type === 'drive' && !s.events?.length ? <Text style={[type.body, { color: t.success }]}>No risky events on this drive.</Text> : null}
          </>
        ) : !q.loading ? (
          <Text style={[type.body, { color: t.textDim }]}>This trip is no longer available.</Text>
        ) : null}
      </ScrollView>
    </View>
  );
}
