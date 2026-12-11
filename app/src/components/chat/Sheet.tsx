import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, type, useTheme } from '@/theme';

export type SheetItem = { label: string; icon?: keyof typeof Ionicons.glyphMap; danger?: boolean; selected?: boolean; detail?: string; onPress(): void };

/** A bottom sheet of choices that looks and behaves the same on iOS and Android. */
export function Sheet({ visible, onClose, title, items, children }: { visible: boolean; onClose(): void; title?: string; items?: SheetItem[]; children?: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Pressable style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'flex-end' }} onPress={onClose} accessibilityLabel="Close">
        <Pressable onPress={() => {}} style={{ backgroundColor: t.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, maxHeight: '85%', paddingBottom: insets.bottom + 8 }}>
          <View style={{ alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: t.border, marginVertical: 8 }} />
          {title ? <Text style={[type.h2, { color: t.text, paddingHorizontal: 18, paddingBottom: 8 }]}>{title}</Text> : null}
          <ScrollView keyboardShouldPersistTaps="handled">
            {children}
            {items?.map((i, n) => (
              <Pressable key={`${n}:${i.label}`} onPress={() => {
                onClose();
                // iOS cannot present a picker or a second sheet while this one is still going away
                if (Platform.OS === 'ios') setTimeout(i.onPress, 350);
                else i.onPress();
              }} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, paddingVertical: 14, opacity: pressed ? 0.6 : 1 })}>
                {i.icon ? <Ionicons name={i.icon} size={21} color={i.danger ? t.danger : t.text} /> : null}
                <View style={{ flex: 1 }}>
                  <Text style={[type.body, { color: i.danger ? t.danger : t.text }]}>{i.label}</Text>
                  {i.detail ? <Text style={[type.tiny, { color: t.textDim, fontWeight: '400' }]}>{i.detail}</Text> : null}
                </View>
                {i.selected ? <Ionicons name="checkmark" size={20} color={t.accent} /> : null}
              </Pressable>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}
