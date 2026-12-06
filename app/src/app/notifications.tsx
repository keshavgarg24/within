import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { Card, Empty } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { useUi } from '@/store/ui';
import { type, useTheme } from '@/theme';
import type { Notif } from '@/types';

const LABELS: Record<string, [string, string]> = {
  friend_request: ['person-add', 'wants to connect'],
  friend_accepted: ['people', 'accepted your friend request'],
  post_like: ['heart', 'liked your post'],
  post_comment: ['chatbubble', 'commented on your post'],
};

export default function Notifications() {
  const t = useTheme();
  const q = useQuery(() => api.get<{ items: Notif[]; unread: number }>('/v1/notifications'), []);
  useEffect(() => {
    if (q.data?.unread) {
      api.post('/v1/notifications/read', {}).then(() => useUi.getState().setUnread(0)).catch(() => {});
    }
  }, [q.data?.unread]);
  return (
    <Screen title="Notifications" back refreshing={q.loading} onRefresh={q.refetch}>
      {q.data?.items.length === 0 ? <Empty icon="notifications" title="Nothing yet" body="Friend requests, likes and comments appear here." /> : null}
      {q.data?.items.map((n) => {
        const [icon, text] = LABELS[n.kind] ?? ['notifications', n.kind];
        return (
          <Card key={n.id} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', opacity: n.read ? 0.7 : 1 }}>
            <View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={20} color={t.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[type.body, { color: t.text }]}><Text style={{ fontWeight: '800' }}>{String(n.data.name ?? 'Someone')}</Text> {text}</Text>
              <Text style={[type.small, { color: t.textDim }]}>{ago(n.created_at)}</Text>
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}
