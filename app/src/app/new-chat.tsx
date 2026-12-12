import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Empty, SearchField, Segmented, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { syncChats } from '@/lib/chat/store';
import { useAuth } from '@/store/auth';
import { usePeople } from '@/store/people';
import { radius, type, useTheme } from '@/theme';

export default function NewChat() {
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const people = usePeople();
  const [mode, setMode] = useState<'dm' | 'group'>('dm');
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    people.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const list = useMemo(() => Object.values(people.byId).filter((p) => p.id !== me.id && p.display_name.toLowerCase().includes(q.trim().toLowerCase())), [people.byId, q, me.id]);

  const open = async (ids: string[]) => {
    setBusy(true);
    try {
      const r = await api.post<{ id: string; needs_invite?: string[] }>('/v1/rooms', ids.length === 1 && mode === 'dm' ? { kind: 'dm', user_ids: ids } : { kind: 'group', name: name.trim(), user_ids: ids });
      if (r.needs_invite?.length) Alert.alert('Send them the link', 'Some people only join groups they choose to. Share the invite link from group info.');
      await syncChats().catch(() => {});
      // close this sheet first, then open the chat: replacing a sheet in one move can leave iOS stuck
      router.back();
      setTimeout(() => router.push(`/chat/${r.id}` as never), 380);
    } catch (e) {
      Alert.alert('Could not start the chat', e instanceof Error ? e.message : '');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame title="New chat" modal keyboard footer={mode === 'group' ? <Button title={`Create group (${picked.length})`} variant="accent" onPress={() => open(picked)} loading={busy} disabled={!picked.length || !name.trim()} /> : undefined}>
      <Segmented<'dm' | 'group'> options={[{ id: 'dm', label: 'Message' }, { id: 'group', label: 'New group' }]} value={mode} onChange={(m) => { setMode(m); setPicked([]); }} />
      {mode === 'group' ? <TextField label="Group name" icon="people-outline" value={name} onChangeText={setName} placeholder="Weekend plans" /> : null}
      <SearchField value={q} onChangeText={setQ} placeholder="Search people" />
      {list.length === 0 ? <Empty art="circle" title="No one to chat with yet" body="Join a space or add friends first." /> : null}
      {list.map((p) => {
        const on = picked.includes(p.id);
        return (
          <Pressable
            key={p.id}
            onPress={() => (mode === 'group' ? setPicked(on ? picked.filter((x) => x !== p.id) : [...picked, p.id]) : open([p.id]))}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.lg, backgroundColor: on ? t.accentSoft : t.surface }}
          >
            <Avatar name={p.display_name} avatarKey={p.avatar_key} size={46} />
            <View style={{ flex: 1 }}>
              <Text style={[type.h2, { color: t.text }]}>{p.display_name}</Text>
              <Text style={[type.small, { color: t.textDim }]}>@{p.username}</Text>
            </View>
            {mode === 'group' ? <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={on ? t.accent : t.textDim} /> : null}
          </Pressable>
        );
      })}
      {mode === 'group' ? <View style={{ height: 70 }} /> : null}
    </ScreenFrame>
  );
}
