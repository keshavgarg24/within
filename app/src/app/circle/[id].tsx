import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Share, Switch, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Avatar } from '@/components/Avatar';
import { Screen, SectionTitle } from '@/components/Screen';
import { Button, Card, Pill, Row, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { currentPoint } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useToasts } from '@/store/toasts';
import { space, type, useTheme } from '@/theme';
import type { Circle, CircleEvent, ListT, Member, Place } from '@/types';
import { Ionicons } from '@expo/vector-icons';

export default function CircleDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const circles = useQuery(() => api.get<Circle[]>('/v1/circles'), []);
  const members = useQuery(() => api.get<Member[]>(`/v1/circles/${id}/members`), [id]);
  const places = useQuery(() => api.get<Place[]>(`/v1/circles/${id}/places`), [id]);
  const lists = useQuery(() => api.get<ListT[]>(`/v1/circles/${id}/lists`), [id]);
  const events = useQuery(() => api.get<CircleEvent[]>(`/v1/circles/${id}/events`), [id]);
  const circle = circles.data?.find((c) => c.id === id);
  const isAdmin = circle?.role === 'admin';
  const [placeName, setPlaceName] = useState('');
  const [listTitle, setListTitle] = useState('');
  const [itemText, setItemText] = useState<Record<string, string>>({});

  const reload = () => {
    circles.refetch();
    members.refetch();
    places.refetch();
    lists.refetch();
    events.refetch();
  };

  const share = () => circle?.invite_code && Share.share({ message: `Join my circle "${circle.name}" on Within with this code: ${circle.invite_code}` });

  const addPlace = async () => {
    const p = await currentPoint();
    if (!p) return useToasts.getState().push({ title: 'No location', body: 'Allow location to save where you are.', icon: 'location' });
    await api.post(`/v1/circles/${id}/places`, { name: placeName.trim(), lat: p.lat, lng: p.lng, radius: 150 });
    setPlaceName('');
    places.refetch();
  };

  const toggleSharing = async (v: boolean) => {
    await api.put(`/v1/circles/${id}/sharing`, { sharing: v });
    circles.refetch();
    members.refetch();
  };

  const leave = () =>
    Alert.alert('Leave circle?', 'You will stop seeing these people and they will stop seeing you.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Leave',
        style: 'destructive',
        onPress: async () => {
          await api.del(`/v1/circles/${id}/members/${me.id}`);
          router.back();
        },
      },
    ]);

  return (
    <Screen title={circle?.name ?? 'Circle'} back refreshing={members.loading} onRefresh={reload}>
      {isAdmin && circle?.invite_code ? (
        <Card style={{ gap: space.sm, alignItems: 'center' }}>
          <Text style={[type.small, { color: t.textDim }]}>INVITE CODE</Text>
          <Text selectable style={{ color: t.text, fontSize: 34, fontWeight: '900', letterSpacing: 6 }}>{circle.invite_code}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button title="Share" icon="share-outline" onPress={share} style={{ height: 42, paddingHorizontal: 18 }} />
            <Button
              title="Copy"
              icon="copy-outline"
              variant="soft"
              onPress={async () => {
                await Clipboard.setStringAsync(circle.invite_code!);
                useToasts.getState().push({ title: 'Copied', body: 'Invite code copied.', icon: 'copy' });
              }}
              style={{ height: 42, paddingHorizontal: 18 }}
            />
          </View>
        </Card>
      ) : null}

      <Card style={{ padding: 0 }}>
        <Row
          icon="eye"
          title="Share my location"
          subtitle={circle?.sharing ? 'People in this circle can see you' : 'Paused: nobody here can see you'}
          right={<Switch value={circle?.sharing ?? true} onValueChange={toggleSharing} trackColor={{ true: t.primary }} />}
        />
      </Card>

      <SectionTitle>Members</SectionTitle>
      <Card style={{ padding: 0 }}>
        {members.data?.map((m, i) => (
          <View key={m.user.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderTopWidth: i ? 1 : 0, borderTopColor: t.border }}>
            <Avatar name={m.user.display_name} avatarKey={m.user.avatar_key} size={44} />
            <View style={{ flex: 1 }}>
              <Text style={[type.h2, { color: t.text }]}>{m.user.display_name}{m.user.id === me.id ? ' (you)' : ''}</Text>
              <Text style={[type.small, { color: t.textDim }]}>
                {m.label ? `${m.label} · ` : ''}{m.role === 'admin' ? 'Admin · ' : ''}{m.sharing ? (m.location ? `seen ${ago(m.location.ts)}` : 'no location yet') : 'sharing paused'}
              </Text>
            </View>
            {m.location && m.location.battery >= 0 ? <Pill text={`${m.location.charging ? '⚡' : ''}${m.location.battery}%`} tone={m.location.battery <= 15 && !m.location.charging ? 'danger' : 'soft'} /> : null}
            {isAdmin && m.user.id !== me.id ? (
              <Pressable
                accessibilityLabel={`Remove ${m.user.display_name}`}
                onPress={() =>
                  Alert.alert(`Remove ${m.user.display_name}?`, undefined, [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Remove', style: 'destructive', onPress: async () => { await api.del(`/v1/circles/${id}/members/${m.user.id}`); members.refetch(); } },
                  ])
                }
              >
                <Ionicons name="close-circle-outline" size={24} color={t.textDim} />
              </Pressable>
            ) : null}
          </View>
        ))}
      </Card>

      <SectionTitle>Places</SectionTitle>
      <Card style={{ gap: space.md }}>
        {places.data?.map((p) => (
          <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name="location" size={20} color={t.accent} />
            <Text style={[type.body, { color: t.text, flex: 1 }]}>{p.name}</Text>
            <Text style={[type.small, { color: t.textDim }]}>{p.radius} m</Text>
            <Pressable onPress={async () => { await api.del(`/v1/places/${p.id}`); places.refetch(); }} accessibilityLabel={`Delete ${p.name}`}>
              <Ionicons name="trash-outline" size={20} color={t.textDim} />
            </Pressable>
          </View>
        ))}
        {places.data?.length === 0 ? <Text style={[type.small, { color: t.textDim }]}>Save Home, School or Work to get arrival and departure alerts.</Text> : null}
        <TextField label="Save where I am now as" value={placeName} onChangeText={setPlaceName} placeholder="Home" />
        <Button title="Save this place" variant="soft" icon="add" onPress={addPlace} disabled={!placeName.trim()} />
      </Card>

      <SectionTitle>Shared lists</SectionTitle>
      {lists.data?.map((l) => (
        <Card key={l.id} style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[type.h2, { color: t.text }]}>{l.title}</Text>
            <Pressable onPress={async () => { await api.del(`/v1/lists/${l.id}`); lists.refetch(); }} accessibilityLabel={`Delete list ${l.title}`}>
              <Ionicons name="trash-outline" size={18} color={t.textDim} />
            </Pressable>
          </View>
          {l.items.map((it) => (
            <Pressable
              key={it.id}
              onPress={async () => { await api.patch(`/v1/items/${it.id}`, { done: !it.done }); lists.refetch(); }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}
            >
              <Ionicons name={it.done ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={it.done ? t.success : t.textDim} />
              <Text style={[type.body, { color: t.text, textDecorationLine: it.done ? 'line-through' : 'none', opacity: it.done ? 0.55 : 1, flex: 1 }]}>{it.text}</Text>
            </Pressable>
          ))}
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}>
              <TextField label="Add item" value={itemText[l.id] ?? ''} onChangeText={(v) => setItemText({ ...itemText, [l.id]: v })} />
            </View>
            <Button title="Add" onPress={async () => { await api.post(`/v1/lists/${l.id}/items`, { text: itemText[l.id] }); setItemText({ ...itemText, [l.id]: '' }); lists.refetch(); }} disabled={!(itemText[l.id] ?? '').trim()} style={{ height: 52 }} />
          </View>
        </Card>
      ))}
      <Card style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <TextField label="New list" value={listTitle} onChangeText={setListTitle} placeholder="Groceries" />
        </View>
        <Button title="Create" variant="soft" onPress={async () => { await api.post(`/v1/circles/${id}/lists`, { title: listTitle, kind: 'shopping' }); setListTitle(''); lists.refetch(); }} disabled={!listTitle.trim()} style={{ height: 52 }} />
      </Card>

      <SectionTitle>Recent activity</SectionTitle>
      <Card style={{ padding: 0 }}>
        {events.data?.length === 0 ? <Text style={[type.small, { color: t.textDim, padding: 14 }]}>Arrivals, check-ins and alerts show up here.</Text> : null}
        {events.data?.slice(0, 12).map((e, i) => {
          const who = members.data?.find((m) => m.user.id === e.user_id)?.user.display_name ?? 'Someone';
          const text: Record<string, string> = {
            arrive: `${who} arrived at ${e.data.place}`,
            leave: `${who} left ${e.data.place}`,
            sos: `${who} sent an SOS`,
            crash: `${who} may have been in a crash`,
            checkin: `${who} checked in`,
            low_battery: `${who}'s battery is low (${e.data.battery}%)`,
            join: `${who} joined`,
          };
          return (
            <View key={e.id} style={{ padding: 14, borderTopWidth: i ? 1 : 0, borderTopColor: t.border, flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
              <Text style={[type.body, { color: t.text, flex: 1 }]}>{text[e.kind] ?? `${who}: ${e.kind}`}</Text>
              <Text style={[type.small, { color: t.textDim }]}>{ago(e.created_at)}</Text>
            </View>
          );
        })}
      </Card>

      <Button title="Leave circle" variant="ghost" onPress={leave} style={{ marginTop: space.md }} />
    </Screen>
  );
}
