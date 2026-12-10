import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { Empty, ListSkeleton, SearchField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { useFlag } from '@/store/flags';
import { ago } from '@/lib/format';
import { realtime } from '@/lib/realtime';
import { useAuth } from '@/store/auth';
import { usePeople } from '@/store/people';
import { TAB_BAR_SPACE, type, useTheme } from '@/theme';
import type { Room, StoryGroup } from '@/types';

export default function ChatList() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.me)!;
  const refreshMe = useAuth((s) => s.refreshMe);
  const rooms = useQuery(() => api.get<Room[]>('/v1/rooms'), []);
  const storiesOn = useFlag('stories');
  const stories = useQuery(() => (storiesOn ? api.get<StoryGroup[]>('/v1/stories') : Promise.resolve([] as StoryGroup[])), [storiesOn]);
  const people = usePeople();
  const [search, setSearch] = useState('');
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const offs = ['msg', 'read', 'room', 'open'].map((e) => realtime.on(e, () => void rooms.refetch()));
    return () => offs.forEach((f) => f());
  }, []);
  useFocusEffect(useCallback(() => { people.load(); rooms.refetch(); }, []));

  const other = (r: Room) => r.members.find((id) => id !== me.id) ?? '';
  const label = (r: Room) => (r.kind === 'dm' ? people.name(other(r)) : r.name || 'Group');
  const preview = (r: Room) => {
    const m = r.last_message;
    if (!m) return 'Say hello';
    const mine = m.sender_id === me.id ? 'You: ' : r.kind !== 'dm' ? `${people.name(m.sender_id).split(' ')[0]}: ` : '';
    return mine + (m.kind === 'snap' ? 'Snap' : m.kind === 'image' ? 'Photo' : m.kind === 'voice' ? 'Voice message' : m.body);
  };
  const shown = rooms.data?.filter((r) => label(r).toLowerCase().includes(search.trim().toLowerCase()));
  const notes = Object.values(people.byId).filter((p) => p.id !== me.id);

  const saveNote = async () => {
    if (note !== null) await api.patch('/v1/me', { status: note, status_minutes: 24 * 60 }).then(refreshMe).catch(() => {});
    setNote(null);
  };

  const bubble = (key: string, name: string, avatarKey: string | null, text: string | undefined, onPress: () => void, ring?: boolean) => (
    <Pressable key={key} onPress={onPress} style={{ width: 84, alignItems: 'center' }}>
      <View style={{ height: 34, justifyContent: 'flex-end', zIndex: 1, marginBottom: -8 }}>
        {text ? (
          <View style={{ backgroundColor: t.surfaceAlt, borderRadius: 14, paddingHorizontal: 8, paddingVertical: 4, maxWidth: 84 }}>
            <Text numberOfLines={2} style={{ color: t.text, fontSize: 11, textAlign: 'center' }}>{text}</Text>
          </View>
        ) : null}
      </View>
      <Avatar name={name} avatarKey={avatarKey} size={66} ring={ring ? t.accent : undefined} />
      <Text numberOfLines={1} style={[type.tiny, { color: t.textDim, marginTop: 4 }]}>{name.split(' ')[0]}</Text>
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 16, gap: 12 }}>
        <Text style={[type.title, { color: t.text, flex: 1 }]}>Chat</Text>
        <Pressable onPress={() => router.push('/new-chat')} hitSlop={12} accessibilityLabel="New chat" style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: t.surface, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="create-outline" size={22} color={t.text} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE }} showsVerticalScrollIndicator={false} refreshControl={<RefreshControl refreshing={rooms.loading && !!rooms.data} onRefresh={() => { rooms.refetch(); stories.refetch(); }} tintColor={t.accent} />}>
        <View style={{ marginHorizontal: 16 }}>
          <SearchField value={search} onChangeText={setSearch} placeholder="Search chats" />
        </View>
        {note !== null ? (
          <TextInput autoFocus value={note} onChangeText={setNote} onSubmitEditing={saveNote} onBlur={saveNote} maxLength={80} placeholder="Share a note for 24 hours…" placeholderTextColor={t.textDim} returnKeyType="done" style={{ margin: 16, marginBottom: 0, color: t.text, fontSize: 16, borderBottomWidth: 1, borderColor: t.accent, paddingVertical: 8 }} />
        ) : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ padding: 12, gap: 8 }}>
          {bubble('me', 'Your note', me.avatar_key, me.status || 'Add a note…', () => setNote(me.status))}
          {notes.map((p) => {
            const hasStory = stories.data?.some((g) => g.user.id === p.id && g.has_unseen);
            return bubble(p.id, p.display_name, p.avatar_key, p.status, async () => {
              if (hasStory) return router.push(`/story?uid=${p.id}`);
              const r = await api.post<{ id: string }>('/v1/rooms', { kind: 'dm', user_ids: [p.id] });
              router.push(`/chat/${r.id}`);
            }, hasStory);
          })}
        </ScrollView>

        <Text style={[type.h2, { color: t.text, marginHorizontal: 16, marginBottom: 6 }]}>Messages</Text>
        {rooms.loading && !rooms.data ? <View style={{ paddingHorizontal: 16 }}><ListSkeleton rows={4} /></View> : null}
        {shown?.length === 0 ? <Empty art="chat" title="No chats yet" body="Start a conversation with someone in your spaces." action="New chat" onAction={() => router.push('/new-chat')} /> : null}
        {shown?.map((r) => (
          <Pressable key={r.id} onPress={() => router.push(`/chat/${r.id}`)} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 10, opacity: pressed ? 0.7 : 1 })}>
            {r.kind === 'dm' ? (
              <Avatar name={label(r)} avatarKey={people.byId[other(r)]?.avatar_key} size={58} />
            ) : (
              <View style={{ width: 58, height: 58, borderRadius: 29, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={r.kind === 'circle' ? 'home' : 'people'} size={26} color={t.accent} />
              </View>
            )}
            <View style={{ flex: 1, gap: 3 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text numberOfLines={1} style={[type.body, { color: t.text, fontWeight: r.unread ? '800' : '600', flexShrink: 1 }]}>{label(r)}</Text>
                {r.pinned ? <Ionicons name="pin" size={13} color={t.textDim} /> : null}
                {r.muted_until ? <Ionicons name="notifications-off" size={13} color={t.textDim} /> : null}
              </View>
              <Text numberOfLines={1} style={[type.small, { color: r.unread ? t.text : t.textDim, fontWeight: r.unread ? '700' : '400' }]}>
                {preview(r)}{r.last_message ? ` · ${ago(r.last_message.created_at)}` : ''}
              </Text>
            </View>
            {r.unread ? (
              <View style={{ minWidth: 22, height: 22, borderRadius: 11, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
                <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>{r.unread > 99 ? '99+' : r.unread}</Text>
              </View>
            ) : null}
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
