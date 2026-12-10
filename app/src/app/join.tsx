import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Banner, Button, Card, Chip, Segmented, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { nameIdeas } from '@/lib/circleNames';
import { useAuth } from '@/store/auth';
import { useUi } from '@/store/ui';
import { type, useTheme } from '@/theme';
import type { Circle } from '@/types';

export default function CreateOrJoin() {
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const [mode, setMode] = useState<'join' | 'create'>('join');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Circle['kind']>('family');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const ideas = useMemo(() => nameIdeas(kind, me.display_name.split(' ').slice(-1)[0]), [kind, me.display_name]);

  const run = async (path: string, body: unknown) => {
    setBusy(true);
    setErr(null);
    try {
      const c = await api.post<Circle & { status?: string; circle_name?: string }>(path, body);
      if (c.status === 'pending') return setPending(c.circle_name ?? 'the circle');
      useUi.getState().setCircle(c.id);
      router.back();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  if (pending)
    return (
      <ScreenFrame title="Request sent" modal>
        <Banner tone="success" title={`Waiting for ${pending}`} body="An admin has to approve you. You will get a notification as soon as they do." />
        <Button title="Done" onPress={() => router.back()} />
      </ScreenFrame>
    );

  return (
    <ScreenFrame title="Circles" modal keyboard>
      <Segmented<'join' | 'create'> options={[{ id: 'join', label: 'Join' }, { id: 'create', label: 'Create' }]} value={mode} onChange={setMode} />
      {mode === 'join' ? (
        <Card style={{ gap: 14 }}>
          <Text style={[type.h2, { color: t.text }]}>Enter an invite code</Text>
          <TextField label="Invite code" value={code} onChangeText={(v) => setCode(v.toUpperCase())} autoCapitalize="characters" autoCorrect={false} placeholder="8 characters" />
          <Button title="Join circle" variant="accent" onPress={() => run('/v1/circles/join', { code: code.trim() })} loading={busy} disabled={code.trim().length < 6} />
        </Card>
      ) : (
        <Card style={{ gap: 14 }}>
          <Text style={[type.h2, { color: t.text }]}>Who is this circle for?</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['family', 'friends', 'other'] as const).map((k) => <Chip key={k} label={k[0]!.toUpperCase() + k.slice(1)} selected={kind === k} onPress={() => setKind(k)} />)}
          </View>
          <TextField label="Circle name" value={name} onChangeText={setName} placeholder="Pick a name or write your own" maxLength={40} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {ideas.map((n) => <Chip key={n} label={n} selected={name === n} onPress={() => setName(n)} />)}
          </View>
          <Button title="Create circle" variant="accent" onPress={() => run('/v1/circles', { name: name.trim(), kind })} loading={busy} disabled={!name.trim()} />
        </Card>
      )}
      {err ? <Banner tone="danger" title={err} /> : null}
    </ScreenFrame>
  );
}
