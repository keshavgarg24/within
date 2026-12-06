import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Empty, Pill, TextField } from '@/components/ui';
import { Screen, SectionTitle } from '@/components/Screen';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { useUi } from '@/store/ui';
import { space, type, useTheme } from '@/theme';
import type { Circle } from '@/types';
import { Pressable } from 'react-native';

const KINDS: { id: Circle['kind']; label: string }[] = [
  { id: 'family', label: 'Family' },
  { id: 'friends', label: 'Friends' },
  { id: 'other', label: 'Other' },
];

export default function Family() {
  const t = useTheme();
  const router = useRouter();
  const circles = useQuery(() => api.get<Circle[]>('/v1/circles'), []);
  const [mode, setMode] = useState<'none' | 'create' | 'join'>('none');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Circle['kind']>('family');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setErr(null);
    try {
      const c = await api.post<Circle>('/v1/circles', { name, kind });
      useUi.getState().setCircle(c.id);
      setName('');
      setMode('none');
      await circles.refetch();
      router.push(`/circle/${c.id}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create the circle');
    } finally {
      setBusy(false);
    }
  };

  const join = async () => {
    setBusy(true);
    setErr(null);
    try {
      const c = await api.post<Circle>('/v1/circles/join', { code: code.trim() });
      useUi.getState().setCircle(c.id);
      setCode('');
      setMode('none');
      await circles.refetch();
      router.push(`/circle/${c.id}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not join');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Family" tabs refreshing={circles.loading} onRefresh={circles.refetch}>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button title="New circle" icon="add" onPress={() => setMode(mode === 'create' ? 'none' : 'create')} style={{ flex: 1, height: 46 }} variant={mode === 'create' ? 'soft' : 'primary'} />
        <Button title="Join with code" icon="key" onPress={() => setMode(mode === 'join' ? 'none' : 'join')} style={{ flex: 1, height: 46 }} variant="soft" />
      </View>

      {mode === 'create' ? (
        <Card style={{ gap: space.md }}>
          <TextField label="Circle name" value={name} onChangeText={setName} placeholder="e.g. The Gargs" />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {KINDS.map((k) => (
              <Pressable key={k.id} onPress={() => setKind(k.id)} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: kind === k.id ? t.primary : t.primarySoft }}>
                <Text style={{ color: kind === k.id ? t.onPrimary : t.accent, fontWeight: '700' }}>{k.label}</Text>
              </Pressable>
            ))}
          </View>
          {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
          <Button title="Create circle" onPress={create} loading={busy} disabled={!name.trim()} />
        </Card>
      ) : null}

      {mode === 'join' ? (
        <Card style={{ gap: space.md }}>
          <TextField label="Invite code" value={code} onChangeText={(v) => setCode(v.toUpperCase())} autoCapitalize="characters" autoCorrect={false} placeholder="8 letters" />
          {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
          <Button title="Join circle" onPress={join} loading={busy} disabled={code.trim().length < 6} />
        </Card>
      ) : null}

      <SectionTitle>Your circles</SectionTitle>
      {circles.data?.length === 0 ? (
        <Empty icon="people" title="No circles yet" body="Create a circle for your family, then share its invite code." />
      ) : null}
      {circles.data?.map((c) => (
        <Card key={c.id} onPress={() => router.push(`/circle/${c.id}`)} style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[type.h1, { color: t.text }]}>{c.name}</Text>
            <Pill text={c.kind} />
          </View>
          <Text style={[type.small, { color: t.textDim }]}>
            {c.members} {c.members === 1 ? 'person' : 'people'} · {c.role === 'admin' ? 'You are an admin' : 'Member'}
            {!c.sharing ? ' · sharing paused' : ''}
          </Text>
        </Card>
      ))}
    </Screen>
  );
}
