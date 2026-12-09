import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { Button, Card, Chip, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { useUi } from '@/store/ui';
import { space, type, useTheme } from '@/theme';
import type { Circle } from '@/types';

export default function CreateOrJoin() {
  const t = useTheme();
  const router = useRouter();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Circle['kind']>('family');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const run = async (path: string, body: unknown) => {
    setBusy(true);
    setErr(null);
    try {
      const c = await api.post<Circle>(path, body);
      useUi.getState().setCircle(c.id);
      router.back();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Something went wrong');
      setBusy(false);
    }
  };

  return (
    <Screen title="Circles">
      <Card style={{ gap: space.md }}>
        <Text style={[type.h2, { color: t.text }]}>Join with an invite code</Text>
        <TextField label="Invite code" value={code} onChangeText={(v) => setCode(v.toUpperCase())} autoCapitalize="characters" autoCorrect={false} placeholder="8 characters" />
        <Button title="Join circle" onPress={() => run('/v1/circles/join', { code: code.trim() })} loading={busy} disabled={code.trim().length < 6} />
      </Card>
      <Card style={{ gap: space.md }}>
        <Text style={[type.h2, { color: t.text }]}>Create a circle</Text>
        <TextField label="Circle name" value={name} onChangeText={setName} placeholder="e.g. The Gargs" />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['family', 'friends', 'other'] as const).map((k) => (
            <Chip key={k} label={k[0]!.toUpperCase() + k.slice(1)} selected={kind === k} onPress={() => setKind(k)} />
          ))}
        </View>
        <Button title="Create circle" onPress={() => run('/v1/circles', { name, kind })} loading={busy} disabled={!name.trim()} />
      </Card>
      {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
      <Button title="Cancel" variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
