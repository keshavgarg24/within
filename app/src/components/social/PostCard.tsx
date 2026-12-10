import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { memo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeOut, ZoomIn } from 'react-native-reanimated';
import { Avatar, RemoteImage } from '@/components/Avatar';
import { api } from '@/lib/api';
import { localMedia } from '@/lib/chat/media';
import { ago } from '@/lib/format';
import { useAuth } from '@/store/auth';
import { useSaved } from '@/store/saved';
import { space, type, useTheme, z } from '@/theme';
import type { Post } from '@/types';

type Props = { post: Post; onChange(id: number, next: Post | null): void };

/** One post, edge to edge. Swipe through its photos; double tap to like. `onChange(id, null)` means it was deleted. */
export const PostCard = memo(function PostCard({ post, onChange }: Props) {
  const t = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const mine = useAuth((s) => s.me?.id) === post.author.id;
  const saved = useSaved((s) => s.ids.includes(post.id));
  const lastTap = useRef(0);
  const [burst, setBurst] = useState(false);
  const [page, setPage] = useState(0);
  const photos = post.media_keys;

  const like = async (to: boolean) => {
    if (to === post.liked_by_me) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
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
  const more = () =>
    Alert.alert(mine ? 'Your post' : post.author.display_name, undefined, [
      mine
        ? { text: 'Delete post', style: 'destructive', onPress: () => api.del(`/v1/posts/${post.id}`).then(() => onChange(post.id, null)).catch(() => {}) }
        : { text: 'Report post', style: 'destructive', onPress: () => api.post('/v1/reports', { kind: 'post', target_user: post.author.id, target_ref: String(post.id), reason: 'Reported from feed' }).then(() => Alert.alert('Thanks', 'We will review it.')).catch(() => {}) },
      { text: 'Cancel', style: 'cancel' },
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

      <View style={{ paddingHorizontal: space.lg, gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
          {action(post.liked_by_me ? 'heart' : 'heart-outline', 'Like', () => void like(!post.liked_by_me), post.liked_by_me ? t.accent : t.text, post.likes)}
          {action('chatbubble-outline', 'Comments', () => router.push(`/post/${post.id}`), t.text, post.comments)}
          {photos.length ? action('paper-plane-outline', 'Share photo', () => void share()) : null}
          <View style={{ flex: 1 }} />
          {action(saved ? 'bookmark' : 'bookmark-outline', saved ? 'Remove bookmark' : 'Save post', () => useSaved.getState().toggle(post.id), saved ? t.accent : t.text)}
        </View>
        {post.caption && photos.length ? (
          <Text style={[type.body, { color: t.text }]}>
            <Text style={{ fontWeight: '700' }}>{post.author.display_name.split(' ')[0]} </Text>
            {post.caption}
          </Text>
        ) : null}
      </View>
    </View>
  );
});
