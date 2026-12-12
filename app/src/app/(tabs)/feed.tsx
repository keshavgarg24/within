import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { Pressable, RefreshControl, ScrollView, Text, TextInput, View, ActivityIndicator } from 'react-native';
import { Sheet } from '@/components/chat/Sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { PostCard } from '@/components/social/PostCard';
import { Button, Empty, ListSkeleton } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api, uploadMedia } from '@/lib/api';
import { getKv, setKv } from '@/lib/chat/db';
import { preparePhoto } from '@/lib/chat/media';
import { useChats } from '@/lib/chat/store';
import { useAuth } from '@/store/auth';
import { useFlag } from '@/store/flags';
import { useSaved } from '@/store/saved';
import { useToasts } from '@/store/toasts';
import { useUploads } from '@/store/uploads';
import { BRAND, space, TAB_BAR_SPACE, type, useTheme, z } from '@/theme';
import type { Post, StoryGroup } from '@/types';

const FILTERS = ['For you', 'Following', 'Photos', 'Mine', 'Saved'] as const;

export default function Feed() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.me)!;
  const ready = useChats((s) => s.ready);
  const storiesOn = useFlag('stories');
  const stories = useQuery(() => (storiesOn ? api.get<StoryGroup[]>('/v1/stories') : Promise.resolve([] as StoryGroup[])), [storiesOn]);
  const saved = useSaved((s) => s.ids);
  const sendingStory = useUploads((s) => s.items.some((u) => u.label === 'story'));
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('For you');
  const [refreshing, setRefreshing] = useState(false);
  const done = useRef(false);
  const loading = useRef(false);

  const scope = filter === 'Following' ? '?scope=friends' : '';
  const refresh = useCallback(async () => {
    try {
      const fresh = await api.get<Post[]>(`/v1/feed${scope}`);
      done.current = false;
      setPosts(fresh);
      if (!scope) setKv('feed', fresh.slice(0, 30)).catch(() => {});
    } catch {
      setPosts((p) => p ?? []);
    }
  }, [scope]);
  // switching to or from the following feed loads that list
  useEffect(() => { void refresh(); }, [scope]);

  // show what was here last time at once, then bring it up to date
  useEffect(() => {
    if (ready) getKv<Post[]>('feed').then((c) => c && setPosts((p) => p ?? c)).catch(() => {});
  }, [ready]);
  useFocusEffect(useCallback(() => { void refresh(); stories.refetch(); }, []));

  const loadMore = async () => {
    const last = posts?.[posts.length - 1];
    if (done.current || loading.current || !last) return;
    loading.current = true;
    const older = await api.get<Post[]>(`/v1/feed?before=${last.id}${scope ? '&scope=friends' : ''}`).catch(() => null);
    loading.current = false;
    if (!older) return;
    if (!older.length) done.current = true;
    setPosts((cur) => [...(cur ?? []), ...older.filter((p) => !cur?.some((x) => x.id === p.id))]);
  };
  const change = useCallback((id: number, next: Post | null) => setPosts((cur) => (cur ?? []).flatMap((p) => (p.id !== id ? [p] : next ? [next] : []))), []);

  // A new story: choose or take a picture, add a few words, share. The picture is shown before it goes out.
  const [chooser, setChooser] = useState<null | 'create' | 'story'>(null);
  const [draft, setDraft] = useState<{ uri: string; w: number; h: number } | null>(null);
  const [words, setWords] = useState('');
  const [posting, setPosting] = useState(false);
  const addStory = () => setChooser('story');
  const pickStory = async (camera: boolean) => {
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return useToasts.getState().push({ title: 'Allow the camera in Settings', icon: 'camera' });
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [9, 16] };
    const r = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    const a = r.assets?.[0];
    if (a) {
      setWords('');
      setDraft({ uri: a.uri, w: a.width, h: a.height });
    }
  };
  const shareStory = async () => {
    if (!draft) return;
    setPosting(true);
    try {
      const photo = await preparePhoto(draft.uri, draft.w, draft.h);
      const key = await uploadMedia(photo.uri, 'image/jpeg', 'story');
      await api.post('/v1/stories', { media_key: key, caption: words.trim() });
      setDraft(null);
      useToasts.getState().push({ title: 'Story shared', body: 'Visible for 24 hours.', icon: 'sparkles' });
      stories.refetch();
    } catch {
      useToasts.getState().push({ title: 'Could not share your story', icon: 'cloud-offline', tone: 'danger' });
    } finally {
      setPosting(false);
    }
  };

  const shown = (posts ?? []).filter((p) => (filter === 'Photos' ? p.media_keys.length : filter === 'Mine' ? p.author.id === me.id : filter === 'Saved' ? saved.includes(p.id) : true));
  const mine = stories.data?.find((g) => g.user.id === me.id);
  const others = stories.data?.filter((g) => g.user.id !== me.id) ?? [];

  const header = (
    <View style={{ gap: space.sm }}>
      {storiesOn ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.lg, paddingVertical: space.sm, gap: 12 }}>
          <Pressable onPress={mine ? () => router.push(`/story?uid=${me.id}`) : addStory} onLongPress={addStory} accessibilityLabel="Your story" style={{ alignItems: 'center', gap: 5, width: z(70) }}>
            <View>
              <Avatar name={me.display_name} avatarKey={me.avatar_key} size={z(62)} ring={mine ? t.accent : undefined} />
              {sendingStory ? <View style={{ position: 'absolute', inset: 0, borderRadius: z(31), backgroundColor: '#00000080', alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color="#fff" /></View> : null}
              <View style={{ position: 'absolute', right: -2, bottom: -2, width: z(22), height: z(22), borderRadius: z(11), backgroundColor: BRAND, borderWidth: 2, borderColor: t.bg, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="add" size={z(14)} color="#fff" />
              </View>
            </View>
            <Text style={[type.tiny, { color: t.textDim }]}>Your story</Text>
          </Pressable>
          {others.map((g) => (
            <Pressable key={g.user.id} onPress={() => router.push(`/story?uid=${g.user.id}`)} style={{ alignItems: 'center', gap: 5, width: z(70) }}>
              <Avatar name={g.user.display_name} avatarKey={g.user.avatar_key} size={z(62)} ring={g.has_unseen ? t.accent : t.border} />
              <Text numberOfLines={1} style={[type.tiny, { color: g.has_unseen ? t.text : t.textDim }]}>{g.user.display_name.split(' ')[0]}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <Pressable onPress={() => router.push('/compose')} accessibilityRole="button" accessibilityLabel="New post" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: space.lg, backgroundColor: t.surface, borderRadius: 16, padding: 10 }}>
        <Avatar name={me.display_name} avatarKey={me.avatar_key} size={z(34)} />
        <Text style={[type.body, { flex: 1, color: t.textDim }]}>Share a moment with your people</Text>
        <Ionicons name="images-outline" size={z(22)} color={t.accent} />
      </Pressable>
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: space.lg, paddingBottom: space.sm }}>
        {FILTERS.map((f) => (
          <Pressable key={f} onPress={() => setFilter(f)} accessibilityState={{ selected: filter === f }} style={{ paddingHorizontal: 12, height: z(32), justifyContent: 'center', borderRadius: 10, backgroundColor: filter === f ? t.primary : t.surface }}>
            <Text style={{ color: filter === f ? '#fff' : t.text, fontSize: z(14), fontWeight: '600' }}>{f}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm, gap: 8 }}>
        <Text style={[type.title, { color: t.text, flex: 1 }]}>Feed</Text>
        <Pressable onPress={() => setChooser('create')} hitSlop={8} accessibilityLabel="Create" style={{ width: z(38), height: z(38), borderRadius: z(19), backgroundColor: t.surface, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="add" size={z(24)} color={t.text} />
        </Pressable>
        <Pressable onPress={() => router.push('/notifications')} hitSlop={8} accessibilityLabel="Notifications" style={{ width: z(38), height: z(38), borderRadius: z(19), backgroundColor: t.surface, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="notifications-outline" size={z(20)} color={t.text} />
        </Pressable>
        <Pressable onPress={() => router.push(`/profile/${me.id}`)} accessibilityRole="button" accessibilityLabel="Your profile">
          <Avatar name={me.display_name} avatarKey={me.avatar_key} size={z(38)} />
        </Pressable>
      </View>
      <FlashList
        data={shown}
        keyExtractor={(p) => String(p.id)}
        getItemType={(p) => (p.media_keys.length ? 'photo' : 'text')}
        contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE + 24 }}
        ItemSeparatorComponent={() => <View style={{ height: space.sm }} />}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await refresh(); stories.refetch(); setRefreshing(false); }} tintColor={t.accent} />}
        ListHeaderComponent={header}
        ListEmptyComponent={
          posts === null ? (
            <View style={{ paddingHorizontal: space.lg }}><ListSkeleton rows={3} /></View>
          ) : (
            <Empty art="feed" title={filter === 'Saved' ? 'Nothing saved yet' : 'Nothing here yet'} body={filter === 'Saved' ? 'Tap the bookmark on a post to keep it here.' : 'Share a photo with your people to start the feed.'} />
          )
        }
        renderItem={({ item }) => <PostCard post={item} onChange={change} />}
        onEndReached={loadMore}
        onEndReachedThreshold={0.6}
      />
      <Sheet
        visible={chooser !== null}
        onClose={() => setChooser(null)}
        title={chooser === 'story' ? 'Add to your story' : 'Create'}
        items={chooser === 'story'
          ? [
              { label: 'Take a photo', icon: 'camera-outline', onPress: () => void pickStory(true) },
              { label: 'Choose from your photos', icon: 'images-outline', onPress: () => void pickStory(false) },
            ]
          : [
              { label: 'Post', detail: 'Photos and words for your people', icon: 'grid-outline', onPress: () => router.push('/compose') },
              { label: 'Story', detail: 'Gone after 24 hours', icon: 'add-circle-outline', onPress: () => setChooser('story') },
            ]}
      />
      <Sheet visible={!!draft} onClose={() => !posting && setDraft(null)} title="Your story">
        {draft ? (
          <View style={{ gap: 12, paddingHorizontal: 18, paddingBottom: 14 }}>
            <Image source={{ uri: draft.uri }} style={{ alignSelf: 'center', width: 150, height: 266, borderRadius: 16 }} contentFit="cover" />
            <TextInput value={words} onChangeText={setWords} maxLength={140} placeholder="Add a few words…" placeholderTextColor={t.textDim} style={{ color: t.text, fontSize: 16, padding: 14, borderRadius: 14, borderWidth: 1.5, borderColor: t.border, backgroundColor: t.bg }} />
            <Button title="Share to your story" variant="accent" loading={posting} onPress={() => void shareStory()} />
          </View>
        ) : null}
      </Sheet>
    </View>
  );
}
