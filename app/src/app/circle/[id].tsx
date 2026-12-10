import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Banner, Button, Card, Chip, Group, Pill, Row, SectionTitle, TextField, Toggle } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { useAuth } from '@/store/auth';
import { type, useTheme } from '@/theme';
import type { Circle, CircleEvent, Member } from '@/types';

export default function CircleDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const circles = useQuery(() => api.get<Circle[]>('/v1/circles'), []);
  const members = useQuery(() => api.get<Member[]>(`/v1/circles/${id}/members`), [id]);
  const events = useQuery(() => api.get<CircleEvent[]>(`/v1/circles/${id}/events`), [id]);
  const circle = circles.data?.find((c) => c.id === id);
  const isAdmin = circle?.role === 'admin';
  const isOwner = circle?.owner_id === me.id;
  const [name, setName] = useState<string | null>(null);
  const reload = () => { circles.refetch(); members.refetch(); events.refetch(); };
  const patch = (b: Record<string, unknown>) => api.patch(`/v1/circles/${id}`, b).then(() => circles.refetch()).catch((e) => Alert.alert('Could not save', e instanceof Error ? e.message : 'Try again.'));
  const speed = circle?.settings.speed_alert_kmh ?? null;

  const manage = (m: Member) => {
    const opts: { text: string; style?: 'destructive' | 'cancel'; onPress?: () => void }[] = [
      { text: 'View profile', onPress: () => router.push(`/profile/${m.user.id}`) },
    ];
    if (isAdmin) {
      opts.push({ text: m.role === 'admin' ? 'Make a regular member' : 'Make an admin', onPress: () => api.put(`/v1/circles/${id}/members/${m.user.id}/role`, { role: m.role === 'admin' ? 'member' : 'admin' }).then(members.refetch).catch(() => {}) });
      if (isOwner) opts.push({ text: 'Make owner', onPress: () => Alert.alert('Hand over ownership?', `${m.user.display_name} becomes the owner.`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Transfer', style: 'destructive', onPress: () => api.post(`/v1/circles/${id}/transfer`, { user_id: m.user.id }).then(reload).catch(() => {}) }]) });
      opts.push({ text: 'Remove and ban', style: 'destructive', onPress: () => api.del(`/v1/circles/${id}/members/${m.user.id}?ban=1`).then(members.refetch).catch(() => {}) });
      opts.push({ text: 'Remove from circle', style: 'destructive', onPress: () => api.del(`/v1/circles/${id}/members/${m.user.id}`).then(members.refetch).catch(() => {}) });
    }
    opts.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert(m.user.display_name, undefined, opts);
  };

  const leave = () =>
    Alert.alert('Leave circle?', 'You will stop seeing these people and they will stop seeing you.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: async () => { await api.del(`/v1/circles/${id}/members/${me.id}`); router.back(); } },
    ]);

  return (
    <ScreenFrame title={circle ? `${circle.emoji ?? ''} ${circle.name}`.trim() : 'Circle'} refreshing={members.loading} onRefresh={reload}>
      {isAdmin && circle?.pending_requests ? <Banner tone="info" title={`${circle.pending_requests} waiting to join`} action="Review" onAction={() => router.push({ pathname: '/circle/requests', params: { id } })} /> : null}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button title="Invite" icon="person-add" variant="accent" size="md" style={{ flex: 1 }} onPress={() => router.push({ pathname: '/circle/invite', params: { id } })} />
        <Button title="Chat" icon="chatbubble" variant="soft" size="md" style={{ flex: 1 }} onPress={() => circle && router.push(`/chat/${circle.room_id}`)} />
      </View>
      <Group>
        <Row icon="eye" title="Share my location here" subtitle={circle?.sharing ? 'People in this circle can see you' : 'Paused: nobody here can see you'} right={<Toggle value={circle?.sharing ?? true} onChange={(v) => api.put(`/v1/circles/${id}/sharing`, { sharing: v }).then(reload)} />} />
      </Group>

      <SectionTitle>{members.data?.length ?? 0} members</SectionTitle>
      <Group>
        {members.data?.map((m) => (
          <Row
            key={m.user.id}
            title={`${m.user.display_name}${m.user.id === me.id ? ' (you)' : ''}`}
            subtitle={`${m.label ? `${m.label} · ` : ''}${circle?.owner_id === m.user.id ? 'Owner · ' : m.role === 'admin' ? 'Admin · ' : ''}${m.sharing ? (m.location ? `seen ${ago(m.location.ts)}` : 'no location yet') : 'sharing paused'}`}
            onPress={() => manage(m)}
            right={m.location && m.location.battery >= 0 ? <Pill text={`${m.location.charging ? '⚡' : ''}${m.location.battery}%`} tone={m.location.battery <= 15 && !m.location.charging ? 'danger' : 'soft'} /> : undefined}
          />
        ))}
      </Group>

      {isAdmin && circle ? (
        <>
          <SectionTitle>Circle rules</SectionTitle>
          <Card style={{ gap: 10 }}>
            <TextField label="Name" value={name ?? circle.name} onChangeText={setName} maxLength={40} />
            {name !== null && name.trim() && name !== circle.name ? <Button title="Save name" variant="soft" size="md" onPress={() => patch({ name: name.trim() }).then(() => setName(null))} /> : null}
          </Card>
          <Group>
            <Row icon="shield-checkmark" title="Approve new members" subtitle="People with the code wait for an admin" right={<Toggle value={circle.settings.join_approval} onChange={(v) => patch({ join_approval: v })} />} />
            <Row icon="location" title="Members can add places" subtitle="Otherwise only admins can" right={<Toggle value={circle.settings.members_add_places} onChange={(v) => patch({ members_add_places: v })} />} />
            <Row icon="stats-chart" title="Driving reports" subtitle={circle.settings.reports_visible_to === 'admins' ? 'Only admins see them' : 'Everyone in the circle sees them'} onPress={() => patch({ reports_visible_to: circle.settings.reports_visible_to === 'admins' ? 'members' : 'admins' })} />
          </Group>
          <Card style={{ gap: 10 }}>
            <Text style={[type.h2, { color: t.text }]}>Speed alert</Text>
            <Text style={[type.small, { color: t.textDim }]}>{speed ? `Admins are told when someone drives above ${speed} km/h.` : 'Off'}</Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Chip label="Off" selected={!speed} onPress={() => patch({ clear_speed_alert: true })} />
              {[100, 120, 140].map((k) => <Chip key={k} label={`${k} km/h`} selected={speed === k} onPress={() => patch({ speed_alert_kmh: k })} />)}
            </View>
          </Card>
        </>
      ) : null}

      <SectionTitle>Recent activity</SectionTitle>
      <Group>
        {events.data?.length === 0 ? <Row title="Nothing yet" subtitle="Arrivals, check-ins and alerts show up here." /> : null}
        {events.data?.slice(0, 12).map((e) => {
          const who = members.data?.find((m) => m.user.id === e.user_id)?.user.display_name ?? 'Someone';
          const text: Record<string, string> = {
            arrive: `${who} arrived at ${e.data.place}`, leave: `${who} left ${e.data.place}`, sos: `${who} sent an SOS`, crash: `${who} may have been in a crash`,
            checkin: `${who} checked in`, low_battery: `${who}'s battery is low (${e.data.battery}%)`, join: `${who} joined`,
            journey_start: `${who} is on the way to ${e.data.destination}`, journey_end: `${who} finished a journey`,
          };
          return <Row key={e.id} title={text[e.kind] ?? `${who}: ${e.kind}`} subtitle={ago(e.created_at)} />;
        })}
      </Group>
      <Button title="Leave circle" variant="outline" onPress={leave} />
    </ScreenFrame>
  );
}
