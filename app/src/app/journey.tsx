import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { PlaceSearch, type Picked } from '@/components/PlaceSearch';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Banner, Button, Card, Chip, Segmented } from '@/components/ui';
import { useCircle } from '@/hooks/useCircle';
import { api } from '@/lib/api';
import { etaBetween, type Eta } from '@/lib/places';
import { formatDistance, formatEta } from '@/lib/units';
import { showActivity } from '@/lib/system';
import { currentPoint, watchFor } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useToasts } from '@/store/toasts';
import { type, useTheme } from '@/theme';

/** Share a journey: your circle follows you to a destination. A safe walk adds a deadline that alerts them if you are late. */
export default function ShareJourney() {
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const { circle, places } = useCircle();
  const [mode, setMode] = useState<'journey' | 'safe_walk'>('journey');
  const [dest, setDest] = useState<Picked | null>(null);
  const [eta, setEta] = useState<Eta | null>(null);
  const [deadline, setDeadline] = useState(30);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setEta(null);
    if (!dest) return;
    currentPoint().then((p) => p && etaBetween(p, dest).then(setEta));
  }, [dest?.lat, dest?.lng]);

  const start = async () => {
    if (!circle || !dest || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const here = await currentPoint();
      const total = eta?.meters ?? 0;
      await api.post(`/v1/circles/${circle.id}/journeys`, {
        name: dest.name,
        lat: dest.lat,
        lng: dest.lng,
        eta_seconds: eta ? Math.round(eta.seconds) : 0,
        kind: mode,
        deadline_minutes: mode === 'safe_walk' ? deadline : 0,
      });
      showActivity({ kind: 'journey', userId: me.id, name: 'You', destination: dest.name, totalM: total, remainingM: total, etaAt: eta ? Date.now() + eta.seconds * 1000 : undefined });
      watchFor(30 * 60);
      useToasts.getState().push({ title: mode === 'safe_walk' ? 'Safe walk started' : 'Journey shared', body: `${circle.name} can follow you to ${dest.name}.`, icon: 'navigate' });
      void here;
      router.back();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not start');
      setBusy(false);
    }
  };

  return (
    <ScreenFrame title="Where to?" modal keyboard>
      <Segmented<'journey' | 'safe_walk'> options={[{ id: 'journey', label: 'Share journey' }, { id: 'safe_walk', label: 'Safe walk' }]} value={mode} onChange={setMode} />
      <Text style={[type.small, { color: t.textDim, marginHorizontal: 4 }]}>
        {mode === 'journey' ? 'Your circle sees your progress and when you arrive.' : 'Pick how long you need. If you have not arrived by then, your circle is alerted straight away.'}
      </Text>
      {dest ? (
        <Card style={{ gap: 6 }}>
          <Text style={[type.h2, { color: t.text }]}>{dest.name}</Text>
          {dest.address ? <Text style={[type.small, { color: t.textDim }]}>{dest.address}</Text> : null}
          <Text style={[type.small, { color: t.accent, fontWeight: '700' }]}>{eta ? `About ${formatEta(eta.seconds)} · ${formatDistance(eta.meters)}${eta.source === 'estimate' ? ' (estimate)' : ''}` : 'Working out the time…'}</Text>
          <Button title="Choose another place" variant="ghost" size="sm" onPress={() => setDest(null)} style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }} />
        </Card>
      ) : (
        <PlaceSearch saved={places} onPick={setDest} autoFocus />
      )}
      {mode === 'safe_walk' && dest ? (
        <>
          <Text style={[type.small, { color: t.textDim, marginLeft: 4 }]}>Alert my circle if I am not there within</Text>
          <Card style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {[15, 30, 45, 60, 90].map((m) => (
              <Chip key={m} label={`${m} min`} selected={deadline === m} onPress={() => setDeadline(m)} />
            ))}
          </Card>
        </>
      ) : null}
      {err ? <Banner tone="danger" title={err} /> : null}
      {dest ? <Button title={mode === 'safe_walk' ? 'Start safe walk' : 'Share my journey'} variant="accent" icon="navigate" onPress={start} loading={busy} disabled={!circle} /> : null}
    </ScreenFrame>
  );
}
