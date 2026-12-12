import { API_URL } from '@/lib/config';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Share, Text, View } from 'react-native';
import { QrCode } from '@/components/QrCode';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Banner, Button, Card, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { useToasts } from '@/store/toasts';
import { type, useTheme } from '@/theme';
import type { Circle } from '@/types';

export default function Invite() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const q = useQuery(() => api.get<Circle[]>('/v1/circles'), []);
  const circle = q.data?.find((c) => c.id === id);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const link = `${API_URL}/join/${circle?.invite_code}`;
  const message = `Join "${circle?.name}" on Within: ${link}\nOr open the app, tap Join and enter ${circle?.invite_code}.`;
  const invite = async () => {
    setBusy(true);
    try {
      await api.post(`/v1/circles/${id}/invite-email`, { email: email.trim() });
      setEmail('');
      setSent(true);
    } catch (e) {
      Alert.alert('Could not send', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  };
  const rotate = () =>
    Alert.alert('Make a new code?', 'The old code stops working straight away.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'New code', onPress: () => api.post(`/v1/circles/${id}/invite/rotate`).then(q.refetch) },
    ]);

  return (
    <ScreenFrame title="Invite people" modal keyboard>
      {circle?.invite_code ? (
        <Card style={{ alignItems: 'center', gap: 14, paddingVertical: 24 }}>
          <QrCode value={link} size={190} />
          <Text selectable style={{ color: t.text, fontSize: 34, fontWeight: '900', letterSpacing: 6 }}>{circle.invite_code}</Text>
          <Text style={[type.small, { color: t.textDim, textAlign: 'center' }]}>Point a camera at the code, or share it.{circle.settings.join_approval ? ' New people need your approval.' : ''}</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Share" icon="share-outline" variant="accent" size="md" onPress={() => Share.share({ message })} />
            <Button title="Copy" icon="copy-outline" variant="soft" size="md" onPress={async () => { await Clipboard.setStringAsync(circle.invite_code!); useToasts.getState().push({ title: 'Copied', icon: 'copy' }); }} />
          </View>
        </Card>
      ) : null}
      <Card style={{ gap: 12 }}>
        <Text style={[type.h2, { color: t.text }]}>Invite by email</Text>
        <TextField label="Their email" icon="mail-outline" placeholder="name@example.com" returnKeyType="send" onSubmitEditing={() => email.includes('@') && invite()} value={email} onChangeText={(v) => { setEmail(v); setSent(false); }} keyboardType="email-address" autoCapitalize="none" />
        <Button title="Send invite" variant="accent" loading={busy} disabled={!email.includes('@')} onPress={invite} />
        {sent ? <Banner tone="success" title="Invite sent. They will get an email with your code." /> : null}
      </Card>
      <Button title="Make a new code" variant="ghost" onPress={rotate} />
    </ScreenFrame>
  );
}
