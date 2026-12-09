import { useState } from 'react';
import { Alert, Share, Text, View } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Banner, Button, Card, Chip, Empty, Row, TextField, Toggle } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { clock } from '@/lib/format';
import { useToasts } from '@/store/toasts';
import { type, useTheme } from '@/theme';
import type { ShareLink } from '@/types';

const DURATIONS: [number, string][] = [[30, '30 min'], [60, '1 hour'], [240, '4 hours'], [720, '12 hours']];

/** A web link anyone can open to follow you live for a while. No account, no app, ends by itself. */
export default function ShareLinks() {
  const t = useTheme();
  const links = useQuery(() => api.get<ShareLink[]>('/v1/me/share-links'), []);
  const [minutes, setMinutes] = useState(60);
  const [label, setLabel] = useState('');
  const [battery, setBattery] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setErr(null);
    try {
      const l = await api.post<ShareLink>('/v1/me/share-links', { minutes, label: label.trim(), show_battery: battery });
      setLabel('');
      links.refetch();
      if (l.url) await Share.share({ message: `Follow my location live until ${clock(l.expires_at)}: ${l.url}` });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create the link');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame title="Live link" subtitle="Share where you are with anyone" refreshing={links.loading} onRefresh={links.refetch} keyboard>
      <Banner tone="info" icon="link" title="Anyone with the link sees your position" body="They see your first name, a moving dot and a short trail, and nothing else. Turn it off any time." />
      <Card style={{ gap: 14 }}>
        <TextField label="Who is it for? (optional)" icon="person-outline" value={label} onChangeText={setLabel} placeholder="Dad, Taxi driver, Friends" />
        <Text style={[type.small, { color: t.textDim, marginLeft: 4 }]}>Lasts for</Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {DURATIONS.map(([m, l]) => (
            <Chip key={m} label={l} selected={minutes === m} onPress={() => setMinutes(m)} />
          ))}
        </View>
        <Row icon="battery-half" title="Show my battery" right={<Toggle value={battery} onChange={setBattery} />} />
        {err ? <Banner tone="danger" title={err} /> : null}
        <Button title="Create and share link" variant="accent" icon="share-outline" onPress={create} loading={busy} />
      </Card>
      <Text style={[type.small, { color: t.textDim, marginLeft: 6, marginTop: 6 }]}>ACTIVE LINKS</Text>
      {links.data?.length === 0 ? <Empty art="search" title="No live links" body="Create one when someone needs to find you, like a driver or a friend on the way." /> : null}
      {links.data?.map((l) => (
        <Card key={l.id} style={{ gap: 10 }}>
          <Text style={[type.h2, { color: t.text }]}>{l.label || 'Live link'}</Text>
          <Text style={[type.small, { color: t.textDim }]}>Ends {clock(l.expires_at)} · opened {l.views} time{l.views === 1 ? '' : 's'}</Text>
          <Button
            title="Turn off"
            variant="soft"
            size="sm"
            onPress={() => Alert.alert('Turn off this link?', 'Anyone using it stops seeing your location.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Turn off', style: 'destructive', onPress: () => api.del(`/v1/me/share-links/${l.id}`).then(links.refetch) },
            ])}
          />
        </Card>
      ))}
    </ScreenFrame>
  );
}
