import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { AuthShell } from '@/components/auth/AuthShell';
import { GoogleButton } from '@/components/GoogleButton';
import { Button, TextField } from '@/components/ui';
import { friendly } from '@/lib/api';
import { googleIdToken, useGoogleEnabled } from '@/lib/google';
import { useAuth } from '@/store/auth';
import { type, useTheme } from '@/theme';

export default function SignIn() {
  const google_ready = useGoogleEnabled();
  const t = useTheme();
  const router = useRouter();
  const { signIn, signInWithGoogle, requestCode, notice } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'email' | 'google' | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const run = async (kind: 'email' | 'google', f: () => Promise<void>) => {
    setErr(null);
    setBusy(kind);
    try {
      await f();
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Could not sign in');
    } finally {
      setBusy(null);
    }
  };
  const toCode = () => router.push({ pathname: '/code' as never, params: { email: email.trim().toLowerCase() } });
  const submit = () =>
    run('email', async () => {
      if ((await signIn(email.trim(), password)) === 'code') toCode();
    });
  const emailCode = () =>
    run('email', async () => {
      await requestCode(email.trim().toLowerCase());
      toCode();
    });
  const google = () =>
    run('google', async () => {
      const token = await googleIdToken();
      if (token) await signInWithGoogle(token);
    });

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to see your people." back scene={{ prop: 'home', mood: 'smile' }}>
      <TextField label="Email" icon="mail-outline" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" returnKeyType="next" />
      <TextField label="Password" icon="lock-closed-outline" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={submit} returnKeyType="go" />
      <Pressable onPress={() => router.push({ pathname: '/forgot', params: { email } })} style={{ alignSelf: 'flex-end' }} hitSlop={8}>
        <Text style={[type.small, { color: t.accent, fontWeight: '700' }]}>Forgot password?</Text>
      </Pressable>
      {err || notice ? <Text style={[type.small, { color: t.danger }]}>{err ?? notice}</Text> : null}
      <Button title="Sign in" variant="accent" onPress={submit} loading={busy === 'email'} disabled={!email || !password} />
      <Button title="Email me a sign-in code" variant="soft" onPress={emailCode} disabled={!email.includes('@')} />
      {google_ready ? <GoogleButton onPress={google} loading={busy === 'google'} /> : null}
      <Pressable onPress={() => router.replace('/sign-up')} style={{ alignItems: 'center', padding: 10 }}>
        <Text style={{ color: t.textDim }}>
          New here? <Text style={{ color: t.accent, fontWeight: '800' }}>Create an account</Text>
        </Text>
      </Pressable>
    </AuthShell>
  );
}
