import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { memo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { Sheet } from '@/components/chat/Sheet';
import { Button } from '@/components/ui';
import Animated, { FadeOut, useAnimatedStyle, useSharedValue, withSequence, withSpring, ZoomIn } from 'react-native-reanimated';
import { Avatar, RemoteImage } from '@/components/Avatar';
import { api } from '@/lib/api';
import { localMedia } from '@/lib/chat/media';
import { ago } from '@/lib/format';
import { useAuth } from '@/store/auth';
import { useSaved } from '@/store/saved';
import { space, type, useTheme, z } from '@/theme';
import { CommentsSheet } from './CommentsSheet';
import type { Person, Post } from '@/types';

type Props = { post: Post; onChange(id: number, next: Post | null): void };

/** One post, edge to edge. Swipe through its photos; double tap to like. `onChange(id, null)` means it was deleted. */
export const PostCard = memo(function PostCard({ post, onChange }: Props) {
  const t = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const me = useAuth((s) => s.me);
  const mine = me?.id === post.author.id;
  const meName = me?.display_name ?? '?';
  const meAvatar = me?.avatar_key ?? null;
  const saved = useSaved((s) => s.ids.includes(post.id));
  const lastTap = useRef(0);
  const [burst, setBurst] = useState(false);
  const [page, setPage] = useState(0);
  const [comments, setComments] = useState(false);
  const [more_, setMore] = useState(false);
  const photos = post.media_keys;

  const like = async (to: boolean) => {
    if (to === post.liked_by_me) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    if (to) pop.value = withSequence(withSpring(1.35, { damping: 6, stiffness: 400 }), withSpring(1, { damping: 10, stiffness: 300 }));
    onChange(post.id, { ...post, liked_by_me: to, likes: post.likes + (to ? 1 : -1) });
    try {
      await (to ? api.put(`/v1/posts/${post.id}/like`) : api.del(`/v1/posts/${post.id}/like`));
    } catch {
      onChange(post.id, post);
    }
  };
  const tapPhoto = () => {
    const now = Date.now();
    if (now - lastTap.current < 280) {
      setBurst(true);
      setTimeout(() => setBurst(false), 700);
      void like(true);
    }
    lastTap.current = now;
  };
  const share = async () => {
    const key = photos[page];
    if (!key) return;
    try {
      await Sharing.shareAsync(await localMedia(key, '.jpg'), { mimeType: 'image/jpeg' });
    } catch {
      Alert.alert('Could not share', 'Check your connection and try again.');
    }
  };
  const [likers, setLikers] = useState<Person[] | null>(null);
  const pop = useSharedValue(1);
  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(post.caption);
  const [saving, setSaving] = useState(false);
  const more = () => setMenu(true);
  const saveEdit = async () => {
    setSaving(true);
    try {
      await api.patch(`/v1/posts/${post.id}`, { caption: draft.trim() });
      onChange(post.id, { ...post, caption: draft.trim() });
      setEditing(false);
    } catch {
      Alert.alert('Could not save', 'Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };
  const confirmDelete = () =>
    Alert.alert('Delete this post?', 'It will be removed for everyone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => api.del(`/v1/posts/${post.id}`).then(() => onChange(post.id, null)).catch(() => {}) },
    ]);

  const action = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, color = t.text, count?: number) => (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <Ionicons name={icon} size={z(24)} color={color} />
      {count ? <Text style={[type.small, { color: t.text, fontWeight: '600' }]}>{count}</Text> : null}
    </Pressable>
  );

  return (
    <View style={{ backgroundColor: t.surface, paddingVertical: space.md, gap: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space.lg }}>
        <Pressable onPress={() => router.push(`/profile/${post.author.id}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
          <Avatar name={post.author.display_name} avatarKey={post.author.avatar_key} size={z(36)} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={[type.h2, { color: t.text }]}>{post.author.display_name}</Text>
            <Text style={[type.tiny, { color: t.textDim, fontWeight: '400' }]}>{ago(post.created_at)}{post.visibility === 'private' ? ' · only you' : ''}</Text>
          </View>
        </Pressable>
        <Pressable onPress={more} hitSlop={12} accessibilityRole="button" accessibilityLabel="Post options">
          <Ionicons name="ellipsis-horizontal" size={z(20)} color={t.textDim} />
        </Pressable>
      </View>

      {post.caption && !photos.length ? <Text style={{ color: t.text, fontSize: z(21), lineHeight: z(29), paddingHorizontal: space.lg }}>{post.caption}</Text> : null}

      {photos.length ? (
        <View>
          <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / width))}>
            {photos.map((key) => (
              <Pressable key={key} onPress={tapPhoto} accessibilityLabel="Photo. Double tap to like">
                <RemoteImage imageKey={key} ratio={0.9} style={{ width }} />
              </Pressable>
            ))}
          </ScrollView>
          {photos.length > 1 ? (
            <View style={{ position: 'absolute', top: 10, right: 12, backgroundColor: '#000000a0', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3 }}>
              <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>{page + 1}/{photos.length}</Text>
            </View>
          ) : null}
          {burst ? (
            <Animated.View entering={ZoomIn.duration(220)} exiting={FadeOut.duration(220)} pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="heart" size={96} color="#ffffff" />
            </Animated.View>
          ) : null}
        </View>
      ) : null}

      {photos.length > 1 ? (
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 5, marginTop: -4 }}>
          {photos.map((k, i) => <View key={k} style={{ width: i === page ? 7 : 6, height: i === page ? 7 : 6, borderRadius: 4, backgroundColor: i === page ? t.accent : t.border }} />)}
        </View>
      ) : null}

      <View style={{ paddingHorizontal: space.lg, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
          <Animated.View style={popStyle}>{action(post.liked_by_me ? 'heart' : 'heart-outline', 'Like', () => void like(!post.liked_by_me), post.liked_by_me ? t.accent : t.text)}</Animated.View>
          {action('chatbubble-outline', 'Comments', () => setComments(true), t.text, undefined)}
          {photos.length ? action('paper-plane-outline', 'Share photo', () => void share()) : null}
          <View style={{ flex: 1 }} />
          {action(saved ? 'bookmark' : 'bookmark-outline', saved ? 'Remove bookmark' : 'Save post', () => useSaved.getState().toggle(post.id), saved ? t.accent : t.text)}
        </View>
        {post.likes > 0 ? (
          <Pressable hitSlop={6} onPress={() => { setLikers([]); api.get<Person[]>(`/v1/posts/${post.id}/likes`).then(setLikers).catch(() => setLikers([])); }}>
            <Text style={{ color: t.text, fontSize: z(14), fontWeight: '800' }}>{post.liked_by_me && post.likes === 1 ? 'Liked by you' : `${post.likes} ${post.likes === 1 ? 'like' : 'likes'}`}</Text>
          </Pressable>
        ) : null}
        {post.caption && photos.length ? (
          <Pressable onPress={() => setMore((v) => !v)}>
            <Text numberOfLines={more_ ? undefined : 3} style={[type.body, { color: t.text }]}>
              <Text style={{ fontWeight: '800' }}>{post.author.display_name.split(' ')[0]} </Text>
              {post.caption}
            </Text>
            {!more_ && post.caption.length > 130 ? <Text style={{ color: t.textDim, marginTop: 2 }}>more</Text> : null}
          </Pressable>
        ) : null}
        {post.comments > 0 ? (
          <Pressable onPress={() => setComments(true)} hitSlop={6}>
            <Text style={{ color: t.textDim, fontSize: z(14) }}>View {post.comments === 1 ? '1 comment' : `all ${post.comments} comments`}</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={() => setComments(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 2 }} accessibilityLabel="Add a comment">
          <Avatar name={meName} avatarKey={meAvatar} size={z(24)} />
          <Text style={{ color: t.textDim, fontSize: z(14) }}>Add a comment…</Text>
        </Pressable>
        <Text style={{ color: t.textDim, fontSize: z(11.5), letterSpacing: 0.4, textTransform: 'uppercase' }}>{ago(post.created_at)}{post.visibility === 'private' ? ' · only you' : ''}</Text>
      </View>
      <Sheet visible={likers !== null} onClose={() => setLikers(null)} title="Likes">
        <View style={{ paddingHorizontal: 18, paddingBottom: 14, gap: 12 }}>
          {likers?.length === 0 ? <Text style={{ color: t.textDim }}>Loading…</Text> : null}
          {likers?.map((p) => (
            <Pressable key={p.id} onPress={() => { setLikers(null); setTimeout(() => router.push(`/profile/${p.id}`), 350); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar name={p.display_name} avatarKey={p.avatar_key} size={40} />
              <View><Text style={{ color: t.text, fontWeight: '700', fontSize: 15 }}>{p.display_name}</Text><Text style={{ color: t.textDim, fontSize: 13 }}>@{p.username}</Text></View>
            </Pressable>
          ))}
        </View>
      </Sheet>
      <Sheet
        visible={menu}
        onClose={() => setMenu(false)}
        items={mine
          ? [
              { label: 'Edit caption', icon: 'create-outline', onPress: () => { setDraft(post.caption); setEditing(true); } },
              { label: photos.length ? 'Share photo' : 'Share', icon: 'share-outline', onPress: () => void share() },
              { label: 'Delete post', icon: 'trash-outline', danger: true, onPress: confirmDelete },
            ]
          : [
              { label: 'Report post', icon: 'flag-outline', danger: true, onPress: () => void api.post('/v1/reports', { kind: 'post', target_user: post.author.id, target_ref: String(post.id), reason: 'Reported from feed' }).then(() => Alert.alert('Thanks', 'We will take a look.')).catch(() => {}) },
            ]}
      />
      <Sheet visible={editing} onClose={() => setEditing(false)} title="Edit caption">
        <View style={{ gap: 12, paddingHorizontal: 18, paddingBottom: 14 }}>
          <TextInput value={draft} onChangeText={setDraft} multiline maxLength={2000} autoFocus placeholder="Write a caption" placeholderTextColor={t.textDim} style={{ minHeight: 110, color: t.text, fontSize: 16, padding: 14, borderRadius: 16, borderWidth: 1.5, borderColor: t.border, backgroundColor: t.bg, textAlignVertical: 'top' }} />
          <Button title="Save" variant="accent" loading={saving} disabled={!draft.trim() && !photos.length} onPress={() => void saveEdit()} />
        </View>
      </Sheet>
      <CommentsSheet postId={post.id} visible={comments} onClose={() => setComments(false)} onCount={(n) => n !== post.comments && onChange(post.id, { ...post, comments: n })} />
    </View>
  );
});
