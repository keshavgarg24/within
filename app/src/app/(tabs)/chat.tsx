import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { ChatList, sortRooms } from '@/components/chat/ChatList';
import { Sheet } from '@/components/chat/Sheet';
import { Empty, ListSkeleton, SearchField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { searchMessages } from '@/lib/chat/db';
import { matchesSecretCode, unlock } from '@/lib/chat/lock';
import { syncChats, useChats } from '@/lib/chat/store';
import { previewText, roomTitle } from '@/lib/chat/text';
import { usePrivacy } from '@/lib/privacy/store';
import type { ChatMessage } from '@/lib/chat/types';
import { mayShow, useDecoy } from '@/lib/decoy';
import { useFlag } from '@/store/flags';
import { useAuth } from '@/store/auth';
import { usePeople } from '@/store/people';
import { TAB_BAR_SPACE, type, useTheme } from '@/theme';
import type { StoryGroup } from '@/types';

export default function Chats() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.me)!;
  const refreshMe = useAuth((s) => s.refreshMe);
  const ready = useChats((s) => s.ready);
  const rooms = useChats((s) => s.rooms);
  const last = useChats((s) => s.last);
  const storiesOn = useFlag('stories');
  const stories = useQuery(() => (storiesOn ? api.get<StoryGroup[]>('/v1/stories') : Promise.resolve([] as StoryGroup[])), [storiesOn]);
  const people = usePeople();
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<ChatMessage[]>([]);
  const [filter, setFilter] = useState('All');
  const [note, setNote] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [pulling, setPulling] = useState(false);

  useFocusEffect(useCallback(() => { people.load(); syncChats().catch(() => {}); }, []));

  const decoy = useDecoy((s) => (s.active ? s.rooms : null));
  const all = useMemo(() => sortRooms(Object.values(rooms).filter((r) => !decoy || decoy.includes(r.id)), last), [rooms, last, decoy]);
  const visible = all.filter((r) => !r.mine.hidden && !r.mine.archived);
  const folders = [...new Set(visible.map((r) => r.mine.look.folder).filter(Boolean))] as string[];
  const term = search.trim().toLowerCase();
  const shown = term
    ? all.filter((r) => !r.mine.hidden && roomTitle(r, me.id).toLowerCase().includes(term))
    : visible.filter((r) => (filter === 'Unread' ? r.unread || r.mine.marked_unread : filter === 'Groups' ? r.kind !== 'dm' : filter === 'All' ? true : r.mine.look.folder === filter));
  const unreadCount = visible.filter((r) => r.unread || r.mine.marked_unread).length;
  const archived = all.filter((r) => r.mine.archived && !r.mine.hidden);

  const openHidden = async () => {
    if (await unlock('hidden', 'Open hidden chats')) router.push('/chat/folder?kind=hidden');
  };

  const onSearch = async (v: string) => {
    setSearch(v);
    if (!decoy && (await matchesSecretCode(v))) {
      setSearch('');
      setFound([]);
      return router.push('/chat/folder?kind=hidden');
    }
    if (v.trim().length < 2) return setFound([]);
    const hits = await searchMessages(v).catch(() => []);
    const locked = usePrivacy.getState().lockedMessages;
    setFound(hits.filter((m) => rooms[m.room_id] && mayShow(m.room_id) && !rooms[m.room_id]!.mine.hidden && !rooms[m.room_id]!.mine.locked && !locked.includes(m.id)));
  };

  const saveNote = async () => {
    if (note !== null) await api.patch('/v1/me', { status: note, status_minutes: 24 * 60 }).then(refreshMe).catch(() => {});
    setNote(null);
  };

  const bubble = (key: string, name: string, avatarKey: string | null, text: string | undefined, onPress: () => void, ring?: boolean) => (
    <Pressable key={key} onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ width: 72, alignItems: 'center', gap: 4, opacity: pressed ? 0.7 : 1 })}>
      <Avatar name={name} avatarKey={avatarKey} size={54} ring={ring ? t.accent : undefined} />
      <Text numberOfLines={1} style={[type.tiny, { color: t.text }]}>{name.split(' ')[0]}</Text>
      {text ? <Text numberOfLines={1} style={{ color: t.textDim, fontSize: 10 }}>{text}</Text> : null}
    </Pressable>
  );

  const header = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void) => (
    <Pressable onPress={onPress} hitSlop={8} accessibilityLabel={label} style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Ionicons name={icon} size={20} color={t.text} />
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 8 }}>
        <Pressable onLongPress={openHidden} delayLongPress={600} style={{ flex: 1 }}>
          <Text style={[type.title, { color: t.text }]}>Chats</Text>
        </Pressable>
        {header('call-outline', 'Calls', () => router.push('/calls'))}
        {header('ellipsis-horizontal', 'More', () => setMenu(true))}
        {header('create-outline', 'New chat', () => router.push('/new-chat'))}
      </View>
      <ScrollView
        contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={async () => { setPulling(true); await syncChats().catch(() => {}); stories.refetch(); setPulling(false); }} tintColor={t.accent} />}
      >
        <View style={{ marginHorizontal: 16 }}>
          <SearchField value={search} onChangeText={onSearch} placeholder="Search chats and messages" />
        </View>
        {note !== null ? (
          <TextInput autoFocus value={note} onChangeText={setNote} onSubmitEditing={saveNote} onBlur={saveNote} maxLength={80} placeholder="Share a note for 24 hours…" placeholderTextColor={t.textDim} returnKeyType="done" style={{ marginHorizontal: 16, marginTop: 10, color: t.text, fontSize: 16, borderBottomWidth: 1, borderColor: t.accent, paddingVertical: 8 }} />
        ) : null}
        {!term ? (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: 10, gap: 6, alignItems: 'flex-start' }}>
              {bubble('me', 'Your note', me.avatar_key, me.status || 'Add a note', () => setNote(me.status))}
              {Object.values(people.byId).filter((p) => p.id !== me.id).map((p) => {
                const hasStory = stories.data?.some((g) => g.user.id === p.id && g.has_unseen);
                return bubble(p.id, p.display_name, p.avatar_key, p.status, async () => {
                  if (hasStory) return router.push(`/story?uid=${p.id}`);
                  const r = await api.post<{ id: string }>('/v1/rooms', { kind: 'dm', user_ids: [p.id] });
                  await syncChats().catch(() => {});
                  router.push(`/chat/${r.id}`);
                }, hasStory);
              })}
            </ScrollView>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8, alignItems: 'center' }}>
              {['All', 'Unread', 'Groups', ...folders].map((f) => (
                <Pressable key={f} onPress={() => setFilter(f)} accessibilityRole="button" accessibilityState={{ selected: filter === f }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 15, height: 34, borderRadius: 17, backgroundColor: filter === f ? t.accent : t.surface, borderWidth: filter === f ? 0 : 1, borderColor: t.border }}>
                  <Text style={{ color: filter === f ? '#fff' : t.text, fontSize: 13.5, fontWeight: '700' }}>{f}</Text>
                  {f === 'Unread' && unreadCount > 0 ? (
                    <View style={{ minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: filter === f ? '#ffffff33' : t.accent, alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
                    </View>
                  ) : null}
                </Pressable>
              ))}
            </ScrollView>
          </>
        ) : null}
        {archived.length && !term && filter === 'All' ? (
          <Pressable onPress={() => router.push('/chat/folder?kind=archived')} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 30, paddingVertical: 12 }}>
            <Ionicons name="archive-outline" size={20} color={t.textDim} />
            <Text style={{ flex: 1, color: t.text, fontSize: 16, fontWeight: '600' }}>Archived</Text>
            <Text style={{ color: t.textDim }}>{archived.length}</Text>
          </Pressable>
        ) : null}
        {!ready ? <View style={{ paddingHorizontal: 16 }}><ListSkeleton rows={4} /></View> : null}
        {ready && !shown.length && !found.length ? (
          <Empty art="chat" title={term ? 'Nothing found' : 'No chats yet'} body={term ? 'Try another word.' : 'Start a conversation with someone in your spaces.'} action={term ? undefined : 'New chat'} onAction={() => router.push('/new-chat')} />
        ) : null}
        <ChatList rooms={shown} />
        {found.length ? <Text style={[type.small, { color: t.textDim, marginHorizontal: 16, marginTop: 14 }]}>Messages</Text> : null}
        {found.map((m) => (
          <Pressable key={m.client_id ?? m.id} onPress={() => router.push(`/chat/${m.room_id}?at=${m.id}`)} style={{ paddingHorizontal: 16, paddingVertical: 9 }}>
            <Text style={{ color: t.textDim, fontSize: 12 }}>{roomTitle(rooms[m.room_id]!, me.id)}</Text>
            <Text numberOfLines={2} style={{ color: t.text }}>{previewText(m)}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <Sheet
        visible={menu}
        onClose={() => setMenu(false)}
        items={[
          { label: 'Starred messages', icon: 'star-outline', onPress: () => router.push('/chat/folder?kind=starred') },
          { label: 'Scheduled messages', icon: 'time-outline', onPress: () => router.push('/chat/folder?kind=scheduled') },
          { label: 'Broadcast lists', icon: 'megaphone-outline', onPress: () => router.push('/chat/broadcasts') },
          { label: 'Hidden chats', icon: 'eye-off-outline', onPress: () => void openHidden() },
          { label: 'Privacy centre', icon: 'shield-checkmark-outline', onPress: () => router.push('/settings/privacy-center') },
        ]}
      />
    </View>
  );
}
