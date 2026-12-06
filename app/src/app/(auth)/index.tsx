import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';
import Animated, { FadeInDown, FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/ui';
import { BRAND, radius, space, useTheme } from '@/theme';
import { GOOGLE_ENABLED } from '@/lib/config';
import { GoogleButton } from '@/components/GoogleButton';

export default function Welcome() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const t = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: BRAND }}>
      <Animated.View entering={FadeIn.duration(600)} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: insets.top }}>
        <Text style={{ color: '#fff', fontSize: 64, fontWeight: '800', letterSpacing: -2 }} allowFontScaling={false}>
          within
        </Text>
        <Text style={{ color: '#ffffffd0', fontSize: 18, marginTop: 8, fontWeight: '500' }}>Stay close. Stay safe.</Text>
      </Animated.View>
      <Animated.View
        entering={FadeInDown.delay(250).springify().damping(18)}
        style={{
          backgroundColor: t.bg,
          borderTopLeftRadius: 34,
          borderTopRightRadius: 34,
          padding: space.xl,
          paddingBottom: insets.bottom + space.xl,
          gap: space.md,
        }}
      >
        <Text style={{ color: t.text, fontSize: 22, fontWeight: '800', letterSpacing: -0.4 }}>Your people, in one private place</Text>
        <Text style={{ color: t.textDim, fontSize: 15, marginBottom: space.sm }}>
          Live location, chat and moments for your family and friends. No ads, no limits.
        </Text>
        <Button title="Create account" onPress={() => router.push('/sign-up')} />
        <Button title="I already have an account" variant="soft" onPress={() => router.push('/sign-in')} />
        {GOOGLE_ENABLED ? <GoogleButton /> : null}
        <View style={{ height: 2, borderRadius: radius.pill }} />
      </Animated.View>
    </View>
  );
}
