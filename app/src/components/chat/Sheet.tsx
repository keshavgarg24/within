import { Ionicons } from '@expo/vector-icons';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type, useTheme } from '@/theme';

export type SheetItem = { label: string; icon?: keyof typeof Ionicons.glyphMap; danger?: boolean; selected?: boolean; detail?: string; onPress(): void };

/**
 * A bottom sheet of choices that looks and behaves the same on iOS and Android. The backdrop fades while the sheet glides
 * up on a spring, and dragging the handle down closes it; both run on the UI thread, so it stays smooth while the screen
 * behind is busy.
 */
export function Sheet({ visible, onClose, title, items, children }: { visible: boolean; onClose(): void; title?: string; items?: SheetItem[]; children?: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { height: screen } = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0); // 0 closed, 1 open
  const drag = useSharedValue(0);
  const closing = useRef(false);
  // A sheet opened by a long press appears under the finger. Taps in its first moments are the lifting finger, not a choice.
  const openedAt = useRef(0);
  useEffect(() => {
    if (visible) {
      closing.current = false;
      openedAt.current = Date.now();
      drag.value = 0;
      setMounted(true);
      progress.value = withSpring(1, { damping: 26, stiffness: 260, mass: 0.9 });
    } else if (mounted) {
      progress.value = withTiming(0, { duration: 220, easing: Easing.in(Easing.cubic) }, (done) => done && runOnJS(setMounted)(false));
    }
  }, [visible]);
  const settled = () => Date.now() - openedAt.current > 450;
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    setTimeout(() => (closing.current = false), 500); // if the owner keeps it open, it can be closed again
    onClose();
  };

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      drag.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (drag.value > 90 || e.velocityY > 900) runOnJS(close)();
      else drag.value = withSpring(0, { damping: 22, stiffness: 300 });
    });
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - Math.min(1, progress.value)) * screen * 0.6 + drag.value }], opacity: Math.min(1, progress.value * 1.6) }));
  const shade = useAnimatedStyle(() => ({ opacity: Math.min(1, progress.value) * (1 - Math.min(1, drag.value / 400)) }));

  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: t.overlay }, shade]} />
          <Pressable style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} onPress={() => settled() && close()} accessibilityLabel="Close" />
          <Animated.View style={[{ backgroundColor: t.surface, borderTopLeftRadius: 26, borderTopRightRadius: 26, maxHeight: '88%', paddingBottom: insets.bottom + 8, overflow: 'hidden' }, sheetStyle]}>
            <GestureDetector gesture={pan}>
              <View collapsable={false}>
                <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: t.border, marginTop: 9, marginBottom: 6 }} />
                {title ? <Text style={[type.h2, { color: t.text, paddingHorizontal: 20, paddingTop: 4, paddingBottom: 10 }]}>{title}</Text> : null}
              </View>
            </GestureDetector>
            <ScrollView keyboardShouldPersistTaps="handled" bounces={false}>
              {children}
              {items?.map((i, n) => (
                <Pressable key={`${n}:${i.label}`} onPress={() => {
                  if (!settled()) return;
                  close();
                  // iOS cannot present a picker or a second sheet while this one is still going away
                  if (Platform.OS === 'ios') setTimeout(i.onPress, 380);
                  else setTimeout(i.onPress, 120);
                }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 15, backgroundColor: pressed ? t.border + '66' : 'transparent' })}>
                  {i.icon ? <Ionicons name={i.icon} size={22} color={i.danger ? t.danger : t.text} /> : null}
                  <View style={{ flex: 1 }}>
                    <Text style={[type.body, { color: i.danger ? t.danger : t.text }]}>{i.label}</Text>
                    {i.detail ? <Text style={[type.tiny, { color: t.textDim, fontWeight: '400' }]}>{i.detail}</Text> : null}
                  </View>
                  {i.selected ? <Ionicons name="checkmark-circle" size={22} color={t.accent} /> : null}
                </Pressable>
              ))}
            </ScrollView>
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}
