import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { PlaceSearch, type Picked } from '@/components/PlaceSearch';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Banner, Button, Card, Chip, Empty, ListSkeleton, Pill } from '@/components/ui';
import { useCircle } from '@/hooks/useCircle';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { clock } from '@/lib/format';
import { formatDistance, formatEta } from '@/lib/units';
import { useAuth } from '@/store/auth';
import { type, useTheme } from '@/theme';
import type { Meetup } from '@/types';

/** "Meet me here": pick a point and see everyone's travel time to it, updated live, with a nudge when people arrive. */
export default function MeetupScreen() {
  const t = useTheme();
  const router = useRouter();
  const { circle: param } = useLocalSearchParams<{ circle?: string }>();
  const me = useAuth((s) => s.me)!;
  const { circle: current, members, places } = useCircle();
  const cid = param ?? current?.id;
  const list = useQuery(() => (cid ? api.get<Meetup[]>(`/v1/circles/${cid}/meetups`) : Promise.resolve([] as Meetup[])), [cid]);
  const [dest, setDest] = useState<Picked | null>(null);
  const [minutes, setMinutes] = useState(120);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const refetch = list.refetch;
  useEffect(() => {
    const id = setInterval(() => void refetch(), 20_000);
    return () => clearInterval(id);
  }, [refetch]);

  const create = useCallback(async () => {
    if (!cid || !dest) return;
    setCreating(true);
    setErr(null);
    try {
      await api.post(`/v1/circles/${cid}/meetups`, { name: dest.name, address: dest.address, lat: dest.lat, lng: dest.lng, minutes });
      setDest(null);
      await refetch();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create the meetup');
    } finally {
      setCreating(false);
    }
  }, [cid, dest, minutes, refetch]);

  const who = (id: string) => members.find((m) => m.user.id === id)?.user;

  return (
    <ScreenFrame title="Meet up" subtitle={current?.name} refreshing={list.loading} onRefresh={list.refetch} keyboard>
      {list.loading && !list.data ? <ListSkeleton rows={2} /> : null}
      {list.data?.map((m) => (
        <Card key={m.id} style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Text style={[type.h2, { color: t.text }]}>{m.name}</Text>
              {m.address ? <Text numberOfLines={1} style={[type.small, { color: t.textDim }]}>{m.address}</Text> : null}
            </View>
            <Pill text={`until ${clock(m.expires_at)}`} tone="neutral" />
          </View>
          {m.people?.map((p) => {
            const u = who(p.user_id);
            return (
              <View key={p.user_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Avatar name={u?.display_name ?? '?'} avatarKey={u?.avatar_key} size={40} />
                <Text style={[type.body, { color: t.text, flex: 1 }]}>{p.user_id === me.id ? 'You' : u?.display_name}</Text>
                {p.arrived ? (
                  <Pill text="Arrived" tone="success" />
                ) : p.hidden ? (
                  <Pill text="Not sharing" tone="neutral" />
                ) : p.eta_s > 0 ? (
                  <Text style={[type.small, { color: t.text, fontWeight: '700' }]}>
                    {formatEta(p.eta_s)} · {formatDistance(p.distance_m)}
                  </Text>
                ) : (
                  <Text style={[type.small, { color: t.textDim }]}>No location yet</Text>
                )}
              </View>
            );
          })}
          {m.created_by === me.id || current?.role === 'admin' ? (
            <Button
              title="End meetup"
              variant="soft"
              size="sm"
              onPress={() =>
                Alert.alert('End this meetup?', undefined, [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'End', style: 'destructive', onPress: () => api.del(`/v1/meetups/${m.id}`).then(list.refetch) },
                ])
              }
            />
          ) : null}
        </Card>
      ))}
      {list.data?.length === 0 && !dest ? <Empty art="place" title="Nobody is meeting yet" body="Pick a place and everyone sees how far they are from it, with live travel times." /> : null}

      <Text style={[type.h2, { color: t.text, marginTop: 8, marginLeft: 4 }]}>New meetup</Text>
      {dest ? (
        <Card style={{ gap: 10 }}>
          <Text style={[type.h2, { color: t.text }]}>{dest.name}</Text>
          {dest.address ? <Text style={[type.small, { color: t.textDim }]}>{dest.address}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {[60, 120, 240].map((m) => (
              <Chip key={m} label={`${m / 60} h`} selected={minutes === m} onPress={() => setMinutes(m)} />
            ))}
          </View>
          {err ? <Banner tone="danger" title={err} /> : null}
          <Button title="Start meetup" variant="accent" icon="flag" onPress={create} loading={creating} />
          <Button title="Choose another place" variant="ghost" size="sm" onPress={() => setDest(null)} />
        </Card>
      ) : (
        <PlaceSearch saved={places} onPick={setDest} placeholder="Where are you meeting?" />
      )}
      <Button title="Done" variant="ghost" onPress={() => router.back()} />
    </ScreenFrame>
  );
}
