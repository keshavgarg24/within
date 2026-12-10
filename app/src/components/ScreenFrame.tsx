import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { space, type, useTheme, z } from '@/theme';

/**
 * The standard screen: a large title row (with back button or close, and a right-hand action) over a scrolling body.
 * Modal screens pass `modal` for a grabber-style close button; `tabs` leaves room for the system tab bar.
 */
export function ScreenFrame({
  title,
  subtitle,
  back = true,
  modal,
  right,
  children,
  refreshing,
  onRefresh,
  keyboard,
  scroll = true,
  gap = space.md,
  footer,
}: {
  title: string;
  subtitle?: string;
  back?: boolean;
  modal?: boolean;
  right?: ReactNode;
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  keyboard?: boolean;
  scroll?: boolean;
  gap?: number;
  footer?: ReactNode;
}) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const body = scroll ? (
    <ScrollView
      contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: insets.bottom + (footer ? 110 : 40), gap }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={t.accent} /> : undefined}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={{ flex: 1, paddingHorizontal: space.lg, gap }}>{children}</View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: modal ? 14 : insets.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingTop: 6, paddingBottom: space.md, gap: 10 }}>
        {back || modal ? (
          <Pressable onPress={() => router.back()} hitSlop={12} accessibilityLabel={modal ? 'Close' : 'Back'} style={{ width: z(38), height: z(38), borderRadius: z(19), backgroundColor: t.surface, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={modal ? 'close' : 'chevron-back'} size={22} color={t.text} />
          </Pressable>
        ) : null}
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={[type.h1, { color: t.text, fontSize: z(23) }]}>{title}</Text>
          {subtitle ? <Text numberOfLines={1} style={[type.small, { color: t.textDim }]}>{subtitle}</Text> : null}
        </View>
        {right}
      </View>
      {keyboard ? (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          {body}
        </KeyboardAvoidingView>
      ) : (
        <View style={{ flex: 1 }}>{body}</View>
      )}
      {footer ? <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: space.lg, paddingBottom: insets.bottom + space.md, backgroundColor: t.bg, gap: 8 }}>{footer}</View> : null}
    </View>
  );
}

export function HeaderButton({ icon, onPress, label }: { icon: keyof typeof Ionicons.glyphMap; onPress(): void; label: string }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} hitSlop={10} style={{ width: z(38), height: z(38), borderRadius: z(19), backgroundColor: t.surface, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={20} color={t.text} />
    </Pressable>
  );
}
