import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { Button, TextField } from '@/components/ui';
import { api, friendly } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { type, useTheme } from '@/theme';

/** Right after signing up with Google: the name their people will see, prefilled from Google and theirs to change. */
export default function YourName() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.me);
  const refreshMe = useAuth((s) => s.refreshMe);
  const [name, setName] = useState(me?.display_name ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.patch('/v1/me', { display_name: name.trim() });
      await refreshMe();
      useAuth.setState({ needsName: false });
      router.replace('/onboarding' as never);
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Could not save your name');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ flex: 1, paddingHorizontal: 24, paddingTop: insets.top + 36, gap: 18 }}>
        <View style={{ alignItems: 'center' }}>
          <Avatar name={name || '?'} avatarKey={me?.avatar_key} size={92} />
        </View>
        <Text style={[type.title, { color: t.text, textAlign: 'center' }]}>What should we call you?</Text>
        <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>This is the name your people see on the map and in chats.</Text>
        <TextField label="Your name" icon="person-outline" value={name} onChangeText={setName} autoFocus autoCapitalize="words" textContentType="name" maxLength={60} onSubmitEditing={save} returnKeyType="done" />
        {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
      </View>
      <View style={{ paddingHorizontal: 24, paddingBottom: insets.bottom + 18 }}>
        <Button title="Continue" variant="accent" onPress={save} loading={busy} disabled={!name.trim()} />
      </View>
    </KeyboardAvoidingView>
  );
}
