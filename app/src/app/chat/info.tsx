import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Text } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Card, Group, ListSkeleton, Row, SectionTitle, TextField, Toggle } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { usePeople } from '@/store/people';
import { type, useTheme } from '@/theme';

type Detail = {
  room: { id: string; kind: 'dm' | 'group' | 'circle'; name: string; avatar_key: string | null };
  members: { id: string; username: string; display_name: string; avatar_key: string | null; role: 'admin' | 'member' }[];
};

/** Chat details: who is in it, mute and pin, group name and members. */
export default function ChatInfo() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const people = usePeople();
  const q = useQuery(() => api.get<Detail>(`/v1/rooms/${id}`), [id]);
  const rooms = useQuery(() => api.get<{ id: string; pinned?: boolean; muted_until?: string | null }[]>('/v1/rooms'), []);
  const mine = rooms.data?.find((r) => r.id === id);
  const [name, setName] = useState<string | null>(null);
  const d = q.data;
  const isAdmin = d?.members.find((m) => m.id === me.id)?.role === 'admin';
  const group = d?.room.kind === 'group';

  const prefs = async (b: { mute_minutes?: number; pinned?: boolean }) => {
    await api.put(`/v1/rooms/${id}/prefs`, b);
    rooms.refetch();
  };
  const addPeople = async () => {
    await people.load();
    const have = new Set(d?.members.map((m) => m.id));
    const options = Object.values(people.byId).filter((p) => !have.has(p.id));
    if (options.length === 0) return Alert.alert('Everyone you know is already here');
    Alert.alert('Add someone', undefined, [
      ...options.slice(0, 6).map((p) => ({ text: p.display_name, onPress: () => api.post(`/v1/rooms/${id}/members`, { user_ids: [p.id] }).then(q.refetch).catch((e) => Alert.alert('Could not add', e.message)) })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  return (
    <ScreenFrame title={group ? 'Group info' : 'Chat info'} refreshing={q.loading} onRefresh={q.refetch}>
      {q.loading && !d ? <ListSkeleton rows={3} /> : null}
      {group && d ? (
        <Card style={{ gap: 12 }}>
          <TextField label="Group name" icon="people-outline" value={name ?? d.room.name} onChangeText={setName} editable={isAdmin} />
          {isAdmin && name !== null && name.trim() && name !== d.room.name ? (
            <Button title="Save name" variant="soft" size="md" onPress={() => api.patch(`/v1/rooms/${id}`, { name: name.trim() }).then(() => { setName(null); q.refetch(); })} />
          ) : null}
        </Card>
      ) : null}
      <Group>
        <Row icon="notifications-off" title="Mute notifications" subtitle={mine?.muted_until ? 'Muted' : 'You get a push for new messages'} right={<Toggle value={!!mine?.muted_until} onChange={(v) => prefs({ mute_minutes: v ? -1 : 0 })} />} />
        <Row icon="pin" title="Pin to top" right={<Toggle value={!!mine?.pinned} onChange={(v) => prefs({ pinned: v })} />} />
      </Group>
      <SectionTitle action={group && isAdmin ? <Text style={[type.small, { color: t.accent, fontWeight: '800' }]} onPress={addPeople}>Add</Text> : undefined}>{d?.members.length ?? 0} people</SectionTitle>
      <Group>
        {(d?.members ?? []).map((m) => (
          <Row
            key={m.id}
            title={m.id === me.id ? 'You' : m.display_name}
            subtitle={m.role === 'admin' && group ? 'Group admin' : `@${m.username}`}
            onPress={m.id === me.id ? undefined : () => router.push(`/profile/${m.id}`)}
            right={
              group && isAdmin && m.id !== me.id ? (
                <Button title="Remove" variant="soft" size="sm" onPress={() => api.del(`/v1/rooms/${id}/members/${m.id}`).then(q.refetch)} />
              ) : undefined
            }
          />
        ))}
      </Group>
      {group ? (
        <Button
          title="Leave group"
          variant="outline"
          onPress={() => Alert.alert('Leave this group?', undefined, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Leave', style: 'destructive', onPress: () => api.del(`/v1/rooms/${id}/members/${me.id}`).then(() => router.dismissAll()) },
          ])}
        />
      ) : null}
    </ScreenFrame>
  );
}
