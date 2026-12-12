import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { setRoomPrefs, useChats } from '@/lib/chat/store';
import { usePrivacy } from '@/lib/privacy/store';
import { previewText, roomTitle, tickFor } from '@/lib/chat/text';
import type { ChatMessage, ChatRoom } from '@/lib/chat/types';
import { clock } from '@/lib/format';
import { useTheme, z } from '@/theme';
import { Ticks } from './Bubble';
import { ChatAvatar } from './ChatAvatar';
import { Sheet, type SheetItem } from './Sheet';
import { BIOMETRY } from '@/lib/biometry';

const when = (iso: string) => {
  const d = new Date(iso);
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return clock(iso);
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString([], days < 7 ? { weekday: 'short' } : { day: '2-digit', month: '2-digit', year: '2-digit' });
};

export const sortRooms = (rooms: ChatRoom[], last: Record<string, ChatMessage | undefined>) =>
  [...rooms].sort((a, b) => Number(b.mine.pinned) - Number(a.mine.pinned) || (last[b.id]?.created_at ?? b.created_at).localeCompare(last[a.id]?.created_at ?? a.created_at));

export function ChatRow({ room, onPress, onLongPress }: { room: ChatRoom; onPress(): void; onLongPress(): void }) {
  const t = useTheme();
  const me = useChats((s) => s.me);
  const last = useChats((s) => s.last[room.id]);
  const activity = useChats((s) => s.activity[room.id]);
  const typing = Object.entries(activity ?? {})[0];
  const unread = room.unread > 0 || room.mine.marked_unread;
  const lockedMessage = usePrivacy((s) => !!last?.id && s.lockedMessages.includes(last.id));
  const muted = !!room.mine.muted_until && Date.parse(room.mine.muted_until) > Date.now();

  let preview = 'Say hello';
  if (last) {
    const who = last.sender_id === me || last.kind === 'system' || room.kind === 'dm' ? '' : `${room.members.find((m) => m.id === last.sender_id)?.name.split(' ')[0] ?? ''}: `;
    preview = who + previewText(last);
  }
  // how much a chat shows in the list is the person's choice, separately from locking it
  if (lockedMessage) preview = 'Locked message';
  if (room.mine.preview === 'none') preview = 'Message hidden';
  else if (room.mine.preview === 'name' && last) preview = 'New message';

  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={500} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 9, backgroundColor: pressed ? t.surfaceAlt : 'transparent' })}>
      <ChatAvatar room={room} me={me} size={z(50)} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Text numberOfLines={1} style={{ flex: 1, color: t.text, fontSize: z(17), fontWeight: unread ? '700' : '600' }}>{roomTitle(room, me)}</Text>
          {room.call_id ? <Ionicons name="call" size={14} color={t.success} /> : null}
          {last ? <Text style={{ color: unread ? t.accent : t.textDim, fontSize: 12 }}>{when(last.created_at)}</Text> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          {last && last.sender_id === me && !typing && !['system', 'call'].includes(last.kind) && room.mine.preview === 'full' ? <Ticks tick={tickFor(last, room, me)} dim={t.textDim} /> : null}
          <Text numberOfLines={1} style={{ flex: 1, color: typing ? t.accent : unread ? t.text : t.textDim, fontSize: z(15) }}>
            {typing ? (typing[1].kind === 'recording' ? 'recording audio…' : 'typing…') : preview}
          </Text>
          {room.mine.locked ? <Ionicons name="lock-closed" size={13} color={t.textDim} /> : null}
          {muted ? <Ionicons name="notifications-off" size={13} color={t.textDim} /> : null}
          {room.mine.pinned ? <Ionicons name="pin" size={13} color={t.textDim} /> : null}
          {room.mentioned ? <Text style={{ color: t.accent, fontWeight: '800' }}>@</Text> : null}
          {unread ? (
            <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: muted ? t.textDim : t.primary, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>{room.unread > 99 ? '99+' : room.unread || ' '}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

/** Rows plus the long-press menu that organises them; used by the main list and the archived and hidden folders. */
export function ChatList({ rooms }: { rooms: ChatRoom[] }) {
  const router = useRouter();
  const me = useChats((s) => s.me);
  const all = useChats((s) => s.rooms);
  const [menu, setMenu] = useState<{ id: string; page: 'main' | 'mute' | 'preview' | 'folder' } | null>(null);
  const room = menu ? all[menu.id] : undefined;
  const set = (id: string, p: Parameters<typeof setRoomPrefs>[1]) => void setRoomPrefs(id, p).catch((e) => Alert.alert('Could not save', e.message));
  const page = (p: 'mute' | 'preview' | 'folder') => setTimeout(() => setMenu({ id: room!.id, page: p }), 20);

  const items = (): SheetItem[] => {
    if (!room || !menu) return [];
    const r = room.mine;
    if (menu.page === 'mute') {
      return [['8 hours', 480], ['1 week', 10_080], ['Always', -1], ['Unmute', 0]].map(([label, m]) => ({ label: String(label), onPress: () => set(room.id, { mute_minutes: Number(m) }) }));
    }
    if (menu.page === 'preview') {
      return ([['full', 'Name and message'], ['name', 'Name only'], ['none', 'Nothing']] as const).map(([preview, label]) => ({ label, selected: r.preview === preview, onPress: () => set(room.id, { preview }) }));
    }
    if (menu.page === 'folder') {
      const folders = [...new Set(['Family', 'Friends', 'Work', ...Object.values(all).map((x) => x.mine.look.folder).filter(Boolean)])] as string[];
      return [
        ...folders.map((folder) => ({ label: folder, selected: r.look.folder === folder, onPress: () => set(room.id, { look: { ...r.look, folder } }) })),
        { label: 'No folder', onPress: () => set(room.id, { look: { ...r.look, folder: undefined } }) },
      ];
    }
    return [
      { label: r.pinned ? 'Unpin' : 'Pin to top', icon: 'pin-outline', onPress: () => set(room.id, { pinned: !r.pinned }) },
      { label: 'Mute', icon: 'notifications-off-outline', onPress: () => page('mute') },
      { label: room.unread || r.marked_unread ? 'Mark as read' : 'Mark as unread', icon: 'mail-unread-outline', onPress: () => set(room.id, { marked_unread: !(room.unread || r.marked_unread) }) },
      { label: r.archived ? 'Unarchive' : 'Archive', icon: 'archive-outline', onPress: () => set(room.id, { archived: !r.archived }) },
      { label: r.locked ? 'Remove lock' : `Lock with ${BIOMETRY} or passcode`, icon: r.locked ? 'lock-open-outline' : 'lock-closed-outline', onPress: () => set(room.id, { locked: !r.locked }) },
      { label: r.hidden ? 'Unhide' : 'Hide in the secret folder', icon: 'eye-off-outline', onPress: () => (r.hidden ? set(room.id, { hidden: false }) : Alert.alert('Hide this chat?', 'It leaves the chat list, and new messages will not show there either. Open it any time from Hidden chats.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Hide', onPress: () => set(room.id, { hidden: true }) }])) },
      { label: 'What the list shows', icon: 'chatbox-ellipses-outline', onPress: () => page('preview') },
      { label: 'Add to folder', icon: 'folder-outline', onPress: () => page('folder') },
      { label: 'Clear messages', icon: 'trash-outline', danger: true, onPress: () => Alert.alert('Clear this chat?', 'Messages are removed for you only.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Clear', style: 'destructive', onPress: () => set(room.id, { clear: true }) }]) },
    ];
  };

  return (
    <>
      {rooms.map((r) => (
        <ChatRow key={r.id} room={r} onPress={() => router.push(`/chat/${r.id}`)} onLongPress={() => setMenu({ id: r.id, page: 'main' })} />
      ))}
      <Sheet visible={!!menu} onClose={() => setMenu(null)} title={room ? roomTitle(room, me) : undefined} items={items()} />
    </>
  );
}
