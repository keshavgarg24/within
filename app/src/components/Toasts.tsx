import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, FadeOutUp, SlideInUp, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDecoy } from '@/lib/decoy';
import { useToasts, type Toast } from '@/store/toasts';
import { shadow, useTheme, z } from '@/theme';
import type { IconName } from './ui';

/** One in-app banner, drawn like the system's own: tap to open, flick up to dismiss. */
function Banner({ toast }: { toast: Toast }) {
  const t = useTheme();
  const router = useRouter();
  const dismiss = useToasts((s) => s.dismiss);
  const y = useSharedValue(0);
  const far = useRef(false);
  const danger = toast.tone === 'danger';

  useEffect(() => {
    if (danger) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
  }, []);

  // gesture callbacks run on the JS thread, so they may update the store
  const swipe = Gesture.Pan()
    .runOnJS(true)
    .onUpdate((e) => {
      y.value = Math.min(6, e.translationY);
      far.current = e.translationY < -24;
    })
    .onFinalize(() => {
      if (far.current) dismiss(toast.id);
      else y.value = withSpring(0);
    });
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  const fg = danger ? '#fff' : t.text;

  return (
    <Animated.View entering={SlideInUp.duration(260).easing(Easing.out(Easing.cubic))} exiting={FadeOutUp.duration(170)}>
      <GestureDetector gesture={swipe}>
        <Animated.View style={style}>
          <Pressable
            accessibilityRole="alert"
            accessibilityLabel={`${toast.title}. ${toast.body ?? ''}`}
            onPress={() => {
              dismiss(toast.id);
              if (toast.href) router.push(toast.href as never);
            }}
            style={[{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, paddingHorizontal: 11, borderRadius: 18, backgroundColor: danger ? '#C81E36' : t.scheme === 'dark' ? '#24242cfa' : '#fffffffa', borderWidth: danger ? 0 : 1, borderColor: t.border }, shadow]}
          >
            <View style={{ width: z(32), height: z(32), borderRadius: 10, backgroundColor: danger ? '#ffffff2b' : t.primary, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={(toast.icon as IconName) ?? 'notifications'} size={z(17)} color="#fff" />
            </View>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: fg, fontSize: z(14.5), fontWeight: '700' }}>{toast.title}</Text>
              {toast.body ? <Text numberOfLines={2} style={{ color: danger ? '#ffffffe0' : t.textDim, fontSize: z(13), marginTop: 0 }}>{toast.body}</Text> : null}
            </View>
            {toast.href ? <Ionicons name="chevron-forward" size={16} color={danger ? '#ffffffaa' : t.textDim} /> : null}
          </Pressable>
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

/** In-app notification banners, shown while the app is open. */
export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  const insets = useSafeAreaInsets();
  const covered = useDecoy((s) => s.active);
  if (covered) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 4, left: 10, right: 10, gap: 6, zIndex: 80 }}>
      {toasts.map((x) => (
        <Banner key={x.id} toast={x} />
      ))}
    </View>
  );
}
