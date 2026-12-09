import * as Network from 'expo-network';
import { Text } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme';

/** A thin notice at the top when there is no connection. */
export function OfflineBanner() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const net = Network.useNetworkState();
  const offline = net.isConnected === false || net.isInternetReachable === false;
  if (!offline) return null;
  return (
    <Animated.View entering={FadeInUp} exiting={FadeOutUp} pointerEvents="none" style={{ position: 'absolute', top: insets.top, left: 0, right: 0, alignItems: 'center', zIndex: 60 }}>
      <Text style={{ backgroundColor: t.text, color: t.bg, paddingHorizontal: 14, paddingVertical: 6, borderRadius: 14, overflow: 'hidden', fontSize: 12, fontWeight: '700', marginTop: 4 }}>
        You are offline. Showing what was last loaded.
      </Text>
    </Animated.View>
  );
}
