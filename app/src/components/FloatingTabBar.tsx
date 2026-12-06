import { Ionicons } from '@expo/vector-icons';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { Platform, Pressable, Text, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme';
import type { IconName } from './ui';

const ICONS: Record<string, [IconName, IconName, string]> = {
  index: ['map-outline', 'map', 'Map'],
  family: ['people-outline', 'people', 'Family'],
  chat: ['chatbubbles-outline', 'chatbubbles', 'Chat'],
  feed: ['images-outline', 'images', 'Feed'],
  me: ['person-outline', 'person', 'Me'],
};

/** A floating, rounded, blurred tab bar that hovers above the content. The active tab expands into a brand pill. */
export function FloatingTabBar({ state, navigation }: BottomTabBarProps) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: Math.max(insets.bottom, 12) + 4, alignItems: 'center' }}>
      <View
        style={{
          width: '90%',
          maxWidth: 440,
          height: 66,
          borderRadius: 33,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: t.border,
          shadowColor: '#000',
          shadowOpacity: t.scheme === 'dark' ? 0.5 : 0.16,
          shadowRadius: 22,
          shadowOffset: { width: 0, height: 10 },
          elevation: 14,
          backgroundColor: Platform.OS === 'android' ? t.surface : undefined,
        }}
      >
        {Platform.OS === 'ios' ? <BlurView intensity={60} tint={t.scheme === 'dark' ? 'dark' : 'light'} style={{ position: 'absolute', inset: 0 }} /> : null}
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingHorizontal: 8, backgroundColor: t.surface + (Platform.OS === 'ios' ? '99' : '') }}>
          {state.routes.map((route, i) => {
            const focused = state.index === i;
            const [off, on, label] = ICONS[route.name] ?? ['ellipse-outline', 'ellipse', route.name];
            return (
              <Pressable
                key={route.key}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected: focused }}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  const e = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                  if (!focused && !e.defaultPrevented) navigation.navigate(route.name);
                }}
                style={{ flex: focused ? 2 : 1, alignItems: 'center' }}
              >
                <Animated.View
                  layout={LinearTransition.springify().damping(20)}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    height: 46,
                    paddingHorizontal: focused ? 16 : 10,
                    borderRadius: 23,
                    backgroundColor: focused ? t.primary : 'transparent',
                  }}
                >
                  <Ionicons name={focused ? on : off} size={22} color={focused ? t.onPrimary : t.textDim} />
                  {focused ? <Text style={{ color: t.onPrimary, fontWeight: '700', fontSize: 14 }}>{label}</Text> : null}
                </Animated.View>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}
