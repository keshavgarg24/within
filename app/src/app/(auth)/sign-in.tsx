import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Logo } from '@/components/Logo';
import { Button, TextField } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { space, type, useTheme } from '@/theme';

export default function SignIn() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const signIn = useAuth((s) => s.signIn);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setErr(null);
    setBusy(true);
    try {
      await signIn(email.trim(), password);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not sign in');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: space.xl, paddingTop: insets.top + space.md, gap: space.lg }} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={28} color={t.text} />
        </Pressable>
        <View style={{ alignItems: 'flex-start', gap: space.md }}>
          <Logo size={64} />
          <Text style={[type.title, { color: t.text }]}>Welcome back</Text>
          <Text style={[type.body, { color: t.textDim }]}>Sign in to see your people.</Text>
        </View>
        <TextField label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
        <TextField label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={submit} />
        {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
        <Button title="Sign in" onPress={submit} loading={busy} disabled={!email || !password} />
        <Pressable onPress={() => router.replace('/sign-up')} style={{ alignItems: 'center', padding: space.md }}>
          <Text style={{ color: t.textDim }}>
            New here? <Text style={{ color: t.accent, fontWeight: '700' }}>Create an account</Text>
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
