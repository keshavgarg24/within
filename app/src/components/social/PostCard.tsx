import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import Animated, { FadeOut, ZoomIn } from 'react-native-reanimated';
import { Avatar, RemoteImage } from '@/components/Avatar';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { useAuth } from '@/store/auth';
import { space, type, useTheme } from '@/theme';
import type { Post } from '@/types';

/** One post, edge to edge. Double tap the photo to like. `onChange(null)` means it was deleted. */
export function PostCard({ post, onChange }: { post: Post; onChange(next: Post | null): void }) {
  const t = useTheme();
  const router = useRouter();
  const mine = useAuth((s) => s.me?.id) === post.author.id;
  const lastTap = useRef(0);
  const [burst, setBurst] = useState(false);

  const like = async (to: boolean) => {
    if (to === post.liked_by_me) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onChange({ ...post, liked_by_me: to, likes: post.likes + (to ? 1 : -1) });
    try {
      await (to ? api.put(`/v1/posts/${post.id}/like`) : api.del(`/v1/posts/${post.id}/like`));
    } catch {
      onChange(post);
    }
  };
  const tapPhoto = () => {
    const now = Date.now();
    if (now - lastTap.current < 280) {
      setBurst(true);
      setTimeout(() => setBurst(false), 700);
      like(true);
    }
    lastTap.current = now;
  };
  const more = () =>
    Alert.alert(mine ? 'Your post' : post.author.display_name, undefined, [
      mine
        ? { text: 'Delete post', style: 'destructive', onPress: () => api.del(`/v1/posts/${post.id}`).then(() => onChange(null)).catch(() => {}) }
        : { text: 'Report post', style: 'destructive', onPress: () => api.post('/v1/reports', { kind: 'post', target_user: post.author.id, target_ref: String(post.id), reason: 'Reported from feed' }).then(() => Alert.alert('Thanks', 'We will review it.')).catch(() => {}) },
      { text: 'Cancel', style: 'cancel' },
    ]);

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space.lg }}>
        <Pressable onPress={() => router.push(`/profile/${post.author.id}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
          <Avatar name={post.author.display_name} avatarKey={post.author.avatar_key} size={34} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={[type.h2, { color: t.text }]}>{post.author.display_name}</Text>
            <Text style={[type.tiny, { color: t.textDim }]}>{ago(post.created_at)}{post.visibility === 'private' ? ' · only me' : ''}</Text>
          </View>
        </Pressable>
        <Pressable onPress={more} hitSlop={12} accessibilityRole="button" accessibilityLabel="Post options">
          <Ionicons name="ellipsis-horizontal" size={20} color={t.textDim} />
        </Pressable>
      </View>
      {post.media_keys[0] ? (
        <Pressable onPress={tapPhoto} accessibilityLabel="Photo. Double tap to like">
          <RemoteImage imageKey={post.media_keys[0]} ratio={1} style={{ width: '100%' }} />
          {burst ? (
            <Animated.View entering={ZoomIn.duration(220)} exiting={FadeOut.duration(220)} pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="heart" size={96} color="#ffffff" />
            </Animated.View>
          ) : null}
        </Pressable>
      ) : null}
      <View style={{ paddingHorizontal: space.lg, gap: 6 }}>
        <View style={{ flexDirection: 'row', gap: 18, alignItems: 'center' }}>
          <Pressable onPress={() => like(!post.liked_by_me)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Like">
            <Ionicons name={post.liked_by_me ? 'heart' : 'heart-outline'} size={25} color={post.liked_by_me ? t.accent : t.text} />
          </Pressable>
          <Pressable onPress={() => router.push(`/post/${post.id}`)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Comments">
            <Ionicons name="chatbubble-outline" size={23} color={t.text} />
          </Pressable>
        </View>
        {post.likes ? <Text style={[type.small, { color: t.text, fontWeight: '700' }]}>{post.likes} {post.likes === 1 ? 'like' : 'likes'}</Text> : null}
        {post.caption ? (
          <Text style={[type.body, { color: t.text }]}>
            <Text style={{ fontWeight: '700' }}>{post.author.display_name.split(' ')[0]} </Text>
            {post.caption}
          </Text>
        ) : null}
        {post.comments ? (
          <Text onPress={() => router.push(`/post/${post.id}`)} style={[type.small, { color: t.textDim }]}>
            View {post.comments === 1 ? '1 comment' : `all ${post.comments} comments`}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
