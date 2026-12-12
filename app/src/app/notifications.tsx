import { useDecoy } from '@/lib/decoy';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { usePeople } from '@/store/people';
import { useTheme } from '@/theme';
import { Screen, SectionTitle } from '@/components/Screen';
import { Empty, ErrorState, ListSkeleton, type IconName } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { ago, dayLabel } from '@/lib/format';
import { useUi } from '@/store/ui';
import type { Notif } from '@/types';

const LABELS: Record<string, [IconName, string]> = {
  friend_request: ['person-add', 'wants to connect'],
  friend_accepted: ['people', 'accepted your friend request'],
  post_like: ['heart', 'liked your post'],
  post_comment: ['chatbubble', 'commented on your post'],
  join_request: ['enter', 'asked to join your space'],
  join_approved: ['checkmark-circle', 'let you in'],
  checkin_request: ['help-circle', 'asked you to check in'],
  role: ['shield', 'Your role changed'],
  removed: ['exit', 'You were removed from a space'],
  limit: ['speedometer', 'Limit update'],
  broadcast: ['megaphone', 'From Within'],
  place_idea: ['location', 'Save this place?'],
};

export default function Notifications() {
  const covered = useDecoy((x) => x.active);
  const router = useRouter();
  const t = useTheme();
  const people = usePeople();
  const q = useQuery(() => api.get<{ items: Notif[]; unread: number }>('/v1/notifications'), [], 'notifications');
  useEffect(() => {
    if (q.data?.unread) {
      api.post('/v1/notifications/read', {}).then(() => useUi.getState().setUnread(0)).catch(() => {});
    }
  }, [q.data?.unread]);

  const open = (n: Notif) => {
    const uid = n.data.user_id ? String(n.data.user_id) : '';
    const circle = n.data.circle_id ? String(n.data.circle_id) : '';
    if (n.kind.startsWith('friend')) return router.push('/friends');
    if (n.kind === 'join_request' && circle) return router.push({ pathname: '/circle/requests', params: { id: circle } });
    if (n.kind === 'limit') return router.push('/settings/limits');
    if (n.data.post_id) return router.push(`/post/${n.data.post_id}`);
    if (circle && n.kind !== 'removed') return router.push(`/circle/${circle}`);
    if (uid) return router.push(`/profile/${uid}`);
  };

  const days = new Map<string, Notif[]>();
  q.data?.items.forEach((n) => {
    const d = dayLabel(new Date(n.created_at));
    days.set(d, [...(days.get(d) ?? []), n]);
  });

  if (covered) return <Screen title="Inbox" back><Empty art="inbox" title="Nothing yet" body="Requests, replies and news about your spaces appear here." /></Screen>;
  return (
    <Screen title="Inbox" back refreshing={q.loading} onRefresh={q.refetch}>
      {q.loading && !q.data ? <ListSkeleton rows={4} /> : null}
      {q.error && !q.data ? <ErrorState message={q.error} onRetry={q.refetch} /> : null}
      {q.data?.items.length === 0 ? <Empty art="inbox" title="Nothing yet" body="Requests, replies and news about your spaces appear here." /> : null}
      {[...days.entries()].map(([day, items]) => (
        <View key={day} style={{ gap: 8 }}>
          <SectionTitle>{day}</SectionTitle>
          <View style={{ borderRadius: 20, backgroundColor: t.surface, overflow: 'hidden', borderWidth: 1, borderColor: t.border }}>
            {items.map((n, i) => {
              const [icon, text] = LABELS[n.kind] ?? (['notifications', n.kind.replace(/_/g, ' ')] as [IconName, string]);
              const person = n.data.user_id ? people.byId[String(n.data.user_id)] : undefined;
              const name = person?.display_name ?? (n.data.name ? String(n.data.name) : '');
              const title = n.kind === 'broadcast' ? String(n.data.title ?? text) : name && n.kind !== 'role' && n.kind !== 'removed' && n.kind !== 'limit' ? `${name} ${text}` : text;
              const body = n.kind === 'broadcast' ? String(n.data.body ?? '') : '';
              return (
                <Pressable key={n.id} onPress={() => open(n)} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 14, backgroundColor: pressed ? t.border + '55' : n.read ? 'transparent' : t.accent + '0d', borderTopWidth: i ? 1 : 0, borderTopColor: t.border })}>
                  <View>
                    {name ? <Avatar name={name} avatarKey={person?.avatar_key} size={46} /> : (
                      <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                        <Ionicons name={icon} size={22} color={t.accent} />
                      </View>
                    )}
                    {name ? (
                      <View style={{ position: 'absolute', right: -3, bottom: -3, width: 20, height: 20, borderRadius: 10, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: t.surface }}>
                        <Ionicons name={icon} size={10} color="#fff" />
                      </View>
                    ) : null}
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text numberOfLines={2} style={{ color: t.text, fontSize: 15, fontWeight: n.read ? '500' : '700', lineHeight: 20 }}>{title}</Text>
                    {body ? <Text numberOfLines={2} style={{ color: t.textDim, fontSize: 13.5 }}>{body}</Text> : null}
                    <Text style={{ color: t.textDim, fontSize: 12.5 }}>{ago(n.created_at)}</Text>
                  </View>
                  {!n.read ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: t.accent }} /> : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </Screen>
  );
}
