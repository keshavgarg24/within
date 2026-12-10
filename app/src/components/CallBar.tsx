import { Ionicons } from '@expo/vector-icons';
import { usePathname, useRouter } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCall } from '@/lib/call/engine';

/** A strip to get back to the call while using the rest of the app. */
export function CallBar() {
  const router = useRouter();
  const path = usePathname();
  const insets = useSafeAreaInsets();
  const active = useCall((s) => !!s.call);
  const muted = useCall((s) => s.muted);
  if (!active || path === '/call') return null;
  return (
    <Pressable onPress={() => router.push('/call')} accessibilityLabel="Return to call" style={{ position: 'absolute', top: insets.top + 4, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#2E9E6B', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 8, zIndex: 20 }}>
      <Ionicons name={muted ? 'mic-off' : 'call'} size={15} color="#fff" />
      <Text style={{ color: '#fff', fontWeight: '700' }}>Return to call</Text>
    </Pressable>
  );
}
