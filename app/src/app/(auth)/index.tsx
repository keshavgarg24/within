import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LiveBackdrop } from '@/components/brand/LiveBackdrop';
import { Emblem } from '@/components/brand/Emblem';
import { GoogleButton } from '@/components/GoogleButton';
import { friendly } from '@/lib/api';
import { googleEnabled, googleIdToken } from '@/lib/google';
import { useAuth } from '@/store/auth';
import { useFlag } from '@/store/flags';

const LINES = ['Know they got home.', 'Arrive safe, together.', 'Close, without hovering.', 'Private by design.'];

/** One short line at a time, fading through. Text only. */
function Tagline() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setI((v) => (v + 1) % LINES.length), 3200);
    return () => clearInterval(id);
  }, []);
  return (
    <Animated.Text key={i} entering={FadeIn.duration(900)} exiting={FadeOut.duration(500)} style={{ color: '#ffffffd9', fontSize: 19, textAlign: 'center', letterSpacing: 0.3, height: 28 }}>
      {LINES[i]}
    </Animated.Text>
  );
}

export default function Welcome() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const signInWithGoogle = useAuth((s) => s.signInWithGoogle);
  const notice = useAuth((s) => s.notice);
  const googleFlag = useFlag('google_signin');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const google = async () => {
    setErr(null);
    setBusy(true);
    try {
      const token = await googleIdToken();
      if (token) await signInWithGoogle(token);
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Google sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#2a0e1a' }}>
      <StatusBar style="light" />
      <LiveBackdrop />
      <View style={{ flex: 1, paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24, paddingHorizontal: 26, justifyContent: 'space-between' }}>
        <View style={{ alignItems: 'center', gap: 26, marginTop: 70 }}>
          <Emblem height={50} animated delay={150} />
          <Tagline />
        </View>
        <Animated.View entering={FadeInDown.delay(500).duration(700)} style={{ gap: 12 }}>
          {notice ? <Text style={{ color: '#ffd7de', textAlign: 'center', fontWeight: '600' }}>{notice}</Text> : null}
          {err ? <Text style={{ color: '#ffd7de', textAlign: 'center', fontWeight: '600' }}>{err}</Text> : null}
          {googleEnabled && googleFlag ? <GoogleButton onPress={google} loading={busy} /> : null}
          <Pressable
            onPress={() => router.push('/sign-up')}
            accessibilityRole="button"
            style={({ pressed }) => ({ height: 54, borderRadius: 27, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.88 : 1 })}
          >
            <Text style={{ color: '#7d2848', fontSize: 16, fontWeight: '800' }}>Create an account</Text>
          </Pressable>
          <Pressable onPress={() => router.push('/sign-in')} style={{ height: 50, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: '#fff', fontSize: 16, fontWeight: '600' }}>
              I already have an account <Text style={{ fontWeight: '800' }}>Sign in</Text>
            </Text>
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}
