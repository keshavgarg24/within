import { useLocalSearchParams } from 'expo-router';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Empty, Group, ListSkeleton, Row } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';

type Req = { user: { id: string; username: string; display_name: string; avatar_key: string | null }; created_at: string };

export default function Requests() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useQuery(() => api.get<Req[]>(`/v1/circles/${id}/requests`), [id]);
  const decide = (uid: string, approve: boolean) => api.post(`/v1/circles/${id}/requests/${uid}`, { approve }).then(q.refetch).catch(() => {});
  return (
    <ScreenFrame title="Join requests" refreshing={q.loading} onRefresh={q.refetch}>
      {q.loading && !q.data ? <ListSkeleton rows={2} /> : null}
      {q.data?.length === 0 ? <Empty art="inbox" title="No one is waiting" body="People who use your invite code appear here when approval is on." /> : null}
      <Group>
        {q.data?.map((r) => (
          <Row
            key={r.user.id}
            title={r.user.display_name}
            subtitle={`@${r.user.username} · ${ago(r.created_at)}`}
            right={
              <>
                <Button title="Decline" size="sm" variant="soft" onPress={() => decide(r.user.id, false)} />
                <Button title="Approve" size="sm" variant="accent" onPress={() => decide(r.user.id, true)} style={{ marginLeft: 6 }} />
              </>
            }
          />
        ))}
      </Group>
    </ScreenFrame>
  );
}
