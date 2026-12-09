import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { clock, dayLabel, duration, km, kmh, placeIcon } from '@/lib/format';
import { address } from '@/lib/geo';
import { type, useTheme } from '@/theme';
import type { Segment } from '@/types';
import { CircleMap } from './map/CircleMap';
import { Card } from './ui';

function useAddress(lat: number, lng: number, skip = false) {
  const [a, setA] = useState('');
  useEffect(() => {
    if (!skip) address(lat, lng).then(setA);
  }, [lat, lng, skip]);
  return a || '…';
}

const range = (s: Segment) => `${clock(s.start)} – ${s.ongoing ? 'now' : clock(s.end)}`;

function Stay({ s, circleId }: { s: Segment; circleId?: string }) {
  const t = useTheme();
  const router = useRouter();
  const street = useAddress(s.lat, s.lng, !!s.place);
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1, gap: 6 }}>
          <Text style={[type.h2, { color: t.text }]}>{s.place ? `At ${s.place.name}` : street}</Text>
          <Text style={[type.body, { color: t.textDim }]}>{range(s)}</Text>
        </View>
        <View style={{ width: 64, height: 64, borderRadius: 22, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={placeIcon(s.place?.icon)} size={32} color={t.accent} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Tag icon="time-outline" text={duration(new Date(s.end).getTime() - new Date(s.start).getTime())} />
        {!s.place && circleId ? (
          <Pressable onPress={() => router.push({ pathname: '/place', params: { circle: circleId, lat: s.lat, lng: s.lng } } as never)}>
            <Tag icon="add-circle" text="Save place" />
          </Pressable>
        ) : null}
      </View>
    </Card>
  );
}

function Tag({ icon, text }: { icon: 'time-outline' | 'add-circle' | 'speedometer-outline' | 'warning-outline'; text: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', backgroundColor: t.surfaceAlt, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18 }}>
      <Ionicons name={icon} size={18} color={icon === 'add-circle' ? t.accent : t.text} />
      <Text style={{ color: t.text, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}

function Move({ s, userId }: { s: Segment; userId: string }) {
  const t = useTheme();
  const router = useRouter();
  const from = useAddress(s.lat, s.lng);
  const to = useAddress(s.end_lat, s.end_lng);
  return (
    <Card style={{ padding: 0, overflow: 'hidden' }} onPress={() => router.push({ pathname: '/drive', params: { user: userId, start: s.start, end: s.end } } as never)}>
      <View style={{ height: 190 }} pointerEvents="none">
        <CircleMap preview route={s.path} />
      </View>
      <View style={{ padding: 16, gap: 6 }}>
        <Text style={[type.h2, { color: t.text }]}>{from} → {to}</Text>
        <Text style={[type.body, { color: t.textDim }]}>{s.type === 'walk' ? 'Walk · ' : ''}{range(s)} · {km(s.distance_m)}</Text>
        {s.type === 'drive' ? (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
            <Tag icon="speedometer-outline" text={`${kmh(s.max_speed)} km/h`} />
            <Tag icon="warning-outline" text={`${s.events?.length ?? 0} risky events`} />
          </View>
        ) : null}
      </View>
    </Card>
  );
}

/** Stays and trips, newest first, grouped by day. */
export function Timeline({ segments, userId, circleId }: { segments: Segment[]; userId: string; circleId?: string }) {
  const t = useTheme();
  let day = '';
  return (
    <>
      {[...segments].reverse().map((s) => {
        const d = dayLabel(new Date(s.start));
        const header = d !== day;
        day = d;
        return (
          <View key={s.start + s.type} style={{ gap: 14 }}>
            {header ? <Text style={[type.h2, { color: t.text, marginLeft: 8, marginTop: 6 }]}>{d}</Text> : null}
            {s.type === 'stay' ? <Stay s={s} circleId={circleId} /> : <Move s={s} userId={userId} />}
          </View>
        );
      })}
    </>
  );
}
