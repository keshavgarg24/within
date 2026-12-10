import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { usePeople } from '@/store/people';
import { BRAND, useTheme } from '@/theme';
import { Sheet } from './Sheet';

/** Pick several of the people you know. */
export function PeopleSheet({ visible, title, selected, exclude, onClose, onDone }: { visible: boolean; title: string; selected?: string[]; exclude?: string[]; onClose(): void; onDone(ids: string[]): void }) {
  const t = useTheme();
  const people = usePeople();
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    if (visible) {
      people.load();
      setPicked(selected ?? []);
    }
  }, [visible]);
  const list = Object.values(people.byId).filter((p) => !exclude?.includes(p.id)).sort((a, b) => a.display_name.localeCompare(b.display_name));
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      {list.map((p) => {
        const on = picked.includes(p.id);
        return (
          <Pressable key={p.id} onPress={() => setPicked(on ? picked.filter((x) => x !== p.id) : [...picked, p.id])} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, paddingVertical: 8 }}>
            <Avatar name={p.display_name} avatarKey={p.avatar_key} size={40} />
            <Text style={{ flex: 1, color: t.text, fontSize: 16 }}>{p.display_name}</Text>
            <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={23} color={on ? t.accent : t.textDim} />
          </Pressable>
        );
      })}
      {!list.length ? <Text style={{ color: t.textDim, padding: 18 }}>Nobody to add yet.</Text> : null}
      <View style={{ padding: 18 }}>
        <Pressable onPress={() => { onClose(); onDone(picked); }} style={{ backgroundColor: BRAND, borderRadius: 14, alignItems: 'center', padding: 14 }}>
          <Text style={{ color: '#fff', fontWeight: '700' }}>Done ({picked.length})</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}
