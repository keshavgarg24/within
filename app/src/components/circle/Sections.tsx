// The Pets, Places, Lists and Events sections of the circle sheet.
import { Illustration, type ArtKind } from '@/components/brand/Illustration';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { Button, Card, Chip, Skeleton, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { ago, clock, dayLabel, placeIcon } from '@/lib/format';
import { type, useTheme } from '@/theme';
import type { Gathering, ListT, Member, Pet, Place } from '@/types';

function Title({ children }: { children: string }) {
  const t = useTheme();
  return <Text style={[type.h1, { color: t.text, marginLeft: 6 }]}>{children}</Text>;
}

const confirmDelete = (what: string, run: () => void) =>
  Alert.alert(`Delete ${what}?`, undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: run }]);

/** Reserves the room a section will take, so it does not jump open when its data arrives. */
function Loading({ rows = 2 }: { rows?: number }) {
  return (
    <View style={{ gap: 10, minHeight: rows * 62 }}>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} height={52} radius={16} />)}
    </View>
  );
}

function Hint({ title, body, art = 'circle' }: { title: string; body: string; art?: ArtKind }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: 4, paddingVertical: 8, minHeight: 150, justifyContent: 'center' }}>
      <Illustration kind={art} size={64} />
      <Text style={[type.h2, { color: t.text, textAlign: 'center' }]}>{title}</Text>
      <Text style={[type.small, { color: t.textDim, textAlign: 'center' }]}>{body}</Text>
    </View>
  );
}

export function Places({ circleId, places, refetch, onFocus }: { circleId: string; places: Place[]; refetch(): void; onFocus(p: Place): void }) {
  const t = useTheme();
  const router = useRouter();
  return (
    <>
      <Title>Places</Title>
      <Card style={{ gap: 14 }}>
        {places.length === 0 ? <Hint art="home" title="Save the places that matter most" body="Know the moment people arrive or leave." /> : null}
        {places.map((p) => (
          <Pressable key={p.id} onPress={() => onFocus(p)} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={placeIcon(p.icon)} size={24} color={t.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[type.h2, { color: t.text }]}>{p.name}</Text>
              <Text style={[type.small, { color: t.textDim }]}>{p.radius} m around</Text>
            </View>
            <Pressable hitSlop={10} accessibilityLabel={`Edit ${p.name}`} onPress={() => router.push({ pathname: '/place', params: { circle: circleId, id: p.id } } as never)}>
              <Ionicons name="create-outline" size={22} color={t.textDim} />
            </Pressable>
            <Pressable hitSlop={10} accessibilityLabel={`Delete ${p.name}`} onPress={() => confirmDelete(p.name, () => api.del(`/v1/places/${p.id}`).then(refetch).catch(() => Alert.alert('Only the creator or an admin can delete this place')))}>
              <Ionicons name="trash-outline" size={20} color={t.textDim} />
            </Pressable>
          </Pressable>
        ))}
        <Button title="Add a place" variant="soft" icon="add" onPress={() => router.push({ pathname: '/place', params: { circle: circleId } } as never)} />
      </Card>
    </>
  );
}

const CARE = [['walk', 'walk', 'Walked'], ['feed', 'restaurant', 'Fed'], ['meds', 'medkit', 'Meds'], ['groom', 'cut', 'Groomed']] as const;

export function Pets({ circleId, members }: { circleId: string; members: Member[] }) {
  const t = useTheme();
  const pets = useQuery(() => api.get<Pet[]>(`/v1/circles/${circleId}/pets`), [circleId]);
  const [name, setName] = useState('');
  const who = (id: string) => members.find((m) => m.user.id === id)?.user.display_name ?? 'Someone';
  return (
    <>
      <Title>Pets</Title>
      {pets.data === undefined ? <Loading /> : null}
      {pets.data?.map((p) => (
        <Card key={p.id} style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name="paw" size={22} color={t.accent} />
            <Text style={[type.h2, { color: t.text, flex: 1 }]}>{p.name}</Text>
            <Pressable hitSlop={10} accessibilityLabel={`Delete ${p.name}`} onPress={() => confirmDelete(p.name, () => api.del(`/v1/pets/${p.id}`).then(pets.refetch))}>
              <Ionicons name="trash-outline" size={20} color={t.textDim} />
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {CARE.map(([kind, icon, label]) => (
              <Chip key={kind} label={label} icon={icon} onPress={() => api.post(`/v1/pets/${p.id}/care`, { kind }).then(pets.refetch)} />
            ))}
          </View>
          {p.care.slice(0, 3).map((c) => (
            <Text key={c.id} style={[type.small, { color: t.textDim }]}>{who(c.user_id)} · {CARE.find((x) => x[0] === c.kind)?.[2] ?? c.kind} · {ago(c.created_at)}</Text>
          ))}
        </Card>
      ))}
      <Card style={{ gap: 12 }}>
        {pets.data?.length === 0 ? <Hint art="pet" title="Keep pet care in sync" body="Log walks, meals and medicine so nobody does it twice." /> : null}
        <TextField label="Pet name" value={name} onChangeText={setName} placeholder="Coco" />
        <Button title="Add a pet" variant="soft" icon="add" disabled={!name.trim()} onPress={() => api.post(`/v1/circles/${circleId}/pets`, { name, species: 'dog' }).then(() => { setName(''); pets.refetch(); })} />
      </Card>
    </>
  );
}

