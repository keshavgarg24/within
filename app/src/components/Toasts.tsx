import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useToasts } from '@/store/toasts';
import { radius, type, useTheme } from '@/theme';
import type { IconName } from './ui';

/** In-app notification banners, shown while the app is open (the OS only notifies when it is closed). */
export function Toasts() {
  const { toasts, dismiss } = useToasts();
  const insets = useSafeAreaInsets();
  const t = useTheme();
  const router = useRouter();
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 6, left: 12, right: 12, gap: 8 }}>
      {toasts.map((x) => (
        <Animated.View key={x.id} entering={FadeInUp.springify().damping(18)} exiting={FadeOutUp}>
          <Pressable
            onPress={() => {
              dismiss(x.id);
              if (x.href) router.push(x.href as never);
            }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              padding: 14,
              borderRadius: radius.lg,
              backgroundColor: x.tone === 'danger' ? t.danger : t.surface,
              borderWidth: x.tone === 'danger' ? 0 : 1,
              borderColor: t.border,
              shadowColor: '#000',
              shadowOpacity: 0.18,
              shadowRadius: 16,
              shadowOffset: { width: 0, height: 6 },
              elevation: 10,
            }}
          >
            <View style={{ width: 38, height: 38, borderRadius: 13, backgroundColor: x.tone === 'danger' ? '#ffffff30' : t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={(x.icon as IconName) ?? 'notifications'} size={20} color={x.tone === 'danger' ? '#fff' : t.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={[type.h2, { color: x.tone === 'danger' ? '#fff' : t.text }]}>{x.title}</Text>
              {x.body ? (
                <Text numberOfLines={2} style={[type.small, { color: x.tone === 'danger' ? '#ffffffdd' : t.textDim }]}>{x.body}</Text>
              ) : null}
            </View>
          </Pressable>
        </Animated.View>
      ))}
    </View>
  );
}
