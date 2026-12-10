import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { space, type, useTheme } from '@/theme';

export function Header({ title, back, right }: { title: string; back?: boolean; right?: ReactNode }) {
  const t = useTheme();
  const router = useRouter();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: space.lg, paddingVertical: space.md }}>
      {back ? (
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityLabel="Back" style={{ marginLeft: -6 }}>
          <Ionicons name="chevron-back" size={28} color={t.text} />
        </Pressable>
      ) : null}
      <Text numberOfLines={1} style={[type.title, { color: t.text, flex: 1, fontSize: back ? 22 : 30 }]}>{title}</Text>
      {right}
    </View>
  );
}

/** Older screens use this name; it is the same frame as everywhere else, so they look alike. */
export function Screen({ title, back, right, children, refreshing, onRefresh }: { title: string; back?: boolean; right?: ReactNode; tabs?: boolean; children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  return (
    <ScreenFrame title={title} back={!!back} modal={!back} right={right} refreshing={refreshing} onRefresh={onRefresh} keyboard>
      {children}
    </ScreenFrame>
  );
}

export { SectionTitle } from '@/components/ui';

export function IconButton({ icon, onPress, label }: { icon: keyof typeof Ionicons.glyphMap; onPress: () => void; label: string }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={22} color={t.text} />
    </Pressable>
  );
}
