import { useRouter } from 'expo-router';
import { Alert } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Empty, Group, ListSkeleton, Row, SectionTitle, Segmented, Toggle, Button, Card } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { useAppLock } from '@/lib/appLock';
import { useAuth } from '@/store/auth';
import { useSettings } from '@/store/settings';

type Blocked = { id: string; username: string; display_name: string };

export default function Privacy() {
  const router = useRouter();
  const s = useSettings();
  const lock = useAppLock();
  const me = useAuth((x) => x.me)!;
  const refreshMe = useAuth((x) => x.refreshMe);
  const blocked = useQuery(() => api.get<Blocked[]>('/v1/blocks'), []);
  const swallow = (p: Promise<unknown>) => p.catch(() => Alert.alert('Could not save', 'Check your connection.'));

  return (
    <ScreenFrame title="Privacy and safety" onRefresh={blocked.refetch}>
      <Group>
        <Row icon="eye" title="Show when I'm online" right={<Toggle value={s.show_online} onChange={(v) => swallow(s.patch({ show_online: v }))} />} />
        <Row icon="checkmark-done" title="Read receipts" subtitle="Let people see when you read their message" right={<Toggle value={s.read_receipts} onChange={(v) => swallow(s.patch({ read_receipts: v }))} />} />
        <Row icon="search" title="Findable by username" subtitle="Others can find you to send a friend request" right={<Toggle value={me.discoverable ?? true} onChange={(v) => swallow(api.patch('/v1/me', { discoverable: v }).then(refreshMe))} />} />
      </Group>
      <SectionTitle>Who can send me friend requests</SectionTitle>
      <Segmented<'everyone' | 'circles' | 'nobody'> options={[{ id: 'everyone', label: 'Everyone' }, { id: 'circles', label: 'My circles' }, { id: 'nobody', label: 'Nobody' }]} value={s.friend_requests} onChange={(v) => swallow(s.patch({ friend_requests: v }))} />
      {lock.available ? (
        <Group>
          <Row icon="finger-print" title="Lock the app" subtitle="Ask for Face ID or your passcode when opening Within" right={<Toggle value={lock.enabled} onChange={(v) => void lock.setEnabled(v)} />} />
        </Group>
      ) : null}
      <SectionTitle>Blocked people</SectionTitle>
      {blocked.loading && !blocked.data ? <ListSkeleton rows={2} /> : null}
      {blocked.data?.length === 0 ? <Empty art="shield" title="No one is blocked" body="Blocked people cannot message you or see your location." /> : null}
      <Group>
        {blocked.data?.map((b) => (
          <Row key={b.id} title={b.display_name} subtitle={`@${b.username}`} right={<Button title="Unblock" size="sm" variant="soft" onPress={() => api.del(`/v1/blocks/${b.id}`).then(blocked.refetch)} />} />
        ))}
      </Group>
      <Card onPress={() => router.push('/settings/account')}>
        <Row icon="download" title="Download or delete my data" subtitle="In Account" />
      </Card>
    </ScreenFrame>
  );
}
