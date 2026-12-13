import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { Pressable, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCall } from '@/lib/call/engine';

/** A strip to get back to the call while using the rest of the app. */
export function CallBar() {
  const router = useRouter();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const active = useCall((s) => !!s.call);
  const muted = useCall((s) => s.muted);
  if (!active || path === '/call') return null;
  // A round button on the left edge, halfway down: it never sits over a title, the back button or the controls on the right.
  return (
    <Pressable
      onPress={() => router.push('/call')}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel="Return to call"
      style={{ position: 'absolute', left: 10, top: Math.max(insets.top + 120, height * 0.42), width: 48, height: 48, borderRadius: 24, backgroundColor: '#2E9E6B', alignItems: 'center', justifyContent: 'center', zIndex: 20, elevation: 8, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } }}
    >
      <Ionicons name={muted ? 'mic-off' : 'call'} size={22} color="#fff" />
    </Pressable>
  );
}
