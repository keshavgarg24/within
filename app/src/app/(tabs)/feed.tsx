import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { FlatList, Pressable, ScrollView, Text, View } from 'react-native';
import { Avatar, RemoteImage } from '@/components/Avatar';
import { Screen, IconButton } from '@/components/Screen';
import { Empty } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api, uploadMedia } from '@/lib/api';
import { ago } from '@/lib/format';
import { useAuth } from '@/store/auth';
import { useToasts } from '@/store/toasts';
import { radius, space, TAB_BAR_SPACE, type, useTheme, BRAND } from '@/theme';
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

  const like = async (p: Post) => {
    posts.setData((cur) => cur?.map((x) => (x.id === p.id ? { ...x, liked_by_me: !x.liked_by_me, likes: x.likes + (x.liked_by_me ? -1 : 1) } : x)));
    try {
      await (p.liked_by_me ? api.del(`/v1/posts/${p.id}/like`) : api.put(`/v1/posts/${p.id}/like`));
    } catch {
      posts.refetch();
    }
  };

  const mine = stories.data?.find((g) => g.user.id === me.id);
  const others = stories.data?.filter((g) => g.user.id !== me.id) ?? [];

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top }}>
      <Header title="Feed" right={<IconButton icon="add" label="New post" onPress={() => router.push('/compose')} />} />
      <FlatList
        data={posts.data ?? []}
        keyExtractor={(p) => String(p.id)}
        contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE + 24, gap: space.md }}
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
        ListEmptyComponent={posts.loading ? undefined : <Empty icon="images" title="Nothing here yet" body="Share a photo with your people to start the feed." />}
        renderItem={({ item: p }) => (
          <View style={{ marginHorizontal: space.lg, backgroundColor: t.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: t.border, overflow: 'hidden' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 }}>
              <Avatar name={p.author.display_name} avatarKey={p.author.avatar_key} size={38} />
              <View style={{ flex: 1 }}>
                <Text style={[type.h2, { color: t.text }]}>{p.author.display_name}</Text>
                <Text style={[type.tiny, { color: t.textDim }]}>{ago(p.created_at)}{p.visibility === 'private' ? ' · only me' : ''}</Text>
              </View>
            </View>
            {p.media_keys[0] ? <RemoteImage imageKey={p.media_keys[0]} ratio={1} style={{ width: '100%' }} /> : null}
            <View style={{ flexDirection: 'row', gap: 18, padding: 12, alignItems: 'center' }}>
              <Pressable onPress={() => like(p)} style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }} accessibilityLabel="Like">
                <Ionicons name={p.liked_by_me ? 'heart' : 'heart-outline'} size={26} color={p.liked_by_me ? t.danger : t.text} />
                <Text style={[type.small, { color: t.textDim }]}>{p.likes}</Text>
              </Pressable>
              <Pressable onPress={() => router.push(`/post/${p.id}`)} style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }} accessibilityLabel="Comments">
                <Ionicons name="chatbubble-outline" size={24} color={t.text} />
                <Text style={[type.small, { color: t.textDim }]}>{p.comments}</Text>
              </Pressable>
            </View>
            {p.caption ? <Text style={[type.body, { color: t.text, paddingHorizontal: 12, paddingBottom: 14 }]}>{p.caption}</Text> : null}
          </View>
        )}
      />
    </View>
  );
}
