import { useDecoy } from '@/lib/decoy';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Share, Text, View } from 'react-native';
import { Sheet } from '@/components/chat/Sheet';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Banner, Button, Card, Group, ListSkeleton, Row, SectionTitle, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api, friendly } from '@/lib/api';
import { googleIdToken, useGoogleEnabled } from '@/lib/google';
import { ago } from '@/lib/format';
import { useAuth } from '@/store/auth';
import { type, useTheme } from '@/theme';
import type { SessionInfo } from '@/types';

type Panel = null | 'verify' | 'email' | 'password' | 'delete';

export default function Account() {
  const covered = useDecoy((x) => x.active);
  const google_ready = useGoogleEnabled();
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const refreshMe = useAuth((s) => s.refreshMe);
  const signOut = useAuth((s) => s.signOut);
  const sessions = useQuery(() => api.get<SessionInfo[]>('/v1/auth/sessions'), []);
  const [panel, setPanel] = useState<Panel>(null);
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [oldPw, setOldPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      if (done) Alert.alert(done);
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };
  const close = () => { setPanel(null); setCode(''); setEmail(''); setOldPw(''); setNewPw(''); setErr(null); };

  const sendCode = () => run(() => api.post('/v1/auth/verify/send'), 'Code sent. Check your email.');
  const verify = () => run(async () => { await api.post('/v1/auth/verify', { code: code.trim() }); await refreshMe(); close(); }, 'Email verified');
  const changeEmail = () => run(async () => { await api.post('/v1/me/email', { new_email: email.trim(), password: oldPw }); setPanel('verify'); setCode(''); }, 'We sent a code to the new address.');
  const confirmEmail = () => run(async () => { await api.post('/v1/me/email/confirm', { new_email: email.trim(), code: code.trim() }); await refreshMe(); close(); }, 'Email changed');
  const changePw = () => run(async () => { await api.post('/v1/auth/password', { old_password: oldPw, code: code.trim(), new_password: newPw }); await refreshMe(); close(); }, 'Password saved');
  const sendPwCode = () => run(() => api.post('/v1/auth/forgot', { email: me.email }), 'We emailed you a code.');
  const link = async () => {
    try {
      const idToken = await googleIdToken();
      if (idToken) await run(async () => { await api.post('/v1/me/google', { id_token: idToken, password: oldPw || undefined }); await refreshMe(); }, 'Google linked');
    } catch (e) {
      Alert.alert('Google', e instanceof Error ? e.message : 'Could not link.');
    }
  };
  const unlink = () => run(async () => { await api.del('/v1/me/google'); await refreshMe(); }, 'Google unlinked');
  const exportData = async () => {
    try {
      const text = await api.text('/v1/me/export');
      await Share.share({ message: text, title: 'My Within data' });
    } catch {
      Alert.alert('Could not export', 'Try again in a moment.');
    }
  };
  const remove = () => run(async () => {
    await api.del('/v1/me', { password: oldPw });
    await refreshMe(); // the "deleted" screen is shown by the root layout once the account is marked for removal
  });

  // someone looking through the second space must not export or delete the account, or see its devices
  if (covered) return <ScreenFrame title="Account">{null}</ScreenFrame>;
  return (
    <ScreenFrame title="Account" refreshing={sessions.loading} onRefresh={sessions.refetch} keyboard>
      <Group>
        <Row icon="mail" title={me.email ?? 'No email'} subtitle={me.email_verified === false ? 'Not verified' : 'Verified'} onPress={me.email_verified !== false ? undefined : () => { setPanel('verify'); sendCode(); }} />
        <Row icon="swap-horizontal" title="Change email" onPress={() => setPanel('email')} />
        <Row icon="key" title={me.has_password ? 'Change password' : 'Set a password'} onPress={() => setPanel('password')} />
        {google_ready ? <Row icon="logo-google" title="Google" subtitle={me.google_linked ? 'Linked. You can sign in with it' : 'Link to sign in faster'} right={<Button title={me.google_linked ? 'Unlink' : 'Link'} size="sm" variant="soft" onPress={me.google_linked ? unlink : link} />} /> : null}
      </Group>

      <Sheet visible={panel === 'verify'} onClose={close} title="Verify your email">
        <View style={{ gap: 12, paddingHorizontal: 18, paddingBottom: 14 }}>
          {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
          <Text style={[type.h2, { color: t.text }]}>Enter the 6 digit code</Text>
          <TextField label="Code" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} />
          <Button title="Confirm" variant="accent" loading={busy} disabled={code.length < 6} onPress={email ? confirmEmail : verify} />
          <Button title="Send a new code" variant="soft" size="md" onPress={sendCode} />
        </View>
      </Sheet>
      <Sheet visible={panel === 'email'} onClose={close} title="Change email">
        <View style={{ gap: 12, paddingHorizontal: 18, paddingBottom: 14 }}>
          {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
          <TextField label="New email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
          <TextField label="Your password" value={oldPw} onChangeText={setOldPw} secureTextEntry />
          <Button title="Send code" variant="accent" loading={busy} disabled={!email.includes('@') || !oldPw} onPress={changeEmail} />
        </View>
      </Sheet>
      <Sheet visible={panel === 'password'} onClose={close} title="Password">
        <View style={{ gap: 12, paddingHorizontal: 18, paddingBottom: 14 }}>
          {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
          {me.has_password ? (
            <TextField label="Current password" value={oldPw} onChangeText={setOldPw} secureTextEntry />
          ) : (
            <>
              <Button title="Email me a code" variant="soft" size="md" onPress={sendPwCode} />
              <TextField label="Code from the email" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" />
            </>
          )}
          <TextField label="New password (8+ characters)" value={newPw} onChangeText={setNewPw} secureTextEntry />
          <Button title="Save password" variant="accent" loading={busy} disabled={newPw.length < 8 || (!me.has_password && code.length < 6)} onPress={changePw} />
        </View>
      </Sheet>
      {err && !panel ? <Banner tone="danger" title={err} /> : null}

      <SectionTitle>Where you are signed in</SectionTitle>
      {sessions.loading && !sessions.data ? <ListSkeleton rows={2} /> : null}
      <Group>
        {sessions.data?.map((s) => (
          <Row key={s.id} icon="phone-portrait" title={s.device_name || 'Device'} subtitle={s.current ? 'This phone' : `Active ${ago(s.last_used_at)}`} right={s.current ? undefined : <Button title="Sign out" size="sm" variant="soft" onPress={() => api.del(`/v1/auth/sessions/${s.id}`).then(sessions.refetch)} />} />
        ))}
      </Group>

      <SectionTitle>Your data</SectionTitle>
      <Group>
        <Row icon="download" title="Export my data" subtitle="Everything we hold about you, as a file" onPress={exportData} />
        <Row icon="trash" title="Delete my account" subtitle="Removed for good after 7 days. Sign in again to cancel" danger onPress={() => setPanel('delete')} />
      </Group>
      <Sheet visible={panel === 'delete'} onClose={close} title="Delete account">
        <View style={{ gap: 12, paddingHorizontal: 18, paddingBottom: 14 }}>
          {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
          <Text style={[type.h2, { color: t.danger }]}>Delete your account?</Text>
          <Text style={[type.small, { color: t.textDim }]}>Your location history, messages, photos and spaces memberships are erased after 7 days. Until then, signing in again restores everything.</Text>
          {me.has_password ? <TextField label="Your password" value={oldPw} onChangeText={setOldPw} secureTextEntry /> : null}
          <Button title="Delete after 7 days" variant="danger" loading={busy} disabled={me.has_password && !oldPw} onPress={remove} />
          <Button title="Keep my account" variant="soft" size="md" onPress={close} />
        </View>
      </Sheet>
      <Button title="Sign out" variant="outline" onPress={() => void signOut()} />
    </ScreenFrame>
  );
}
