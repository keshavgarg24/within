import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, FadeOutUp, SlideInUp, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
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
            style={[{ flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 8, paddingLeft: 9, paddingRight: 13, borderRadius: 22, backgroundColor: danger ? '#C81E36' : t.scheme === 'dark' ? 'rgba(34,34,42,0.94)' : 'rgba(255,255,255,0.95)', borderWidth: StyleSheet.hairlineWidth * 2, borderColor: danger ? '#ffffff33' : t.border, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 5 }, elevation: 6 }]}
          >
            {toast.avatar ? (
              <View>
                <Avatar name={toast.avatar.name} avatarKey={toast.avatar.key} size={z(38)} />
                <View style={{ position: 'absolute', right: -3, bottom: -3, width: z(17), height: z(17), borderRadius: z(9), backgroundColor: danger ? '#fff' : t.accent, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: t.scheme === 'dark' ? '#22222a' : '#fff' }}>
                  <Ionicons name={(toast.icon as IconName) ?? 'chatbubble'} size={z(9)} color={danger ? '#C81E36' : '#fff'} />
                </View>
              </View>
            ) : (
              <View style={{ width: z(34), height: z(34), borderRadius: z(17), backgroundColor: danger ? '#ffffff2b' : t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={(toast.icon as IconName) ?? 'notifications'} size={z(17)} color={danger ? '#fff' : t.accent} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: fg, fontSize: z(14), fontWeight: '700' }}>{toast.title}</Text>
              {toast.body ? <Text numberOfLines={2} style={{ color: danger ? '#ffffffe0' : t.textDim, fontSize: z(12.5), marginTop: 1 }}>{toast.body}</Text> : null}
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
