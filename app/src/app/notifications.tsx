import { useDecoy } from '@/lib/decoy';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Screen, SectionTitle } from '@/components/Screen';
import { Empty, ErrorState, Group, ListSkeleton, Row, type IconName } from '@/components/ui';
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
};

export default function Notifications() {
  const covered = useDecoy((x) => x.active);
  const router = useRouter();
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
        <Group key={day}>
          <SectionTitle>{day}</SectionTitle>
          {items.map((n) => {
            const [icon, text] = LABELS[n.kind] ?? (['notifications', n.kind.replace(/_/g, ' ')] as [IconName, string]);
            const who = n.data.name ? `${String(n.data.name)} ` : '';
            const title = n.kind === 'broadcast' ? String(n.data.title ?? text) : `${who}${text}`;
            return <Row key={n.id} icon={icon} title={title} subtitle={n.kind === 'broadcast' ? String(n.data.body ?? '') : ago(n.created_at)} badge={n.read ? undefined : 'New'} onPress={() => open(n)} />;
          })}
        </Group>
      ))}
    </Screen>
  );
}
