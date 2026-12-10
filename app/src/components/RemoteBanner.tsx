import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFlags } from '@/store/flags';
import { useTheme } from '@/theme';

/** A notice from the team (maintenance or an announcement), set in the admin console. Dismissible per launch. */
export function RemoteBanner() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const config = useFlags((s) => s.config);
  const [hidden, setHidden] = useState<string | null>(null);
  const text = config.maintenance_message || config.announcement;
  if (!text || hidden === text) return null;
  const urgent = !!config.maintenance_message;
  return (
    <Animated.View entering={FadeInDown} style={{ position: 'absolute', left: 12, right: 12, bottom: insets.bottom + 90, zIndex: 55 }}>
      <Pressable onPress={() => setHidden(text)} accessibilityRole="button" accessibilityLabel="Dismiss notice" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 16, backgroundColor: urgent ? t.warning : t.text }}>
        <Ionicons name={urgent ? 'construct' : 'megaphone'} size={18} color={urgent ? '#1a1206' : t.bg} />
        <Text style={{ flex: 1, color: urgent ? '#1a1206' : t.bg, fontSize: 14, fontWeight: '600' }}>{text}</Text>
        <Ionicons name="close" size={18} color={urgent ? '#1a1206' : t.bg} />
      </Pressable>
    </Animated.View>
  );
}
