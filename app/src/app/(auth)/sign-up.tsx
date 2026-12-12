import { useRouter } from 'expo-router';
import { API_URL } from '@/lib/config';
import { useMemo, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { AuthShell } from '@/components/auth/AuthShell';
import { GoogleButton } from '@/components/GoogleButton';
import { Button, TextField } from '@/components/ui';
import { friendly } from '@/lib/api';
import { googleIdToken, useGoogleEnabled } from '@/lib/google';
import { useAuth } from '@/store/auth';
import { type, useTheme } from '@/theme';

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 20);

/** 0-4: length, mixed case, a number, a symbol or a long passphrase. */
function strength(p: string): number {
  let n = 0;
  if (p.length >= 8) n++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) n++;
  if (/\d/.test(p)) n++;
  if (/[^A-Za-z0-9]/.test(p) || p.length >= 14) n++;
  return n;
}

export default function SignUp() {
  const google_ready = useGoogleEnabled();
  const t = useTheme();
  const router = useRouter();
  const { signUp, signInWithGoogle } = useAuth();
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [touchedUser, setTouchedUser] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'email' | 'google' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const score = useMemo(() => strength(password), [password]);

  const onName = (v: string) => {
    setName(v);
    if (!touchedUser) setUsername(slug(v));
  };

  const run = async (kind: 'email' | 'google', f: () => Promise<void>) => {
    setErr(null);
    setBusy(kind);
    try {
      await f();
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Could not create the account');
    } finally {
      setBusy(null);
    }
  };
  const submit = () =>
    run('email', async () => {
      const address = email.trim().toLowerCase();
      const signup = await signUp({ email: address, password, username: username.trim().toLowerCase(), display_name: name.trim() });
      if (signup) router.push({ pathname: '/code' as never, params: { email: address, signup } });
      // otherwise the account is open: the app moves on to the welcome screens by itself
    });
  const google = () =>
    run('google', async () => {
      const token = await googleIdToken();
      if (token) await signInWithGoogle(token);
    });

  const valid = name.trim() && /^[a-z0-9_.]{3,24}$/.test(username.trim().toLowerCase()) && email.includes('@') && password.length >= 8;
  const bar = ['#d92d45', '#d98a1b', '#c9b021', '#2e9e6b'][Math.max(0, score - 1)] ?? t.border;

  return (
    <AuthShell title="Create your account" subtitle="Free, private, and only for the people you invite." back scene={{ prop: 'confetti', mood: 'open', friend: true }}>
      <TextField label="Your name" icon="person-outline" value={name} onChangeText={onName} autoCapitalize="words" autoComplete="name" textContentType="name" />
      <TextField label="Username" icon="at" value={username} onChangeText={(v) => { setTouchedUser(true); setUsername(v.toLowerCase()); }} autoCapitalize="none" autoCorrect={false} hint="3-24 characters: letters, numbers, . and _" />
      <TextField label="Email" icon="mail-outline" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
      <View style={{ gap: 8 }}>
        <TextField label="Password" icon="lock-closed-outline" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" onSubmitEditing={submit} />
        <View style={{ flexDirection: 'row', gap: 5, marginHorizontal: 4 }}>
          {[1, 2, 3, 4].map((i) => (
            <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= score ? bar : t.border }} />
          ))}
        </View>
      </View>
      {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
      <Button title="Create account" variant="accent" onPress={submit} loading={busy === 'email'} disabled={!valid} />
      {google_ready ? <GoogleButton label="Sign up with Google" onPress={google} loading={busy === 'google'} /> : null}
      <Text style={[type.tiny, { color: t.textDim, textAlign: 'center' }]}>
        By continuing you agree to keep other people's locations private.{' '}
        <Text style={{ color: t.accent }} onPress={() => Linking.openURL(`${API_URL}/privacy`).catch(() => {})}>
          How we protect your data
        </Text>
      </Text>
      <Pressable onPress={() => router.replace('/sign-in')} style={{ alignItems: 'center', padding: 8 }}>
        <Text style={{ color: t.textDim }}>
          Already have an account? <Text style={{ color: t.accent, fontWeight: '800' }}>Sign in</Text>
        </Text>
      </Pressable>
    </AuthShell>
  );
}
