import { Ionicons } from '@expo/vector-icons';
import { View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { roomTitle } from '@/lib/chat/text';
import type { ChatRoom } from '@/lib/chat/types';
import { useTheme } from '@/theme';

export function ChatAvatar({ room, me, size = 52 }: { room: ChatRoom; me: string; size?: number }) {
  const t = useTheme();
  if (room.kind === 'dm') {
    const other = room.members.find((m) => m.id !== me);
    return <Avatar name={roomTitle(room, me)} avatarKey={other?.avatar_key} size={size} />;
  }
  if (room.avatar_key) return <Avatar name={room.name} avatarKey={room.avatar_key} size={size} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={room.kind === 'circle' ? 'home' : 'people'} size={size * 0.46} color={t.accent} />
    </View>
  );
}
