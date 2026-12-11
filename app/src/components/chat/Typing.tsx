import { useEffect } from 'react';
import { Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useTheme } from '@/theme';

function Dot({ delay, color }: { delay: number; color: string }) {
  const y = useSharedValue(0);
  useEffect(() => {
    y.value = withDelay(delay, withRepeat(withSequence(withTiming(-4, { duration: 260 }), withTiming(0, { duration: 260 }), withTiming(0, { duration: 260 })), -1));
  }, []);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  return <Animated.View style={[{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }, style]} />;
}

/** Someone is writing (or recording): three dots where their message will appear. */
export function TypingBubble({ names, recording }: { names: string[]; recording: boolean }) {
  const t = useTheme();
  const what = recording ? 'recording' : 'typing';
  return (
    <View accessibilityLabel={`${names.join(', ') || 'Someone'} is ${what}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 4 }}>
      <View style={{ flexDirection: 'row', gap: 4, backgroundColor: t.surface, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 11 }}>
        {[0, 140, 280].map((d) => (
          <Dot key={d} delay={d} color={recording ? t.danger : t.textDim} />
        ))}
      </View>
      {names.length ? <Text numberOfLines={1} style={{ color: t.textDim, fontSize: 12, flexShrink: 1 }}>{names.join(', ')}</Text> : null}
    </View>
  );
}
