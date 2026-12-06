import { useRouter } from 'expo-router';
import { Alert, Linking, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { Avatar } from '@/components/Avatar';
import { Screen, SectionTitle } from '@/components/Screen';
import { Button, Card, Row } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { useUi } from '@/store/ui';
import { space, type, useTheme } from '@/theme';
import { stopTracking } from '@/lib/tracking';

export default function Me() {
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const signOut = useAuth((s) => s.signOut);
  const unread = useUi((s) => s.unread);

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'Location sharing stops on this phone until you sign in again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: async () => { await stopTracking().catch(() => {}); await signOut(); } },
    ]);

  return (
    <Screen title="Me" tabs>
      <Card style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xl }}>
        <Avatar name={me.display_name} avatarKey={me.avatar_key} size={96} />
        <Text style={[type.h1, { color: t.text }]}>{me.display_name}</Text>
        <Text style={[type.small, { color: t.textDim }]}>@{me.username}</Text>
        {me.status ? <Text style={[type.body, { color: t.text, textAlign: 'center' }]}>{me.status}</Text> : null}
        {me.bio ? <Text style={[type.small, { color: t.textDim, textAlign: 'center' }]}>{me.bio}</Text> : null}
        <Button title="Edit profile" variant="soft" icon="create-outline" onPress={() => router.push('/edit-profile')} style={{ height: 42, marginTop: space.sm }} />
      </Card>

      <SectionTitle>Activity</SectionTitle>
      <Card style={{ padding: 0 }}>
        <Row icon="notifications" title="Notifications" subtitle={unread ? `${unread} new` : 'You are all caught up'} onPress={() => router.push('/notifications')} />
        <Row icon="people" title="Friends" subtitle="Find people and manage requests" onPress={() => router.push('/friends')} />
      </Card>

      <SectionTitle>Safety</SectionTitle>
      <Card style={{ padding: 0 }}>
        <Row icon="call" title="Emergency contacts" subtitle="Who to call if you need help" onPress={() => router.push('/contacts')} />
        <Row icon="location" title="Location permission" subtitle='Set to "Always" so circles see you in the background' onPress={() => Linking.openSettings()} />
      </Card>

      <SectionTitle>Account</SectionTitle>
      <Card style={{ padding: 0 }}>
        <Row icon="log-out" title="Sign out" danger onPress={confirmSignOut} />
      </Card>
      <Text style={[type.tiny, { color: t.textDim, textAlign: 'center', marginTop: space.md }]}>Within {Constants.expoConfig?.version} · private build</Text>
    </Screen>
  );
}
