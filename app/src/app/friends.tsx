import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Sheet } from '@/components/chat/Sheet';
import { Avatar } from '@/components/Avatar';
import { Screen, SectionTitle } from '@/components/Screen';
import { Button, Card, Empty, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api, friendly } from '@/lib/api';
import { space, type, useTheme } from '@/theme';
import type { Friend, Person } from '@/types';

export default function Friends() {
  const t = useTheme();
  const friends = useQuery(() => api.get<Friend[]>('/v1/friends'), []);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Person[]>([]);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const [mail, setMail] = useState<string | null>(null);
  const [mailBusy, setMailBusy] = useState(false);
  const [mailDone, setMailDone] = useState(false);

  const emailInvite = async () => {
    if (!mail) return;
    setMailBusy(true);
    try {
      await api.post('/v1/invite/app', { email: mail.trim() });
      setMailDone(true);
    } catch (e) {
      Alert.alert('Could not send', e instanceof Error ? friendly(e.message) : 'Try again.');
    } finally {
      setMailBusy(false);
    }
  };
  const closeMail = () => { setMail(null); setMailDone(false); };

  const search = async (v: string) => {
    setQ(v);
    if (v.trim().length < 2) return setResults([]);
    setResults(await api.get<Person[]>(`/v1/users/search?q=${encodeURIComponent(v.trim())}`).catch(() => []));
  };

  const add = async (p: Person) => {
    await api.post('/v1/friends', { user_id: p.id });
    setSent({ ...sent, [p.id]: true });
    friends.refetch();
  };

  const incoming = friends.data?.filter((f) => f.direction === 'incoming') ?? [];
  const accepted = friends.data?.filter((f) => f.status === 'accepted') ?? [];
  const outgoing = friends.data?.filter((f) => f.direction === 'outgoing') ?? [];

  const Person = ({ p, children }: { p: Person; children?: React.ReactNode }) => (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }}>
      <Avatar name={p.display_name} avatarKey={p.avatar_key} size={44} />
      <View style={{ flex: 1 }}>
        <Text style={[type.h2, { color: t.text }]}>{p.display_name}</Text>
        <Text style={[type.small, { color: t.textDim }]}>@{p.username}</Text>
      </View>
      {children}
    </Card>
  );

  return (
    <Screen title="Friends" back refreshing={friends.loading} onRefresh={friends.refetch}>
      <TextField label="Find people by username" value={q} onChangeText={search} autoCapitalize="none" autoCorrect={false} />
      {q.includes('@') ? <Button title={`Email an invite to ${q.trim()}`} icon="mail-outline" variant="soft" onPress={() => setMail(q.trim())} /> : <Button title="Invite someone by email" icon="mail-outline" variant="ghost" onPress={() => setMail('')} />}
      {results.map((p) => (
        <Person key={p.id} p={p}>
          <Button title={sent[p.id] ? 'Sent' : 'Add'} variant="soft" disabled={sent[p.id]} onPress={() => add(p)} style={{ height: 38, paddingHorizontal: 16 }} />
        </Person>
      ))}

      {incoming.length ? <SectionTitle>Requests</SectionTitle> : null}
      {incoming.map((f) => (
        <Person key={f.id} p={f}>
          <Button title="Accept" onPress={async () => { await api.post(`/v1/friends/${f.id}/accept`); friends.refetch(); }} style={{ height: 38, paddingHorizontal: 16 }} />
          <Button title="Decline" variant="ghost" onPress={async () => { await api.del(`/v1/friends/${f.id}`); friends.refetch(); }} style={{ height: 38, paddingHorizontal: 10 }} />
        </Person>
      ))}

      <SectionTitle>Friends</SectionTitle>
      {accepted.length === 0 ? <Empty art="circle" title="No friends yet" body="Search for a username to send a request." /> : null}
      {accepted.map((f) => (
        <Person key={f.id} p={f}>
          <Button title="Remove" variant="ghost" onPress={async () => { await api.del(`/v1/friends/${f.id}`); friends.refetch(); }} style={{ height: 38, paddingHorizontal: 10 }} />
        </Person>
      ))}
      {outgoing.length ? <SectionTitle>Waiting for reply</SectionTitle> : null}
      {outgoing.map((f) => (
        <Person key={f.id} p={f}>
          <Button title="Cancel" variant="ghost" onPress={async () => { await api.del(`/v1/friends/${f.id}`); friends.refetch(); }} style={{ height: 38, paddingHorizontal: 10 }} />
        </Person>
      ))}
      <Sheet visible={mail !== null} onClose={closeMail} title="Invite by email">
        <View style={{ gap: 12, paddingHorizontal: 18, paddingBottom: 14 }}>
          <Text style={[type.small, { color: t.textDim }]}>We email them a friendly invitation to install Within. Nothing is shared until they join.</Text>
          <TextField label="Their email" value={mail ?? ''} onChangeText={(v) => { setMail(v); setMailDone(false); }} keyboardType="email-address" autoCapitalize="none" />
          {mailDone ? <Text style={[type.small, { color: t.success }]}>Invite sent</Text> : null}
          <Button title={mailDone ? 'Send another' : 'Send invite'} variant="accent" loading={mailBusy} disabled={!(mail ?? '').includes('@')} onPress={emailInvite} />
        </View>
      </Sheet>
      <View style={{ height: space.xl }} />
    </Screen>
  );
}
