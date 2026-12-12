import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { Easing, FadeInDown, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Emblem } from '@/components/brand/Emblem';
import { GoogleButton } from '@/components/GoogleButton';
import { friendly } from '@/lib/api';
import { googleIdToken, useGoogleEnabled } from '@/lib/google';
import { useAuth } from '@/store/auth';
import { useFlag } from '@/store/flags';
import { useSeason } from '@/store/season';
import { SPLASH } from '@/theme';

export default function Welcome() {
  const google_ready = useGoogleEnabled();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  // the logo starts exactly where the launch screen left it, then glides up to make room for the buttons
  const lift = useSharedValue(0);
  useEffect(() => {
    lift.value = withDelay(160, withTiming(-58, { duration: 700, easing: Easing.out(Easing.cubic) }));
  }, []);
  const liftStyle = useAnimatedStyle(() => ({ transform: [{ translateY: lift.value }] }));
  const signInWithGoogle = useAuth((s) => s.signInWithGoogle);
  const notice = useAuth((s) => s.notice);
  const googleFlag = useFlag('google_signin');
  const season = useSeason((s) => s.active?.icon);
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
    <View style={{ flex: 1, backgroundColor: SPLASH }}>
      <StatusBar style="light" />
      {/* the logo sits exactly where the launch screen left it */}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View style={liftStyle}><Emblem height={46} season={season} /></Animated.View>
      </View>
      <View style={{ flex: 1, justifyContent: 'flex-end', paddingBottom: insets.bottom + 18, paddingHorizontal: 24 }}>
        <Animated.View entering={FadeInDown.delay(360).duration(650).easing(Easing.out(Easing.cubic))} style={{ gap: 12 }}>
          {notice || err ? <Text style={{ color: '#ffe3e8', textAlign: 'center', fontWeight: '600' }}>{err ?? notice}</Text> : null}
          {google_ready && googleFlag ? <GoogleButton onPress={google} loading={busy} /> : null}
          <Pressable onPress={() => router.push('/sign-up')} accessibilityRole="button" style={({ pressed }) => ({ height: 54, borderRadius: 16, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.9 : 1 })}>
            <Text style={{ color: SPLASH, fontSize: 16, fontWeight: '700' }}>Create account</Text>
          </Pressable>
          <Pressable onPress={() => router.push('/sign-in')} accessibilityRole="button" style={({ pressed }) => ({ height: 54, borderRadius: 16, borderWidth: 1, borderColor: '#ffffff66', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1 })}>
            <Text style={{ color: '#fff', fontSize: 16, fontWeight: '600' }}>Sign in</Text>
          </Pressable>
        </Animated.View>
      </View>
    </View>
  );
}
