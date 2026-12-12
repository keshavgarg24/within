import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { frosted, Shine } from './Glass';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { shadow, useTheme, z } from '@/theme';

export type TabItem = { name: string; label: string; icon: keyof typeof Ionicons.glyphMap; iconOn: keyof typeof Ionicons.glyphMap; badge?: string };

type Props = { items: TabItem[]; state: { index: number; routes: { key: string; name: string }[] }; onSelect(routeKey: string): void };

/** Android's floating tab bar, matching the one iOS draws itself. */
export function FloatingTabBar({ items, state, onSelect }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const current = state.routes[state.index]?.name;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 14, right: 14, bottom: Math.max(insets.bottom, 8) + 4 }}>
      <View style={[{ flexDirection: 'row', backgroundColor: frosted(t.scheme === 'dark').fill, borderRadius: 32, padding: 5, borderWidth: StyleSheet.hairlineWidth * 2, borderColor: frosted(t.scheme === 'dark').edge, overflow: 'hidden' }, shadow]}>
        <Shine dark={t.scheme === 'dark'} />
        {items.map((item) => {
          const on = item.name === current;
          return (
            <Pressable
              key={item.name}
              accessibilityRole="tab"
              accessibilityLabel={item.label}
              accessibilityState={{ selected: on }}
              android_ripple={{ color: '#80808030', borderless: true, radius: 34 }}
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                const route = state.routes.find((r) => r.name === item.name);
                if (!on && route) onSelect(route.key);
              }}
              style={{ flex: 1, height: z(54), borderRadius: 27, alignItems: 'center', justifyContent: 'center', gap: 2, backgroundColor: on ? t.accentSoft : 'transparent' }}
            >
              <View>
                <Ionicons name={on ? item.iconOn : item.icon} size={z(22)} color={on ? t.accent : t.textDim} />
                {item.badge ? (
                  <View style={{ position: 'absolute', top: -5, right: -11, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, backgroundColor: t.danger, alignItems: 'center', justifyContent: 'center' }}>
                    <Text allowFontScaling={false} style={{ color: '#fff', fontSize: 10, fontWeight: '800' }}>{item.badge}</Text>
                  </View>
                ) : null}
              </View>
              <Text allowFontScaling={false} numberOfLines={1} style={{ fontSize: 10.5, fontWeight: on ? '700' : '500', color: on ? t.accent : t.textDim }}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
