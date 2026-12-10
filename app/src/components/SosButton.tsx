import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { radius, shadow, useTheme, z } from '@/theme';

const RED = '#D92D3A';

/**
 * The round emergency button on the map: a plain red key inside a ring, the way a shutter button is drawn.
 * A tap opens the countdown, which can still be cancelled, so a pocket press sends nothing.
 */
export function SosButton({ size = 58 }: { size?: number }) {
  const router = useRouter();
  const t = useTheme();
  const press = useSharedValue(0);
  const inner = useAnimatedStyle(() => ({ transform: [{ scale: 1 - press.value * 0.1 }] }));
  const d = z(size);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="SOS. Opens the emergency countdown"
      onPressIn={() => (press.value = withSpring(1, { damping: 18, stiffness: 300 }))}
      onPressOut={() => (press.value = withSpring(0, { damping: 18, stiffness: 300 }))}
      onPress={() => {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        router.push('/sos');
      }}
      style={[{ width: d, height: d, borderRadius: d / 2, backgroundColor: t.surface, padding: 3.5 }, shadow]}
    >
      <Animated.View style={[{ flex: 1, borderRadius: d / 2, backgroundColor: RED, alignItems: 'center', justifyContent: 'center' }, inner]}>
        <Text allowFontScaling={false} style={{ color: '#fff', fontSize: d * 0.25, fontWeight: '800', letterSpacing: 1.2, marginLeft: 1.2 }}>SOS</Text>
      </Animated.View>
    </Pressable>
  );
}

const HOLD_MS = 900;

/** On the Safety screen: press and hold. The bar fills; letting go early does nothing. */
export function HoldForSos() {
  const router = useRouter();
  const t = useTheme();
  const fill = useSharedValue(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bar = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));

  const start = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    fill.value = withTiming(1, { duration: HOLD_MS, easing: Easing.linear });
    // timed from JavaScript: an animation callback would run on the UI thread and must not call into the app
    timer.current = setTimeout(() => {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      fill.value = 0;
      router.push('/sos');
    }, HOLD_MS);
  };
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    cancelAnimation(fill);
    fill.value = withTiming(0, { duration: 160 });
  };

  return (
    <View style={{ gap: 8 }}>
      <Pressable
        onPressIn={start}
        onPressOut={stop}
        accessibilityRole="button"
        accessibilityLabel="Hold for SOS"
        accessibilityActions={[{ name: 'activate', label: 'Open emergency countdown' }]}
        onAccessibilityAction={() => router.push('/sos')}
        style={{ height: z(60), borderRadius: radius.lg, backgroundColor: RED, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', paddingHorizontal: z(18), gap: z(12) }}
      >
        <Animated.View style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: '#8E101C' }, bar]} />
        <Text allowFontScaling={false} style={{ color: '#fff', fontSize: z(19), fontWeight: '800', letterSpacing: 1.5 }}>SOS</Text>
        <View style={{ width: 1, height: z(24), backgroundColor: '#ffffff55' }} />
        <Text style={{ color: '#fff', fontSize: z(16), fontWeight: '600', flex: 1 }}>Hold to alert your people</Text>
      </Pressable>
      <Text style={{ color: t.textDim, fontSize: z(13), marginLeft: 4 }}>A 10 second countdown follows. Nothing is sent if you cancel.</Text>
    </View>
  );
}
