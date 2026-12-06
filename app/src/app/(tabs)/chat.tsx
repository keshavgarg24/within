import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Screen, IconButton } from '@/components/Screen';
import { Empty } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { realtime } from '@/lib/realtime';
import { useAuth } from '@/store/auth';
import { usePeople } from '@/store/people';
import { radius, type, useTheme } from '@/theme';
import type { Room } from '@/types';

export default function ChatList() {
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const rooms = useQuery(() => api.get<Room[]>('/v1/rooms'), []);
  const people = usePeople();

  useEffect(() => {
    people.load();
    const offs = [realtime.on('msg', () => rooms.refetch()), realtime.on('read', () => rooms.refetch()), realtime.on('room', () => rooms.refetch()), realtime.on('open', () => rooms.refetch())];
    return () => offs.forEach((f) => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const label = (r: Room) => {
    if (r.kind !== 'dm') return r.name || 'Group';
    const other = r.members.find((id) => id !== me.id);
    return other ? people.name(other) : 'Chat';
  };
  const avatarOf = (r: Room) => (r.kind === 'dm' ? people.byId[r.members.find((id) => id !== me.id) ?? '']?.avatar_key : null);

  const preview = (r: Room) => {
    const m = r.last_message;
    if (!m) return 'No messages yet';
    const mine = m.sender_id === me.id ? 'You: ' : r.kind !== 'dm' ? `${people.name(m.sender_id).split(' ')[0]}: ` : '';
    const body = m.kind === 'snap' ? 'Snap' : m.kind === 'image' ? 'Photo' : m.kind === 'voice' ? 'Voice message' : m.body;
    return mine + body;
  };

  return (
    <Screen title="Chat" tabs refreshing={rooms.loading} onRefresh={rooms.refetch} right={<IconButton icon="create-outline" label="New chat" onPress={() => router.push('/new-chat')} />}>
      {rooms.data?.length === 0 ? <Empty icon="chatbubbles" title="No chats yet" body="Start a conversation with someone in your circles." /> : null}
      {rooms.data?.map((r) => (
        <Pressable
          key={r.id}
          onPress={() => router.push(`/chat/${r.id}`)}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.lg, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, opacity: pressed ? 0.85 : 1 })}
        >
          {r.kind === 'dm' ? (
            <Avatar name={label(r)} avatarKey={avatarOf(r)} size={50} />
          ) : (
            <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={r.kind === 'circle' ? 'home' : 'people'} size={24} color={t.accent} />
            </View>
          )}
          <View style={{ flex: 1, gap: 2 }}>
            <Text numberOfLines={1} style={[type.h2, { color: t.text }]}>{label(r)}</Text>
            <Text numberOfLines={1} style={[type.small, { color: r.unread ? t.text : t.textDim, fontWeight: r.unread ? '700' : '500' }]}>{preview(r)}</Text>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 6 }}>
            {r.last_message ? <Text style={[type.tiny, { color: t.textDim }]}>{ago(r.last_message.created_at)}</Text> : null}
            {r.unread ? (
              <View style={{ minWidth: 22, height: 22, borderRadius: 11, backgroundColor: t.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
                <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>{r.unread > 99 ? '99+' : r.unread}</Text>
              </View>
            ) : null}
          </View>
        </Pressable>
      ))}
    </Screen>
  );
}
