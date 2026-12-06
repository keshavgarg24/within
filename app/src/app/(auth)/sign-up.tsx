import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Logo } from '@/components/Logo';
import { Button, TextField } from '@/components/ui';
import { useAuth } from '@/store/auth';
import { space, type, useTheme } from '@/theme';

export default function SignUp() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const signUp = useAuth((s) => s.signUp);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const uname = username.trim().toLowerCase();
  const unameOk = /^[a-z0-9_.]{3,24}$/.test(uname);
  const valid = name.trim() && unameOk && /\S+@\S+\.\S+/.test(email) && password.length >= 8;

  const submit = async () => {
    setErr(null);
    setBusy(true);
    try {
      await signUp({ email: email.trim(), password, username: uname, display_name: name.trim() });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create the account');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: space.xl, paddingTop: insets.top + space.md, paddingBottom: space.xxl, gap: space.lg }} keyboardShouldPersistTaps="handled">
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={28} color={t.text} />
        </Pressable>
        <View style={{ alignItems: 'flex-start', gap: space.md }}>
          <Logo size={64} />
          <Text style={[type.title, { color: t.text }]}>Create your account</Text>
          <Text style={[type.body, { color: t.textDim }]}>It takes a minute. Then invite your people.</Text>
        </View>
        <TextField label="Your name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
        <TextField
          label="Username"
          value={username}
          onChangeText={setUsername}
          autoCapitalize="none"
          autoCorrect={false}
          error={username && !unameOk ? '3-24 characters: a-z, 0-9, _ or .' : null}
        />
        <TextField label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
        <TextField
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="new-password"
          textContentType="newPassword"
          error={password && password.length < 8 ? 'At least 8 characters' : null}
          onSubmitEditing={submit}
        />
        {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
        <Button title="Create account" onPress={submit} loading={busy} disabled={!valid} />
        <Pressable onPress={() => router.replace('/sign-in')} style={{ alignItems: 'center', padding: space.md }}>
          <Text style={{ color: t.textDim }}>
            Already have one? <Text style={{ color: t.accent, fontWeight: '700' }}>Sign in</Text>
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
