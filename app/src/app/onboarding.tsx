import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Illustration, type ArtKind } from '@/components/brand/Illustration';
import { Button } from '@/components/ui';
import { registerForPush } from '@/lib/push';
import { reportDeviceState, requestTracking, startTracking } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useOnboarding } from '@/store/onboarding';
import { type, useTheme } from '@/theme';

type Step = {
  art: ArtKind;
  eyebrow: string;
  title: string;
  body: string;
  points: { icon: keyof typeof Ionicons.glyphMap; text: string }[];
  /** shown on the steps that ask for a permission: why, and what stays private */
  why?: string;
  action: string;
  skip?: string;
};

const STEPS: Step[] = [
  {
    art: 'circle', eyebrow: 'Welcome to Within', title: 'Your people, close and private',
    body: 'Within is a private home for your family and closest friends: see where everyone is, talk, and know each other is safe.',
    points: [
      { icon: 'map', text: 'A live map of your people, with places like Home and School' },
      { icon: 'chatbubbles', text: 'Chats, voice and video calls, stickers and photos' },
      { icon: 'shield-checkmark', text: 'SOS, check-ins and crash alerts when it matters' },
    ],
    action: 'Show me how it works',
  },
  {
    art: 'shield', eyebrow: 'You decide who sees you', title: 'Spaces keep it small',
    body: 'A space is a small group, like your family. People join only with your invite, and you can pause sharing whenever you want.',
    points: [
      { icon: 'people', text: 'Create a space, then invite by code, link, QR or email' },
      { icon: 'pause-circle', text: 'Pause or hide your location in one tap' },
      { icon: 'lock-closed', text: 'No ads, no selling data, nobody outside your space sees you' },
    ],
    action: 'Continue',
  },
  {
    art: 'place', eyebrow: 'Location', title: 'Share where you are',
    body: 'Within uses your location to show you on the map, tell your space when you arrive or leave a place, and find you fast in an emergency.',
    points: [
      { icon: 'home', text: 'Arrivals and departures, like "Mum reached home"' },
      { icon: 'car', text: 'Trips and driving, so people know you are on the way' },
      { icon: 'alert-circle', text: 'Your last position in an SOS, even if the app is closed' },
    ],
    why: 'On the next screen choose "Always" and "Precise" so this works with the app closed. Only your space can see it, and you can pause it any time.',
    action: 'Allow location', skip: 'Not now',
  },
  {
    art: 'inbox', eyebrow: 'Notifications', title: 'Stay in the loop',
    body: 'Get a gentle nudge when someone arrives, messages you, checks in or needs help.',
    points: [
      { icon: 'chatbubble-ellipses', text: 'New messages and calls from your people' },
      { icon: 'location', text: 'Arrivals, check-ins and low battery alerts' },
      { icon: 'warning', text: 'Emergency alerts always come through, even on silent' },
    ],
    why: 'You can mute any chat or turn alert types off later in Settings.',
    action: 'Allow notifications', skip: 'Not now',
  },
  {
    art: 'success', eyebrow: "You're all set", title: 'Start with your space',
    body: 'Create your first space and send the invite, or join one with a code someone shared with you.',
    points: [
      { icon: 'add-circle', text: 'Create a space for your family or friends' },
      { icon: 'keypad', text: 'Or type the 6-character code you were given' },
    ],
    action: 'Create or join a space', skip: 'Maybe later',
  },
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
    if (busy) return;
    setBusy(true);
    // The app takes over by itself once this is marked done: no screen is dismissed or replaced by hand.
    await useOnboarding.getState().finish(me.id);
    if (toCircle) setTimeout(() => router.push('/join' as never), 900);
  };
  // a permission box that never answers must not leave the buttons dead
  const within = <T,>(p: Promise<T>, ms = 20_000) => Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);
  const next = async () => {
    if (busy) return;
    if (i === STEPS.length - 1) return finish(true);
    setBusy(true);
    try {
      if (i === 2) {
        await within(requestTracking()).catch(() => {});
        await within(startTracking()).catch(() => {});
      }
      if (i === 3) {
        await within(registerForPush()).catch(() => {});
        await within(reportDeviceState()).catch(() => {});
      }
    } finally {
      setBusy(false);
    }
    setI((n) => Math.min(n + 1, STEPS.length - 1));
  };
  const skip = () => (i === STEPS.length - 1 ? finish(false) : setI((n) => n + 1));

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top + 14, paddingBottom: insets.bottom + 16 }}>
      <View style={{ flexDirection: 'row', gap: 6, justifyContent: 'center', paddingBottom: 6 }}>
        {STEPS.map((_, k) => <View key={k} style={{ width: k === i ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: k <= i ? t.accent : t.border }} />)}
      </View>
      <ScrollView key={i} contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 12, gap: 14 }} showsVerticalScrollIndicator={false}>
        <Animated.View entering={FadeIn.duration(350)}><Illustration kind={s.art} size={150} /></Animated.View>
        <Animated.Text entering={FadeInDown.delay(60).duration(350)} style={{ color: t.accent, fontSize: 13, fontWeight: '800', letterSpacing: 1.2, textTransform: 'uppercase' }}>{s.eyebrow}</Animated.Text>
        <Animated.Text entering={FadeInDown.delay(110).duration(350)} style={[type.title, { color: t.text, textAlign: 'center' }]}>{s.title}</Animated.Text>
        <Animated.Text entering={FadeInDown.delay(160).duration(350)} style={[type.body, { color: t.textDim, textAlign: 'center' }]}>{s.body}</Animated.Text>
        <Animated.View entering={FadeInDown.delay(220).duration(350)} style={{ alignSelf: 'stretch', gap: 10, marginTop: 4 }}>
          {s.points.map((p) => (
            <View key={p.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border }}>
              <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={p.icon} size={20} color={t.accent} />
              </View>
              <Text style={{ flex: 1, color: t.text, fontSize: 14.5, lineHeight: 20 }}>{p.text}</Text>
            </View>
          ))}
        </Animated.View>
        {s.why ? (
          <View style={{ alignSelf: 'stretch', flexDirection: 'row', gap: 10, padding: 12, borderRadius: 14, backgroundColor: t.accentSoft }}>
            <Ionicons name="information-circle" size={20} color={t.accent} style={{ marginTop: 1 }} />
            <Text style={{ flex: 1, color: t.text, fontSize: 13.5, lineHeight: 19 }}>{s.why}</Text>
          </View>
        ) : null}
      </ScrollView>
      <View style={{ gap: 10, paddingHorizontal: 24, paddingTop: 8 }}>
        <Button title={s.action} variant="accent" loading={busy} onPress={next} />
        {s.skip ? <Button title={s.skip} variant="ghost" onPress={skip} /> : null}
      </View>
    </View>
  );
}
