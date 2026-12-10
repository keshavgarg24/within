import { useRouter } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { CircleHeader } from '@/components/CircleHeader';
import { EVENT_KINDS, EventRow } from '@/components/driving';
import { Card, Chip, Empty, Pill } from '@/components/ui';
import { useCircle } from '@/hooks/useCircle';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { weekLabel, weekStart } from '@/lib/week';
import { TAB_BAR_SPACE, type, useTheme } from '@/theme';
import type { DriveStats, MemberDriving } from '@/types';

export default function Driving() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { circle, circles, members } = useCircle();
  const [back, setBack] = useState(0);
  const report = useQuery(
    () => (circle ? api.get<MemberDriving[]>(`/v1/circles/${circle.id}/driving?start=${weekStart(back).toISOString()}`) : Promise.resolve([] as MemberDriving[])),
    [circle?.id, back],
  );

  const rows = report.data ?? [];
  const sum = (pick: (m: MemberDriving) => DriveStats, k: keyof DriveStats) => rows.reduce((a, m) => a + pick(m)[k], 0);
  const top = [...rows].sort((a, b) => b.week.max_speed - a.week.max_speed)[0];
  const person = (id: string) => members.find((m) => m.user.id === id)?.user;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CircleHeader circles={circles} circle={circle} />
      <ScrollView
        style={{ marginTop: insets.top + 60 }}
        contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: TAB_BAR_SPACE }}
        refreshControl={<RefreshControl refreshing={report.loading} onRefresh={report.refetch} tintColor={t.accent} />}
      >
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
          {[0, 1, 2, 3].map((w) => (
            <Chip key={w} label={weekLabel(w)} selected={back === w} onPress={() => setBack(w)} />
          ))}
        </ScrollView>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {([['Drives', String(sum((m) => m.week, 'drives'))], ['Distance', `${Math.round(sum((m) => m.week, 'distance_m') / 1000)} km`], ['Top speed', `${Math.round((top?.week.max_speed ?? 0) * 3.6)} km/h`]] as const).map(([label, value]) => (
            <Card key={label} style={{ flex: 1, gap: 4, padding: 14 }}>
              <Text style={[type.tiny, { color: t.textDim }]}>{label}</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit style={[type.h1, { color: t.text }]}>{value}</Text>
            </Card>
          ))}
        </View>
        {report.error ? <Text style={[type.small, { color: t.danger, textAlign: 'center' }]}>{report.error}</Text> : null}

        <Card style={{ gap: 14 }}>
          {EVENT_KINDS.map(([k, label, icon, color]) => (
            <EventRow key={k} icon={icon} color={color} label={label} now={sum((m) => m.week, k as keyof DriveStats)} before={sum((m) => m.previous, k as keyof DriveStats)} />
          ))}
        </Card>

        {!circle ? <Empty art="drive" title="No space yet" body="Create a space to see driving reports." /> : null}
        {rows.map((r) => {
          const u = person(r.user_id);
          const risky = r.week.speeding + r.week.phone_use + r.week.rapid_accel + r.week.hard_brake;
          return (
            <Card key={r.user_id} onPress={() => router.push(`/member/${r.user_id}`)} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14 }}>
              <Avatar name={u?.display_name ?? '?'} avatarKey={u?.avatar_key} size={46} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[type.h2, { color: t.text }]}>{u?.display_name ?? 'Someone'}</Text>
                <Text style={[type.body, { color: t.textDim }]}>{r.week.drives} drives · {(r.week.distance_m / 1000).toFixed(1)} km</Text>
                <Pill text={risky ? `${risky} risky events` : 'No risky events'} tone={risky ? 'warning' : 'success'} />
              </View>
            </Card>
          );
        })}
        <Text style={[type.tiny, { color: t.textDim, textAlign: 'center' }]}>Speeding means above 80 km/h. Distracted driving is estimated from phone movement.</Text>
      </ScrollView>
    </View>
  );
}
