import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Illustration, type ArtKind } from '@/components/brand/Illustration';
import { Button } from '@/components/ui';
import { markOnboarded } from '@/lib/onboarding';
import { registerForPush } from '@/lib/push';
import { reportDeviceState, requestTracking, startTracking } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { type, useTheme } from '@/theme';

const STEPS: { art: ArtKind; title: string; body: string; action: string; skip?: string }[] = [
  { art: 'circle', title: 'Your people, in one place', body: 'Create a circle for family or friends. Everyone sees where the others are, only with their say-so.', action: 'Continue' },
  { art: 'place', title: 'Share your location', body: 'Choose "Always" and "Precise" so arrivals, trips and SOS work even when the app is closed. You can pause any time.', action: 'Allow location', skip: 'Not now' },
  { art: 'inbox', title: 'Stay in the loop', body: 'Get told when someone arrives, checks in or needs help. Emergency alerts always come through.', action: 'Allow notifications', skip: 'Not now' },
  { art: 'success', title: "You're all set", body: 'Create your first circle or join one with a code.', action: 'Create or join a circle', skip: 'Maybe later' },
];

export default function Onboarding() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.me)!;
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const s = STEPS[i]!;

  const finish = async (toCircle: boolean) => {
    await markOnboarded(me.id);
    router.dismissAll();
    if (toCircle) router.push('/join');
  };
  const next = async () => {
    setBusy(true);
    try {
      if (i === 1) {
        await requestTracking();
        await startTracking().catch(() => {});
      }
      if (i === 2) {
        await registerForPush();
        await reportDeviceState();
      }
    } finally {
      setBusy(false);
    }
    if (i === STEPS.length - 1) return finish(true);
    setI(i + 1);
  };
  const skip = () => (i === STEPS.length - 1 ? finish(false) : setI(i + 1));

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20, paddingHorizontal: 24 }}>
      <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center' }}>
        {STEPS.map((_, k) => <View key={k} style={{ width: k === i ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: k === i ? t.accent : t.border }} />)}
      </View>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18 }}>
        <Illustration kind={s.art} size={190} />
        <Text style={[type.title, { color: t.text, textAlign: 'center' }]}>{s.title}</Text>
        <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>{s.body}</Text>
      </View>
      <View style={{ gap: 10 }}>
        <Button title={s.action} variant="accent" loading={busy} onPress={next} />
        {s.skip ? <Button title={s.skip} variant="ghost" onPress={skip} /> : null}
      </View>
    </View>
  );
}
