import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Row, Toggle } from '@/components/ui';
import { Sheet } from '@/components/chat/Sheet';
import { api } from '@/lib/api';
import { type, useTheme } from '@/theme';

const KINDS: [string, string, string][] = [
  ['places', 'Arrivals and departures', 'When they get to or leave a saved place'],
  ['driving', 'Trips and driving', 'Trips starting and ending, fast travel'],
  ['battery', 'Low battery', 'When their phone is running out'],
  ['social', 'Posts and stories', 'New posts, stories and reactions'],
  ['circle', 'Space activity', 'Journeys, events and lists they add'],
];

/** Which kinds of alert about one person to receive. SOS and crash alerts from anyone always come through. */
export function PersonAlerts({ id, name, visible, onClose }: { id: string; name: string; visible: boolean; onClose(): void }) {
  const t = useTheme();
  const [muted, setMuted] = useState<string[]>([]);
  useEffect(() => {
    if (visible) api.get<{ muted: string[] }>(`/v1/people/${id}/alerts`).then((r) => setMuted(r.muted)).catch(() => {});
  }, [visible, id]);
  const flip = (kind: string, on: boolean) => {
    const next = on ? muted.filter((k) => k !== kind) : [...muted, kind];
    setMuted(next);
    api.put(`/v1/people/${id}/alerts`, { muted: next }).catch(() => setMuted(muted));
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={`Alerts about ${name}`}>
      <View style={{ paddingHorizontal: 6, paddingBottom: 8 }}>
        {KINDS.map(([kind, title, sub]) => (
          <Row key={kind} title={title} subtitle={sub} right={<Toggle value={!muted.includes(kind)} onChange={(on) => flip(kind, on)} />} />
        ))}
        <Text style={[type.tiny, { color: t.textDim, paddingHorizontal: 14, paddingTop: 8, fontWeight: '400' }]}>SOS, crash and check-in alerts from {name} always reach you.</Text>
      </View>
    </Sheet>
  );
}