export function Lists({ circleId }: { circleId: string }) {
  const t = useTheme();
  const lists = useQuery(() => api.get<ListT[]>(`/v1/circles/${circleId}/lists`), [circleId]);
  const [title, setTitle] = useState('');
  const [text, setText] = useState<Record<string, string>>({});
  const add = (l: string) => {
    const v = (text[l] ?? '').trim();
    if (v) api.post(`/v1/lists/${l}/items`, { text: v }).then(() => { setText((s) => ({ ...s, [l]: '' })); lists.refetch(); });
  };
  return (
    <>
      <Title>Lists</Title>
      {lists.data === undefined ? <Loading /> : null}
      {lists.data?.map((l) => (
        <Card key={l.id} style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[type.h2, { color: t.text }]}>{l.title}</Text>
            <Pressable hitSlop={10} accessibilityLabel={`Delete ${l.title}`} onPress={() => confirmDelete(l.title, () => api.del(`/v1/lists/${l.id}`).then(lists.refetch))}>
              <Ionicons name="trash-outline" size={20} color={t.textDim} />
            </Pressable>
          </View>
          {l.items.map((it) => (
            <Pressable key={it.id} onPress={() => api.patch(`/v1/items/${it.id}`, { done: !it.done }).then(lists.refetch)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}>
              <Ionicons name={it.done ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={it.done ? t.success : t.textDim} />
              <Text style={[type.body, { color: t.text, flex: 1, opacity: it.done ? 0.5 : 1, textDecorationLine: it.done ? 'line-through' : 'none' }]}>{it.text}</Text>
            </Pressable>
          ))}
          <TextField label="Add item" value={text[l.id] ?? ''} onChangeText={(v) => setText((s) => ({ ...s, [l.id]: v }))} onSubmitEditing={() => add(l.id)} returnKeyType="done" />
        </Card>
      ))}
      <Card style={{ gap: 12 }}>
        <TextField label="New list" value={title} onChangeText={setTitle} placeholder="Groceries" />
        <Button title="Create list" variant="soft" icon="add" disabled={!title.trim()} onPress={() => api.post(`/v1/circles/${circleId}/lists`, { title, kind: 'shopping' }).then(() => { setTitle(''); lists.refetch(); })} />
      </Card>
    </>
  );
}

export function Events({ circleId }: { circleId: string }) {
  const t = useTheme();
  const events = useQuery(() => api.get<Gathering[]>(`/v1/circles/${circleId}/gatherings`), [circleId]);
  const [title, setTitle] = useState('');
  const [day, setDay] = useState(0);
  const [hour, setHour] = useState(19);
  const when = () => {
    const d = new Date();
    d.setDate(d.getDate() + day);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  return (
    <>
      <Title>Upcoming events</Title>
      <Card style={{ gap: 14 }}>
        {events.data?.length === 0 ? <Hint art="event" title="Nothing planned" body="Dinners, school runs, birthdays: everyone gets notified." /> : null}
        {events.data === undefined ? <Loading /> : null}
      {events.data?.map((g) => (
          <View key={g.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <Ionicons name="calendar" size={24} color={t.accent} />
            <View style={{ flex: 1 }}>
              <Text style={[type.h2, { color: t.text }]}>{g.title}</Text>
              <Text style={[type.small, { color: t.textDim }]}>{dayLabel(new Date(g.starts_at))} · {clock(g.starts_at)}</Text>
            </View>
            <Pressable hitSlop={10} accessibilityLabel={`Delete ${g.title}`} onPress={() => confirmDelete(g.title, () => api.del(`/v1/gatherings/${g.id}`).then(events.refetch))}>
              <Ionicons name="trash-outline" size={20} color={t.textDim} />
            </Pressable>
          </View>
        ))}
      </Card>
      <Card style={{ gap: 12 }}>
        <TextField label="What" value={title} onChangeText={setTitle} placeholder="Dinner at home" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {[0, 1, 2, 3, 7].map((d) => (
            <Chip key={d} label={d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : `In ${d} days`} selected={day === d} onPress={() => setDay(d)} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Chip label="" icon="remove" onPress={() => setHour((h) => (h + 23) % 24)} />
          <Text style={[type.h2, { color: t.text, flex: 1, textAlign: 'center' }]}>{dayLabel(when())} · {clock(when().toISOString())}</Text>
          <Chip label="" icon="add" onPress={() => setHour((h) => (h + 1) % 24)} />
        </View>
        <Button title="Add event" variant="soft" disabled={!title.trim()} onPress={() => api.post(`/v1/circles/${circleId}/gatherings`, { title, starts_at: when().toISOString() }).then(() => { setTitle(''); events.refetch(); })} />
      </Card>
    </>
  );
}
