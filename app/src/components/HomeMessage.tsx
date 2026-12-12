import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { useFlags } from '@/store/flags';
import { shadow, useTheme } from '@/theme';

const key = (text: string) => `within.homemsg.${text.length}.${text.slice(0, 24)}`;

/** A small card on the home map with a message set in the admin console, which can be closed and then stays closed. */
export function HomeMessage({ top }: { top: number }) {
  const t = useTheme();
  const router = useRouter();
  const text = useFlags((s) => s.config.home_message) ?? '';
  const link = useFlags((s) => s.config.home_message_link) ?? '';
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    if (!text) return setHidden(true);
    SecureStore.getItemAsync(key(text)).then((v) => setHidden(!!v)).catch(() => setHidden(false));
  }, [text]);
  if (!text || hidden) return null;
  const go = () => (link.startsWith('https://') ? Linking.openURL(link).catch(() => {}) : link ? router.push(link as never) : undefined);
  return (
    <Animated.View entering={FadeInDown.duration(380)} exiting={FadeOutUp.duration(200)} style={{ position: 'absolute', left: 14, right: 72, top, zIndex: 5 }}>
      <Pressable onPress={go} accessibilityRole={link ? 'link' : 'text'} style={[{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingLeft: 14, paddingRight: 8, borderRadius: 18, backgroundColor: t.scheme === 'dark' ? 'rgba(34,34,42,0.94)' : 'rgba(255,255,255,0.95)' }, shadow]}>
        <Ionicons name="sparkles" size={18} color={t.accent} />
        <Text numberOfLines={3} style={{ flex: 1, color: t.text, fontSize: 13.5, lineHeight: 18 }}>{text}</Text>
        <Pressable onPress={() => { setHidden(true); SecureStore.setItemAsync(key(text), '1').catch(() => {}); }} hitSlop={10} accessibilityLabel="Dismiss">
          <Ionicons name="close" size={18} color={t.textDim} />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}
