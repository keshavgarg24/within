import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Text } from 'react-native';
import { ChatAvatar } from '@/components/chat/ChatAvatar';
import { sortRooms } from '@/components/chat/ChatList';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, SearchField } from '@/components/ui';
import { api } from '@/lib/api';
import { syncChats, useChats } from '@/lib/chat/store';
import { roomTitle } from '@/lib/chat/text';
import { useTheme } from '@/theme';

export default function Forward() {
  const { ids } = useLocalSearchParams<{ ids: string }>();
  const t = useTheme();
  const router = useRouter();
  const me = useChats((s) => s.me);
  const rooms = useChats((s) => s.rooms);
  const last = useChats((s) => s.last);
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const list = sortRooms(Object.values(rooms).filter((r) => !r.mine.hidden && roomTitle(r, me).toLowerCase().includes(q.trim().toLowerCase())), last);

  const send = async () => {
    setBusy(true);
    try {
      await api.post('/v1/messages/forward', { message_ids: ids.split(',').map(Number), room_ids: picked });
      syncChats().catch(() => {});
      router.back();
    } catch (e) {
      Alert.alert('Could not forward', e instanceof Error ? e.message : '');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenFrame title="Forward to" modal footer={<Button title={`Send (${picked.length})`} variant="accent" onPress={send} loading={busy} disabled={!picked.length} />}>
      <SearchField value={q} onChangeText={setQ} placeholder="Search chats" />
      {list.map((r) => {
        const on = picked.includes(r.id);
        return (
          <Pressable key={r.id} onPress={() => setPicked(on ? picked.filter((x) => x !== r.id) : [...picked, r.id].slice(0, 10))} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 }}>
            <ChatAvatar room={r} me={me} size={44} />
            <Text style={{ flex: 1, color: t.text, fontSize: 16 }}>{roomTitle(r, me)}</Text>
            <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={on ? t.accent : t.textDim} />
          </Pressable>
        );
      })}
    </ScreenFrame>
  );
}
