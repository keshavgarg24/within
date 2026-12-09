import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

/**
 * Round emergency button. A tap opens the countdown (which can still be cancelled), so it is safe in a pocket.
 * Solid red with a pressed ring, no icon clutter: the word is the whole message.
 */
export function SosButton({ size = 62 }: { size?: number }) {
  const router = useRouter();
  const press = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1 - press.value * 0.07 }] }));
  const ring = useAnimatedStyle(() => ({ opacity: press.value, transform: [{ scale: 1 + press.value * 0.28 }] }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="SOS. Opens the emergency countdown"
      onPressIn={() => (press.value = withSpring(1, { damping: 14 }))}
      onPressOut={() => (press.value = withSpring(0, { damping: 14 }))}
      onPress={() => {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        router.push('/sos');
      }}
    >
      <Animated.View style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]}>
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: 3, borderColor: '#e5243b55' }, ring]} />
        <View style={{ width: size, height: size, borderRadius: size / 2, shadowColor: '#c81e36', shadowOpacity: 0.45, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 8 }}>
          <LinearGradient colors={['#ff5266', '#d8202f']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={{ flex: 1, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', borderWidth: 2.5, borderColor: '#ffffff55' }}>
            <Text style={{ color: '#fff', fontSize: size * 0.3, fontWeight: '900', letterSpacing: 0.8 }}>SOS</Text>
          </LinearGradient>
        </View>
      </Animated.View>
    </Pressable>
  );
}
