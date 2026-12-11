import { useDecoy } from '@/lib/decoy';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Alert, Pressable, Text, View } from 'react-native';
import { ChatAvatar } from '@/components/chat/ChatAvatar';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Empty, ListSkeleton } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { startCall } from '@/lib/call/engine';
import { useChats } from '@/lib/chat/store';
import { clockTime, roomTitle } from '@/lib/chat/text';
import { clock, dayLabel } from '@/lib/format';
import { useTheme } from '@/theme';

type Entry = { id: string; room_id: string; mode: 'call' | 'voiceroom' | 'broadcast'; created_by: string; created_at: string; seconds: number | null; my_state: string };

export default function CallHistory() {
  const covered = useDecoy((x) => x.active);
  const t = useTheme();
  const router = useRouter();
  const me = useChats((s) => s.me);
  const rooms = useChats((s) => s.rooms);
  const q = useQuery(() => api.get<Entry[]>('/v1/calls'), []);
  const call = (roomId: string) => startCall(roomId).then(() => router.push('/call')).catch((e) => Alert.alert('Could not call', e.message));

  if (covered) return <ScreenFrame title="Calls"><Empty art="chat" title="No calls yet" body="Open a chat and tap the phone to start one." /></ScreenFrame>;
  return (
    <ScreenFrame title="Calls" onRefresh={q.refetch}>
      {q.loading && !q.data ? <ListSkeleton rows={4} /> : null}
      {q.data?.length === 0 ? <Empty art="chat" title="No calls yet" body="Open a chat and tap the phone to start one." /> : null}
      {(q.data ?? []).map((c) => {
        const room = rooms[c.room_id];
        if (!room || room.mine.hidden) return null;
        const outgoing = c.created_by === me;
        const missed = !outgoing && c.my_state === 'missed';
        return (
          <Pressable key={c.id} onPress={() => router.push(`/chat/${c.room_id}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <ChatAvatar room={room} me={me} size={46} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: missed ? t.danger : t.text, fontSize: 16, fontWeight: '600' }}>{roomTitle(room, me)}</Text>
              <Text style={{ color: t.textDim, fontSize: 13 }}>
                <Ionicons name={outgoing ? 'arrow-up' : 'arrow-down'} size={12} color={missed ? t.danger : t.success} /> {dayLabel(new Date(c.created_at))} {clock(c.created_at)}
                {c.seconds ? ` · ${clockTime(c.seconds)}` : missed ? ' · missed' : ''}
              </Text>
            </View>
            <Pressable onPress={() => call(c.room_id)} hitSlop={10} accessibilityLabel="Call back">
              <Ionicons name="call-outline" size={23} color={t.accent} />
            </Pressable>
          </Pressable>
        );
      })}
    </ScreenFrame>
  );
}
