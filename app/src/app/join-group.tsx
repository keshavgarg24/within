import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Empty } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { syncChats } from '@/lib/chat/store';
import { type, useTheme } from '@/theme';

type Invite = { id: string; name: string; description: string; members: number; approval: boolean; joined: boolean };

/** Opened by a group invite link (within://join-group?code=...). */
export default function JoinGroup() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const t = useTheme();
  const router = useRouter();
  const q = useQuery(() => api.get<Invite>(`/v1/group-invites/${encodeURIComponent(code ?? '')}`), [code]);
  const [busy, setBusy] = useState(false);
  const d = q.data;

  const join = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ id: string; joined: boolean }>(`/v1/group-invites/${encodeURIComponent(code)}`);
      if (!r.joined) {
        Alert.alert('Request sent', 'An admin has to let you in.');
        return router.back();
      }
      await syncChats();
      router.back();
      setTimeout(() => router.push(`/chat/${r.id}` as never), 380);
    } catch (e) {
      Alert.alert('Could not join', e instanceof Error ? e.message : '');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame title="Group invite" modal>
      {!q.loading && !d ? <Empty art="chat" title="This link does not work" body="Ask an admin of the group for a new one." /> : null}
      {d ? (
        <View style={{ alignItems: 'center', gap: 10, paddingTop: 30 }}>
          <Text style={[type.title, { color: t.text, textAlign: 'center' }]}>{d.name}</Text>
          <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>{d.description || 'A group on Within'}</Text>
          <Text style={[type.small, { color: t.textDim }]}>{d.members} people</Text>
          <Button title={d.joined ? 'Open chat' : d.approval ? 'Ask to join' : 'Join group'} variant="accent" loading={busy} onPress={d.joined ? () => { router.back(); setTimeout(() => router.push(`/chat/${d.id}` as never), 380); } : join} />
        </View>
      ) : null}
    </ScreenFrame>
  );
}
