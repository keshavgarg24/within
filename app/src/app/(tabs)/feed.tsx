import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { FlatList, Pressable, ScrollView, Text, View } from 'react-native';
import { useState } from 'react';
import { Avatar } from '@/components/Avatar';
import { PostCard } from '@/components/social/PostCard';
import { Screen, IconButton } from '@/components/Screen';
import { Empty } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api, uploadMedia } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { useToasts } from '@/store/toasts';
import { space, TAB_BAR_SPACE, type, useTheme, BRAND } from '@/theme';
import type { Post, StoryGroup } from '@/types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Header } from '@/components/Screen';
import { RefreshControl } from 'react-native';

export default function Feed() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.me)!;
  const stories = useQuery(() => api.get<StoryGroup[]>('/v1/stories'), []);
  const posts = useQuery(() => api.get<Post[]>('/v1/feed'), []);

  const addStory = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    const key = await uploadMedia(a.uri, a.mimeType ?? 'image/jpeg', 'story');
    await api.post('/v1/stories', { media_key: key });
    useToasts.getState().push({ title: 'Story posted', body: 'Visible for 24 hours.', icon: 'sparkles' });
    stories.refetch();
  };

  const [done, setDone] = useState(false);
  const loadMore = async () => {
    const last = posts.data?.[posts.data.length - 1];
    if (done || !last) return;
    const older = await api.get<Post[]>(`/v1/feed?before=${last.id}`).catch(() => null);
    if (!older) return;
    if (!older.length) return setDone(true);
    posts.setData((cur) => [...(cur ?? []), ...older.filter((p) => !cur?.some((x) => x.id === p.id))]);
  };
  const change = (id: number, next: Post | null) => posts.setData((cur) => (next ? cur?.map((x) => (x.id === id ? next : x)) : cur?.filter((x) => x.id !== id)));

  const mine = stories.data?.find((g) => g.user.id === me.id);
  const others = stories.data?.filter((g) => g.user.id !== me.id) ?? [];

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top }}>
      <Header
        title="Feed"
        right={
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <IconButton icon="add" label="New post" onPress={() => router.push('/compose')} />
            <Pressable onPress={() => router.push(`/profile/${me.id}`)} accessibilityRole="button" accessibilityLabel="Your profile">
              <Avatar name={me.display_name} avatarKey={me.avatar_key} size={38} />
            </Pressable>
          </View>
        }
      />
      <FlatList
        data={posts.data ?? []}
        keyExtractor={(p) => String(p.id)}
        contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE + 24, gap: 24 }}
        refreshControl={<RefreshControl refreshing={posts.loading} onRefresh={() => { posts.refetch(); stories.refetch(); }} tintColor={t.accent} />}
        ListHeaderComponent={
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.lg, gap: 14, paddingBottom: space.sm }}>
            <Pressable onPress={mine ? () => router.push(`/story?uid=${me.id}`) : addStory} onLongPress={addStory} style={{ alignItems: 'center', gap: 6, width: 68 }}>
              <View>
                <Avatar name={me.display_name} avatarKey={me.avatar_key} size={62} ring={mine ? t.accent : undefined} />
                <View style={{ position: 'absolute', right: -2, bottom: -2, width: 24, height: 24, borderRadius: 12, backgroundColor: BRAND, borderWidth: 2, borderColor: t.bg, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="add" size={16} color="#fff" />
                </View>
              </View>
              <Text style={[type.tiny, { color: t.textDim }]}>Your story</Text>
            </Pressable>
            {others.map((g) => (
              <Pressable key={g.user.id} onPress={() => router.push(`/story?uid=${g.user.id}`)} style={{ alignItems: 'center', gap: 6, width: 68 }}>
                <Avatar name={g.user.display_name} avatarKey={g.user.avatar_key} size={62} ring={g.has_unseen ? t.accent : t.border} />
                <Text numberOfLines={1} style={[type.tiny, { color: t.textDim }]}>{g.user.display_name.split(' ')[0]}</Text>
              </Pressable>
            ))}
          </ScrollView>
        }
        ListEmptyComponent={posts.loading ? undefined : <Empty art="feed" title="Nothing here yet" body="Share a photo with your people to start the feed." />}
        renderItem={({ item: p }) => <PostCard post={p} onChange={(next) => change(p.id, next)} />}
        onEndReached={loadMore}
        onEndReachedThreshold={0.4}
      />
    </View>
  );
}
