import { Ionicons } from '@expo/vector-icons';
import { Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, type, useTheme } from '@/theme';

const QUICK = ['❤️', '😂', '😮', '😢', '🙏', '👍'];

export type MenuAction = { id: string; label: string; icon: keyof typeof Ionicons.glyphMap; danger?: boolean };

/** Long-press menu for a message: quick reactions on top, then what you can do with it. */
export function MessageMenu({ visible, actions, onReact, onAction, onClose }: { visible: boolean; actions: MenuAction[]; onReact(e: string): void; onAction(id: string): void; onClose(): void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'flex-end' }} onPress={onClose} accessibilityLabel="Close menu">
        <Pressable style={{ margin: 10, marginBottom: insets.bottom + 10, gap: 10 }} onPress={() => {}}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', backgroundColor: t.surface, borderRadius: 30, paddingHorizontal: 14, paddingVertical: 10 }}>
            {QUICK.map((e) => (
              <Pressable key={e} onPress={() => onReact(e)} hitSlop={6} accessibilityLabel={`React ${e}`}>
                <Text style={{ fontSize: 30 }}>{e}</Text>
              </Pressable>
            ))}
          </View>
          <View style={{ backgroundColor: t.surface, borderRadius: radius.lg, overflow: 'hidden' }}>
            {actions.map((a, i) => (
              <Pressable key={a.id} onPress={() => onAction(a.id)} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderTopWidth: i ? 1 : 0, borderTopColor: t.border, opacity: pressed ? 0.7 : 1 })}>
                <Ionicons name={a.icon} size={22} color={a.danger ? t.danger : t.text} />
                <Text style={[type.body, { color: a.danger ? t.danger : t.text, fontWeight: '600' }]}>{a.label}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
