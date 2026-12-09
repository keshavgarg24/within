import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { Screen } from '@/components/Screen';
import { Button, Card, Row, TextField } from '@/components/ui';
import { useCircle } from '@/hooks/useCircle';
import { api } from '@/lib/api';
import { placeIcon } from '@/lib/format';
import { distance, roughEta } from '@/lib/geo';
import { showActivity } from '@/lib/system';
import { currentPoint, watchFor } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useToasts } from '@/store/toasts';
import { type, useTheme } from '@/theme';

export default function ShareJourney() {
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const { circle, places } = useCircle();
  const [search, setSearch] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = async (name: string, lat: number, lng: number) => {
    if (!circle || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const here = await currentPoint();
      const total = here ? distance(here, { lat, lng }) : 0;
      const eta = total ? roughEta(total) : 0;
      await api.post(`/v1/circles/${circle.id}/journeys`, { name, lat, lng, eta_seconds: eta });
      showActivity({ kind: 'journey', userId: me.id, name: 'You', destination: name, totalM: total, remainingM: total, etaAt: eta ? Date.now() + eta * 1000 : undefined });
      watchFor(30 * 60);
      useToasts.getState().push({ title: 'Journey shared', body: `${circle.name} can follow you to ${name}.`, icon: 'navigate' });
      router.back();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not start');
      setBusy(false);
    }
  };

  const find = async () => {
    const [hit] = await Location.geocodeAsync(search).catch(() => []);
    if (hit) start(search.trim(), hit.latitude, hit.longitude);
    else setErr('No such address');
  };

  return (
    <Screen title="Where to?">
      <TextField label="Search a destination" value={search} onChangeText={setSearch} onSubmitEditing={find} returnKeyType="go" />
      <Button title="Share journey" icon="navigate" onPress={find} loading={busy} disabled={!search.trim() || !circle} />
      {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
      {places.length ? (
        <Card style={{ padding: 4 }}>
          {places.map((p) => <Row key={p.id} icon={placeIcon(p.icon)} title={p.name} onPress={() => start(p.name, p.lat, p.lng)} />)}
        </Card>
      ) : null}
      <Button title="Cancel" variant="ghost" onPress={() => router.back()} />
    </Screen>
  );
}
