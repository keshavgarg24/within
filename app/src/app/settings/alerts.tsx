import { useEffect } from 'react';
import { Text } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Card, Chip, Group, Row, SectionTitle, Toggle } from '@/components/ui';
import { useSettings } from '@/store/settings';
import { type, useTheme } from '@/theme';
import { View } from 'react-native';

const hour = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'am' : 'pm'}`;

export default function Alerts() {
  const t = useTheme();
  const s = useSettings();
  useEffect(() => void s.load(), []);
  const quiet = s.quiet_start !== null && s.quiet_end !== null;
  const swallow = (p: Promise<unknown>) => p.catch(() => {});

  return (
    <ScreenFrame title="Notifications" onRefresh={() => void s.load()}>
      <Card style={{ gap: 12 }}>
        <Row title="Quiet hours" subtitle={quiet ? `Silent from ${hour(s.quiet_start!)} to ${hour(s.quiet_end!)}. SOS and crash alerts still ring.` : 'Pause everything except emergencies at night'} right={<Toggle value={quiet} onChange={(v) => swallow(v ? s.patch({ quiet_start: 22, quiet_end: 7 }) : s.patch({ clear_quiet: true }))} />} />
        {quiet ? (
          <View style={{ gap: 10 }}>
            <Text style={[type.small, { color: t.textDim, paddingHorizontal: 16 }]}>Starts</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16 }}>
              {[20, 21, 22, 23, 0].map((h) => <Chip key={h} label={hour(h)} selected={s.quiet_start === h} onPress={() => swallow(s.patch({ quiet_start: h }))} />)}
            </View>
            <Text style={[type.small, { color: t.textDim, paddingHorizontal: 16 }]}>Ends</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingBottom: 8 }}>
              {[5, 6, 7, 8, 9].map((h) => <Chip key={h} label={hour(h)} selected={s.quiet_end === h} onPress={() => swallow(s.patch({ quiet_end: h }))} />)}
            </View>
          </View>
        ) : null}
      </Card>
      <Card><Text style={[type.small, { color: t.textDim }]}>Sign-in codes, password and security emails always arrive: they protect your account. Everything else is yours to switch off, here for each kind, and for one person at a time from their profile (Alerts).</Text></Card>
      <SectionTitle>What to tell me about</SectionTitle>
      {s.prefs.map((p) => (
        <Group key={p.category}>
          <Row title={p.title} subtitle={p.description} />
          <Row title="Push" right={<Toggle value={p.push} disabled={!p.can_push} onChange={(v) => swallow(s.setPref(p.category, { push: v }))} />} />
          {p.can_email ? <Row title="Email" right={<Toggle value={p.email} onChange={(v) => swallow(s.setPref(p.category, { email: v }))} />} /> : null}
        </Group>
      ))}
    </ScreenFrame>
  );
}
