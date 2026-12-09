import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CircleHeader } from '@/components/CircleHeader';
import { SosButton } from '@/components/SosButton';
import { Banner, Button, Card, Chip, Group, Row, SectionTitle } from '@/components/ui';
import { useCircle } from '@/hooks/useCircle';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { clock } from '@/lib/format';
import { realtime } from '@/lib/realtime';
import { endActivity } from '@/lib/system';
import { currentPoint } from '@/lib/tracking';
import { useAuth } from '@/store/auth';
import { useToasts } from '@/store/toasts';
import { TAB_BAR_SPACE, type, useTheme } from '@/theme';
import type { Contact, Journey } from '@/types';

export default function Safety() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ do?: string }>();
  const me = useAuth((s) => s.me)!;
  const { circle, circles, members, refetch } = useCircle();
  const contacts = useQuery(() => api.get<Contact[]>('/v1/me/emergency-contacts'), []);
  const journeys = useQuery(() => (circle ? api.get<Journey[]>(`/v1/circles/${circle.id}/journeys`) : Promise.resolve([] as Journey[])), [circle?.id]);
  const [bubbleKm, setBubbleKm] = useState(2);
  const mine = members.find((m) => m.user.id === me.id);

  useEffect(() => {
    const off = realtime.on('event', () => void journeys.refetch());
    return () => void off();
  }, [circle?.id]);

  const checkIn = async () => {
    if (!circle) return;
    const p = await currentPoint();
    try {
      await api.post(`/v1/circles/${circle.id}/checkin`, { lat: p?.lat, lng: p?.lng, message: "I'm safe" });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      useToasts.getState().push({ title: 'Checked in', body: `${circle.name} knows you are safe.`, icon: 'checkmark-circle' });
    } catch {
      useToasts.getState().push({ title: 'Could not check in', body: 'Check your connection.', icon: 'cloud-offline', tone: 'danger' });
    }
  };

  // Siri: "check in with Within"
  useEffect(() => {
    if (params.do !== 'checkin' || !circle) return;
    router.setParams({ do: '' });
    checkIn();
  }, [params.do, circle?.id]);

  const bubble = async (minutes: number) => {
    if (!circle) return;
    const p = minutes ? await currentPoint() : null;
    if (minutes && !p) return Alert.alert('Allow location first');
    // offset the centre so the bubble does not give away where you are inside it
    const off = (bubbleKm * 500) / 111320;
    await api.put(`/v1/circles/${circle.id}/bubble`, p ? { minutes, radius: bubbleKm * 1000, lat: p.lat + (Math.random() - 0.5) * off, lng: p.lng + (Math.random() - 0.5) * off } : { minutes: 0 });
    refetch();
  };

  const pause = async (minutes: number) => {
    if (!circle) return;
    await api.put(`/v1/circles/${circle.id}/sharing`, { sharing: minutes < 0, minutes: Math.max(0, minutes) });
    refetch();
    useToasts.getState().push({ title: minutes < 0 ? 'Sharing is on' : 'Sharing paused', body: minutes > 0 ? `It resumes automatically in ${minutes >= 60 ? minutes / 60 + ' h' : minutes + ' min'}.` : undefined, icon: minutes < 0 ? 'eye' : 'eye-off' });
  };

  const askCheckIn = async (uid: string, name: string) => {
    if (!circle) return;
    try {
      await api.post(`/v1/circles/${circle.id}/members/${uid}/checkin-request`);
      useToasts.getState().push({ title: 'Asked', body: `${name} will get a check-in request.`, icon: 'paper-plane' });
    } catch {
      useToasts.getState().push({ title: 'Try again in a few minutes', icon: 'time' });
    }
  };

  const sharing = mine?.sharing ?? true;
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CircleHeader circles={circles} circle={circle} />
      <ScrollView style={{ marginTop: insets.top + 68 }} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: TAB_BAR_SPACE + 20 }} showsVerticalScrollIndicator={false}>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
          <SosButton size={76} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[type.h1, { color: t.text }]}>Emergency</Text>
            <Text style={[type.small, { color: t.textDim }]}>Tap SOS to start a 10 second countdown. Your circles get your location when it ends.</Text>
          </View>
        </Card>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Card onPress={checkIn} style={{ flex: 1, gap: 8, alignItems: 'flex-start' }}>
            <Ionicons name="checkmark-circle" size={30} color={t.success} />
            <Text style={[type.h2, { color: t.text }]}>I'm safe</Text>
            <Text style={[type.small, { color: t.textDim }]}>Check in with {circle?.name ?? 'your circle'}</Text>
          </Card>
          <Card onPress={() => router.push('/journey')} style={{ flex: 1, gap: 8, alignItems: 'flex-start' }}>
            <Ionicons name="navigate-circle" size={30} color={t.accent} />
            <Text style={[type.h2, { color: t.text }]}>Walk me home</Text>
            <Text style={[type.small, { color: t.textDim }]}>Share a journey or a safe walk</Text>
          </Card>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Card onPress={() => router.push(`/meetup?circle=${circle?.id ?? ''}`)} style={{ flex: 1, gap: 8, alignItems: 'flex-start' }}>
            <Ionicons name="flag" size={28} color={t.warning} />
            <Text style={[type.h2, { color: t.text }]}>Meet up</Text>
            <Text style={[type.small, { color: t.textDim }]}>Everyone's travel time to a place</Text>
          </Card>
          <Card onPress={() => router.push('/share-links')} style={{ flex: 1, gap: 8, alignItems: 'flex-start' }}>
            <Ionicons name="link" size={28} color={t.accent} />
            <Text style={[type.h2, { color: t.text }]}>Live link</Text>
            <Text style={[type.small, { color: t.textDim }]}>Let anyone follow you for a while</Text>
          </Card>
        </View>

        {journeys.data?.length ? <SectionTitle>On the way</SectionTitle> : null}
        {journeys.data?.map((j) => (
          <Card key={j.id} style={{ gap: 8 }}>
            <Text style={[type.h2, { color: t.text }]}>
              {j.user_id === me.id ? 'You are' : (members.find((m) => m.user.id === j.user_id)?.user.display_name ?? 'Someone') + ' is'} heading to {j.name}
            </Text>
            {j.eta_at ? <Text style={[type.small, { color: t.textDim }]}>Expected {clock(j.eta_at)}</Text> : null}
            <Button
              title={j.user_id === me.id ? 'End journey' : 'Follow on map'}
              variant="soft"
              size="md"
              onPress={() => {
                if (j.user_id !== me.id) return router.push(`/member/${j.user_id}`);
                api.del(`/v1/journeys/${j.id}`).then(() => { endActivity(me.id); journeys.refetch(); });
              }}
            />
          </Card>
        ))}

        <SectionTitle>Your privacy</SectionTitle>
        <Card style={{ gap: 12 }}>
          <Text style={[type.h2, { color: t.text }]}>{sharing ? 'You are sharing your location' : 'Sharing is paused'}</Text>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {sharing ? (
              <>
                <Chip label="Pause 1 h" icon="pause" onPress={() => pause(60)} />
                <Chip label="Pause 8 h" onPress={() => pause(480)} />
                <Chip label="Until I resume" onPress={() => pause(0)} />
              </>
            ) : (
              <Chip label="Resume now" icon="play" selected onPress={() => pause(-1)} />
            )}
          </View>
        </Card>
        <Card style={{ gap: 12 }}>
          <Text style={[type.h2, { color: t.text }]}>Bubble</Text>
          <Text style={[type.small, { color: t.textDim }]}>
            {mine?.bubble ? `Your circle sees only an area until ${clock(mine.bubble.until)}.` : 'Share only an approximate area for a while. SOS or a crash pops it.'}
          </Text>
          {mine?.bubble ? (
            <Button title="Pop my bubble" onPress={() => bubble(0)} />
          ) : (
            <>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[1, 2, 5, 10].map((k) => <Chip key={k} label={`${k} km`} selected={bubbleKm === k} onPress={() => setBubbleKm(k)} />)}
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[1, 3, 6].map((h) => <Button key={h} title={`${h} h`} variant="soft" size="md" disabled={!circle} onPress={() => bubble(h * 60)} style={{ flex: 1 }} />)}
              </View>
            </>
          )}
        </Card>

        {members.length > 1 ? (
          <>
            <SectionTitle>Ask someone to check in</SectionTitle>
            <Group>
              {members.filter((m) => m.user.id !== me.id).map((m) => (
                <Row key={m.user.id} title={m.user.display_name} subtitle="Sends a request with an I'm OK button" right={<Button title="Ask" variant="soft" size="sm" onPress={() => askCheckIn(m.user.id, m.user.display_name)} />} />
              ))}
            </Group>
          </>
        ) : null}

        <SectionTitle>Driving safety</SectionTitle>
        <Group>
          <Row icon="car-sport" tint={t.success} title="Crash detection" subtitle="On while you drive. A 30 second countdown alerts your circles." right={<Ionicons name="checkmark-circle" size={28} color={t.success} />} />
          <Row icon="speedometer" title="Speed alerts" subtitle={circle?.settings.speed_alert_kmh ? `Admins are told above ${circle.settings.speed_alert_kmh} km/h` : 'Circle admins can set one in circle settings'} onPress={circle ? () => router.push(`/circle/${circle.id}`) : undefined} />
        </Group>

        <SectionTitle>Family safety assist</SectionTitle>
        <Group>
          <Row icon="call" title="Emergency contacts" subtitle={`${contacts.data?.length ?? 0} contacts added`} onPress={() => router.push('/contacts')} />
        </Group>
        {!circle ? <Banner tone="info" title="Create a circle to use safety features" action="Create one" onAction={() => router.push('/join')} /> : null}
      </ScrollView>
    </View>
  );
}
