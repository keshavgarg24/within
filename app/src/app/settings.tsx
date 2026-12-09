import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { Alert, Linking, Platform, Text } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Screen, SectionTitle } from '@/components/Screen';
import { Button, Card, Row } from '@/components/ui';
import { unregisterPush } from '@/lib/push';
import { updateWidget } from '@/lib/system';
import { stopTracking } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { space, type, useTheme } from '@/theme';

export default function Settings() {
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const signOut = useAuth((s) => s.signOut);

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'Location sharing and alerts stop on this phone until you sign in again.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          await stopTracking().catch(() => {});
          await unregisterPush();
          updateWidget({ circle: '', people: [] });
          await signOut();
        },
      },
    ]);

  return (
    <Screen title="Settings" back>
      <Card style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xl }}>
        <Avatar name={me.display_name} avatarKey={me.avatar_key} size={96} />
        <Text style={[type.h1, { color: t.text }]}>{me.display_name}</Text>
        <Text style={[type.small, { color: t.textDim }]}>@{me.username}</Text>
        <Button title="Edit profile" variant="soft" icon="create-outline" onPress={() => router.push('/edit-profile')} style={{ height: 42, marginTop: space.sm }} />
      </Card>
      <SectionTitle>People</SectionTitle>
      <Card style={{ padding: 4 }}>
        <Row icon="people" title="Friends" subtitle="Find people and manage requests" onPress={() => router.push('/friends')} />
        <Row icon="call" title="Emergency contacts" onPress={() => router.push('/contacts')} />
      </Card>
      <SectionTitle>Phone</SectionTitle>
      <Card style={{ padding: 4 }}>
        <Row icon="location" title="Location permission" subtitle='Choose "Always" and "Precise"' onPress={() => Linking.openSettings()} />
        <Row icon="notifications" title="Notifications" subtitle="Alerts, sounds and Live Activities" onPress={() => Linking.openSettings()} />
        {Platform.OS === 'ios' ? <Row icon="mic" title="Siri" subtitle='Say "Check in with Within" or "Where is … in Within"' /> : null}
      </Card>
      <Card style={{ padding: 4 }}>
        <Row icon="log-out" title="Sign out" danger onPress={confirmSignOut} />
      </Card>
      <Text style={[type.tiny, { color: t.textDim, textAlign: 'center' }]}>Within {Constants.expoConfig?.version} · private build</Text>
    </Screen>
  );
}
