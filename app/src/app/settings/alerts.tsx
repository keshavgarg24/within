import * as Notifications from 'expo-notifications';
import { useEffect, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { Text } from 'react-native';
import { Sheet } from '@/components/chat/Sheet';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Banner, Card, Chip, Group, Row, SectionTitle, Toggle } from '@/components/ui';
import { useSettings } from '@/store/settings';
import { type, useTheme } from '@/theme';
import { View } from 'react-native';

const hour = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'am' : 'pm'}`;

export default function Alerts() {
  const t = useTheme();
  const s = useSettings();
  useEffect(() => void s.load(), []);
  // the phone's own switch decides whether anything can arrive at all
  const [allowed, setAllowed] = useState(true);
  const [pick, setPick] = useState<null | 'start' | 'end'>(null);
  useEffect(() => {
    const check = () => Notifications.getPermissionsAsync().then((p) => setAllowed(p.granted)).catch(() => {});
    check();
    const sub = AppState.addEventListener('change', (st) => st === 'active' && check());
    return () => sub.remove();
  }, []);
  const quiet = s.quiet_start !== null && s.quiet_end !== null;
  const swallow = (p: Promise<unknown>) => p.catch(() => {});

  return (
    <ScreenFrame title="Notifications" onRefresh={() => void s.load()}>
      {!allowed ? <Banner tone="warning" icon="notifications-off" title="Notifications are off on this phone" body="Turn them on in Settings, or you will miss messages and arrivals." action="Open Settings" onAction={() => Linking.openSettings()} /> : null}
      <Card style={{ gap: 12 }}>
        <Row title="Quiet hours" subtitle={quiet ? `Silent from ${hour(s.quiet_start!)} to ${hour(s.quiet_end!)}. SOS and crash alerts still ring.` : 'Pause everything except emergencies at night'} right={<Toggle value={quiet} onChange={(v) => swallow(v ? s.patch({ quiet_start: 22, quiet_end: 7 }) : s.patch({ clear_quiet: true }))} />} />
        {quiet ? (
          <>
            <Row title="Starts" subtitle={hour(s.quiet_start!)} onPress={() => setPick('start')} />
            <Row title="Ends" subtitle={hour(s.quiet_end!)} onPress={() => setPick('end')} />
          </>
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
      <Sheet
        visible={pick !== null}
        onClose={() => setPick(null)}
        title={pick === 'start' ? 'Quiet hours start' : 'Quiet hours end'}
        items={(pick === 'start' ? [19, 20, 21, 22, 23, 0, 1] : [4, 5, 6, 7, 8, 9, 10]).map((h) => ({ label: hour(h), icon: 'moon-outline' as const, selected: (pick === 'start' ? s.quiet_start : s.quiet_end) === h, onPress: () => swallow(s.patch(pick === 'start' ? { quiet_start: h } : { quiet_end: h })) }))}
      />
    </ScreenFrame>
  );
}
