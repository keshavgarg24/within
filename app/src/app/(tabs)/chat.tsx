import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { Empty } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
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
  const stories = useQuery(() => api.get<StoryGroup[]>('/v1/stories'), []);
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

  // Notes: everyone's short status, mine first (tap to change it).
  const saveNote = async () => {
    if (note !== null) await api.patch('/v1/me', { status: note }).then(refreshMe).catch(() => {});
    setNote(null);
  };
  const notes = Object.values(people.byId).filter((p) => p.id !== me.id) as (typeof me)[];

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
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 16 }}>
        <Text style={[type.title, { color: t.text, flex: 1 }]}>{me.username}</Text>
        <Pressable onPress={() => router.push('/new-chat')} hitSlop={12} accessibilityLabel="New chat">
          <Ionicons name="create-outline" size={28} color={t.text} />
        </Pressable>
      </View>
      <ScrollView
        contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE }}
        refreshControl={<RefreshControl refreshing={rooms.loading} onRefresh={rooms.refetch} tintColor={t.accent} />}
      >
        <View style={{ marginHorizontal: 16, height: 46, borderRadius: 23, backgroundColor: t.surfaceAlt, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 8 }}>
          <Ionicons name="search" size={18} color={t.textDim} />
          <TextInput value={search} onChangeText={setSearch} placeholder="Search" placeholderTextColor={t.textDim} style={{ flex: 1, color: t.text, fontSize: 16 }} />
        </View>

        {note !== null ? (
          <TextInput autoFocus value={note} onChangeText={setNote} onSubmitEditing={saveNote} onBlur={saveNote} maxLength={80} placeholder="Share a note…" placeholderTextColor={t.textDim} returnKeyType="done" style={{ margin: 16, marginBottom: 0, color: t.text, fontSize: 16, borderBottomWidth: 1, borderColor: t.accent, paddingVertical: 8 }} />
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
        {shown?.length === 0 ? <Empty icon="chatbubbles" title="No chats yet" body="Start a conversation with someone in your circles." /> : null}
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
              <Text numberOfLines={1} style={[type.body, { color: t.text, fontWeight: r.unread ? '800' : '500' }]}>{label(r)}</Text>
              <Text numberOfLines={1} style={[type.small, { color: r.unread ? t.text : t.textDim, fontWeight: r.unread ? '700' : '400' }]}>
                {preview(r)}{r.last_message ? ` · ${ago(r.last_message.created_at)}` : ''}
              </Text>
            </View>
            {r.unread ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.accent }} /> : null}
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
