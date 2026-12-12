import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { AuthShell } from '@/components/auth/AuthShell';
import { CodeInput } from '@/components/auth/CodeInput';
import { Banner, Button, TextField } from '@/components/ui';
import { api, friendly } from '@/lib/api';
import { type, useTheme } from '@/theme';

/** Two steps on one screen: ask for a code by email, then choose a new password with it. */
export default function Forgot() {
  const t = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const run = async (f: () => Promise<void>) => {
    setErr(null);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };
  const send = () => run(async () => {
    await api.public.post('/v1/auth/forgot', { email: email.trim() });
    setStep('code');
  });
  const reset = () => run(async () => {
    await api.public.post('/v1/auth/reset', { email: email.trim(), code: code.trim(), new_password: pw });
    setDone(true);
  });

  if (done) {
    return (
      <AuthShell scene={{ prop: 'shield', mood: 'love' }} title="Password changed" subtitle="You can sign in with your new password now." back>
        <Banner tone="success" title="All done" body="For your safety you were signed out of other devices." />
        <Button title="Go to sign in" variant="accent" onPress={() => router.replace('/sign-in')} />
      </AuthShell>
    );
  }
  return (
    <AuthShell scene={{ prop: 'lock', mood: 'wow', wave: false }} title="Reset your password" subtitle={step === 'email' ? 'We will email you a 6-digit code.' : `Enter the code we sent to ${email.trim()}.`} back>
      {step === 'email' ? (
        <>
          <TextField label="Email" icon="mail-outline" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
          {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
          <Button title="Send code" variant="accent" onPress={send} loading={busy} disabled={!email.includes('@')} />
        </>
      ) : (
        <>
          <CodeInput value={code} onChange={setCode} onDone={() => {}} error={!!err} />
          <TextField label="New password" icon="lock-closed-outline" value={pw} onChangeText={setPw} secureTextEntry textContentType="newPassword" hint="At least 8 characters" />
          {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
          <Button title="Change password" variant="accent" onPress={reset} loading={busy} disabled={code.length !== 6 || pw.length < 8} />
          <Button title="Send a new code" variant="ghost" size="md" onPress={send} />
        </>
      )}
    </AuthShell>
  );
}
