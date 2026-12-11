import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { Alert, Linking, Platform, Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Banner, Button, Card, Group, Row, SectionTitle } from '@/components/ui';
import { askToKeepRunning } from '@/lib/keepRunning';
import { useAuth } from '@/store/auth';
import { useFlag } from '@/store/flags';
import { useSettings } from '@/store/settings';
import { type, useTheme } from '@/theme';

export default function Settings() {
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const signOut = useAuth((s) => s.signOut);
  const units = useSettings((s) => s.units);
  const linksOn = useFlag('live_links');
  const limitsOn = useFlag('limit_requests');

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'Location sharing and alerts stop on this phone until you sign in again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);

  return (
    <ScreenFrame title="Settings">
      <Card onPress={() => router.push('/edit-profile')} style={{ alignItems: 'center', gap: 6, paddingVertical: 22 }}>
        <Avatar name={me.display_name} avatarKey={me.avatar_key} size={92} />
        <Text style={[type.h1, { color: t.text }]}>{me.display_name}</Text>
        <Text style={[type.small, { color: t.textDim }]}>@{me.username}</Text>
        <Text style={[type.small, { color: t.accent, fontWeight: '800' }]}>Edit profile</Text>
      </Card>
      {me.email && !me.email_verified ? <Banner tone="warning" title="Verify your email" body="So you can recover your account and get alerts by email." action="Verify" onAction={() => router.push('/settings/account')} /> : null}

      <SectionTitle>You</SectionTitle>
      <Group>
        <Row icon="person-circle" title="Account" subtitle="Email, password, Google, devices" onPress={() => router.push('/settings/account')} />
        <Row icon="notifications" title="Notifications" subtitle="What reaches you, and when" onPress={() => router.push('/settings/alerts')} />
        <Row icon="shield-checkmark" title="Privacy centre" subtitle="Profiles, locks, screenshots, who sees what" onPress={() => router.push('/settings/privacy-center')} />
        {limitsOn ? <Row icon="speedometer" title="Plan and limits" subtitle="Spaces, members, places" onPress={() => router.push('/settings/limits')} /> : null}
      </Group>
      <SectionTitle>People</SectionTitle>
      <Group>
        <Row icon="people" title="Friends" onPress={() => router.push('/friends')} />
        <Row icon="call" title="Emergency contacts" onPress={() => router.push('/contacts')} />
        {linksOn ? <Row icon="link" title="Live links" subtitle="Share where you are with anyone" onPress={() => router.push('/share-links')} /> : null}
      </Group>
      <SectionTitle>Phone</SectionTitle>
      <Group>
        {Platform.OS === 'android' ? <Row icon="battery-charging" title="Keep Within running" subtitle="So location sharing is not stopped to save battery" onPress={() => void askToKeepRunning(true)} /> : null}
        <Row icon="location" title="Location permission" subtitle='Choose "Always" and "Precise"' onPress={() => Linking.openSettings()} />
        <Row icon="resize" title="Units" subtitle={units === 'metric' ? 'Kilometres' : 'Miles'} onPress={() => useSettings.getState().patch({ units: units === 'metric' ? 'imperial' : 'metric' }).catch(() => {})} />
        {Platform.OS === 'ios' ? <Row icon="mic" title="Siri" subtitle='Try "Hey Siri, check in with Within"' onPress={() => Linking.openSettings()} /> : null}
      </Group>
      <SectionTitle>About</SectionTitle>
      <Group>
        <Row icon="shield-checkmark" title="Privacy policy" onPress={() => Linking.openURL(`${Constants.expoConfig?.extra?.apiUrl}/privacy`)} />
        <Row icon="help-circle" title="Help and support" subtitle="Write to the team and see answers" onPress={() => router.push('/settings/support' as never)} />
        <Row icon="document-text" title="Terms" onPress={() => Linking.openURL(`${Constants.expoConfig?.extra?.apiUrl}/terms`)} />
        {me.is_admin ? <Row icon="construct" title="Admin console" onPress={() => Linking.openURL(`${Constants.expoConfig?.extra?.apiUrl}/admin`)} /> : null}
      </Group>
      <Button title="Sign out" variant="outline" onPress={confirmSignOut} />
      <View style={{ height: 4 }} />
      <Text style={[type.tiny, { color: t.textDim, textAlign: 'center' }]}>Within {Constants.expoConfig?.version} · made privately for family</Text>
    </ScreenFrame>
  );
}
