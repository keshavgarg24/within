import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Card, Chip, ListSkeleton, Pill, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { type, useTheme } from '@/theme';
import type { LimitItem } from '@/types';

export default function Limits() {
  const t = useTheme();
  const q = useQuery(() => api.get<LimitItem[]>('/v1/me/limits'), []);
  const [asking, setAsking] = useState<LimitItem['kind'] | null>(null);
  const [want, setWant] = useState('');
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (it: LimitItem) => {
    setBusy(true);
    try {
      await api.post('/v1/me/limit-requests', { kind: it.kind, requested: Number(want), reason: why.trim() });
      setAsking(null);
      setWant('');
      setWhy('');
      q.refetch();
      Alert.alert('Request sent', 'You will get a notification when it is decided.');
    } catch (e) {
      Alert.alert('Could not send', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame title="Plan and limits" subtitle="Everything is free. Need more room? Ask and we will review it." refreshing={q.loading} onRefresh={q.refetch}>
      {q.loading && !q.data ? <ListSkeleton rows={4} /> : null}
      {q.data?.map((it) => (
        <Card key={it.kind} style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={[type.h2, { color: t.text, flex: 1 }]}>{it.label}</Text>
            <Text style={[type.h2, { color: t.text }]}>{it.used} / {it.limit}</Text>
          </View>
          <View style={{ height: 8, borderRadius: 4, backgroundColor: t.surfaceAlt, overflow: 'hidden' }}>
            <View style={{ width: `${Math.min(100, (it.used / Math.max(1, it.limit)) * 100)}%`, height: 8, backgroundColor: it.used >= it.limit ? t.warning : t.accent }} />
          </View>
          {it.pending ? (
            <Pill tone="warning" text={`Requested ${it.pending.requested}. Waiting for review`} />
          ) : it.limit >= it.cap ? (
            <Text style={[type.small, { color: t.textDim }]}>This is the highest it can go.</Text>
          ) : asking === it.kind ? (
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {[it.limit + 5, it.limit + 10, it.limit * 2].filter((n, i, a) => n <= it.cap && a.indexOf(n) === i).map((n) => <Chip key={n} label={String(n)} selected={want === String(n)} onPress={() => setWant(String(n))} />)}
              </View>
              <TextField label="How many?" value={want} onChangeText={setWant} keyboardType="number-pad" />
              <TextField label="Why do you need more? (optional)" value={why} onChangeText={setWhy} />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Button title="Cancel" variant="soft" size="md" onPress={() => setAsking(null)} style={{ flex: 1 }} />
                <Button title="Send request" variant="accent" size="md" loading={busy} disabled={!Number(want) || Number(want) <= it.limit} onPress={() => submit(it)} style={{ flex: 1 }} />
              </View>
            </View>
          ) : (
            <Button title="Ask for more" variant="soft" size="md" onPress={() => { setAsking(it.kind); setWant(String(it.limit + 5)); }} />
          )}
        </Card>
      ))}
    </ScreenFrame>
  );
}
