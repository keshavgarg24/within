import { useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { PeopleSheet } from '@/components/chat/PeopleSheet';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Empty, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { syncChats } from '@/lib/chat/store';
import { usePeople } from '@/store/people';
import { radius, type, useTheme } from '@/theme';

type List = { id: string; name: string; members: string[] };

/** Broadcast lists: one message that arrives in each person's own chat with you. */
export default function Broadcasts() {
  const t = useTheme();
  const people = usePeople();
  const lists = useQuery(() => api.get<List[]>('/v1/broadcasts'), []);
  const [name, setName] = useState('');
  const [picking, setPicking] = useState<List | 'new' | null>(null);
  const [text, setText] = useState<Record<string, string>>({});

  const save = async (members: string[]) => {
    try {
      if (picking === 'new') {
        await api.post('/v1/broadcasts', { name: name.trim(), members });
        setName('');
      } else if (picking) await api.put(`/v1/broadcasts/${picking.id}`, { name: picking.name, members });
      lists.refetch();
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : '');
    }
  };

  const send = async (l: List) => {
    const body = text[l.id]?.trim();
    if (!body) return;
    try {
      const r = await api.post<{ sent: number; skipped: number }>(`/v1/broadcasts/${l.id}/send`, { body });
      setText({ ...text, [l.id]: '' });
      syncChats().catch(() => {});
      Alert.alert('Sent', `Delivered to ${r.sent}${r.skipped ? `, ${r.skipped} not accepting messages` : ''}.`);
    } catch (e) {
      Alert.alert('Could not send', e instanceof Error ? e.message : '');
    }
  };

  return (
    <ScreenFrame title="Broadcast lists" keyboard>
      <TextField label="New list" icon="megaphone-outline" value={name} onChangeText={setName} placeholder="Family announcements" />
      <Button title="Choose people" variant="soft" disabled={!name.trim()} onPress={() => setPicking('new')} />
      {!lists.loading && !lists.data?.length ? <Empty art="chat" title="No lists yet" body="People get your broadcast as an ordinary message and reply only to you." /> : null}
      {(lists.data ?? []).map((l) => (
        <View key={l.id} style={{ backgroundColor: t.surface, borderRadius: radius.md, padding: 14, gap: 10 }}>
          <Text style={[type.h2, { color: t.text }]}>{l.name}</Text>
          <Text numberOfLines={2} style={[type.small, { color: t.textDim }]}>{l.members.map((m) => people.name(m)).join(', ')}</Text>
          <TextInput value={text[l.id] ?? ''} onChangeText={(v) => setText({ ...text, [l.id]: v })} placeholder="Message to everyone on this list" placeholderTextColor={t.textDim} multiline style={{ backgroundColor: t.bg, color: t.text, borderRadius: 12, padding: 12, minHeight: 44 }} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button title="Send" variant="accent" size="sm" onPress={() => send(l)} disabled={!text[l.id]?.trim()} />
            <Button title="Edit people" variant="soft" size="sm" onPress={() => setPicking(l)} />
            <Button title="Delete" variant="outline" size="sm" onPress={() => api.del(`/v1/broadcasts/${l.id}`).then(lists.refetch)} />
          </View>
        </View>
      ))}
      <PeopleSheet visible={!!picking} title="Who gets it" selected={picking && picking !== 'new' ? picking.members : []} onClose={() => setPicking(null)} onDone={save} />
    </ScreenFrame>
  );
}
