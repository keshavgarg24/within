import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Screen } from '@/components/Screen';
import { Button, Empty, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { usePeople } from '@/store/people';
import { radius, space, type, useTheme } from '@/theme';

export default function NewChat() {
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const people = usePeople();
  const [group, setGroup] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    people.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const list = Object.values(people.byId).filter((p) => p.id !== me.id);

  const open = async (ids: string[]) => {
    setBusy(true);
    try {
      const r = await api.post<{ id: string }>('/v1/rooms', ids.length === 1 && !group ? { kind: 'dm', user_ids: ids } : { kind: 'group', name, user_ids: ids });
      router.replace(`/chat/${r.id}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title={group ? 'New group' : 'New chat'}>
      <Pressable onPress={() => { setGroup(!group); setPicked([]); }}>
        <Text style={{ color: t.accent, fontWeight: '700' }}>{group ? 'Switch to a single chat' : 'Create a group instead'}</Text>
      </Pressable>
      {group ? <TextField label="Group name" value={name} onChangeText={setName} placeholder="Weekend plans" /> : null}
      {list.length === 0 ? <Empty icon="people" title="No one to chat with yet" body="Join a circle or add friends first." /> : null}
      {list.map((p) => {
        const on = picked.includes(p.id);
        return (
          <Pressable
            key={p.id}
            onPress={() => (group ? setPicked(on ? picked.filter((x) => x !== p.id) : [...picked, p.id]) : open([p.id]))}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.lg, backgroundColor: on ? t.primarySoft : t.surface, borderWidth: 1, borderColor: on ? t.primary : t.border }}
          >
            <Avatar name={p.display_name} avatarKey={p.avatar_key} size={44} />
            <View style={{ flex: 1 }}>
              <Text style={[type.h2, { color: t.text }]}>{p.display_name}</Text>
              <Text style={[type.small, { color: t.textDim }]}>@{p.username}</Text>
            </View>
          </Pressable>
        );
      })}
      {group ? <Button title={`Create group (${picked.length})`} onPress={() => open(picked)} loading={busy} disabled={!name.trim() || picked.length < 1} style={{ marginTop: space.md }} /> : null}
    </Screen>
  );
}
