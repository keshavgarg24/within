import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { ReactNode } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { space, TAB_BAR_SPACE, type, useTheme } from '@/theme';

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

/** A scrolling screen with a header. `tabs` adds bottom padding so content clears the floating tab bar. */
export function Screen({
  title,
  back,
  right,
  tabs,
  children,
  refreshing,
  onRefresh,
}: {
  title: string;
  back?: boolean;
  right?: ReactNode;
  tabs?: boolean;
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top }}>
      <Header title={title} back={back} right={right} />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: tabs ? TAB_BAR_SPACE + 24 : insets.bottom + 24, gap: space.md }}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={t.accent} /> : undefined}
      >
        {children}
      </ScrollView>
    </View>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <Text style={[type.small, { color: t.textDim, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: space.md, marginLeft: 4 }]}>{children}</Text>;
}

export function IconButton({ icon, onPress, label }: { icon: keyof typeof Ionicons.glyphMap; onPress: () => void; label: string }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={22} color={t.accent} />
    </Pressable>
  );
}
