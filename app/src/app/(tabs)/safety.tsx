import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CircleHeader } from '@/components/CircleHeader';
import { Button, Card, Chip, Row } from '@/components/ui';
import { useCircle } from '@/hooks/useCircle';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { clock } from '@/lib/format';
import { realtime } from '@/lib/realtime';
import { currentPoint } from '@/lib/tracking';
import { endActivity } from '@/lib/system';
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

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <CircleHeader circles={circles} circle={circle} />
      <ScrollView style={{ marginTop: insets.top + 64 }} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: TAB_BAR_SPACE }}>
        <Text style={[type.h1, { color: t.text }]}>Emergency</Text>
        <Card style={{ gap: 12 }}>
          <Button title="SOS" icon="warning" variant="danger" onPress={() => router.push('/sos')} />
          <Button title="I'm safe: check in" icon="checkmark-circle" variant="soft" onPress={checkIn} disabled={!circle} />
        </Card>

        <Text style={[type.h1, { color: t.text }]}>Driving safety</Text>
        <Card style={{ padding: 4 }}>
          <Row icon="car-sport" title="Crash detection" subtitle="On while you drive. A 30 second countdown alerts your circles." right={<Ionicons name="checkmark-circle" size={30} color={t.success} />} />
          <Row icon="navigate" title="Share my journey" subtitle="Your circle follows you live until you arrive" onPress={() => router.push('/journey')} />
        </Card>
        {journeys.data?.map((j) => (
          <Card key={j.id} style={{ gap: 8 }}>
            <Text style={[type.h2, { color: t.text }]}>{members.find((m) => m.user.id === j.user_id)?.user.display_name ?? 'Someone'} → {j.name}</Text>
            {j.eta_at ? <Text style={[type.small, { color: t.textDim }]}>Expected {clock(j.eta_at)}</Text> : null}
            <Button
              title={j.user_id === me.id ? 'End journey' : 'Follow on map'}
              variant="soft"
              onPress={() => {
                if (j.user_id !== me.id) return router.push(`/member/${j.user_id}`);
                api.del(`/v1/journeys/${j.id}`).then(() => { endActivity(me.id); journeys.refetch(); });
              }}
            />
          </Card>
        ))}

        <Text style={[type.h1, { color: t.text }]}>Bubble</Text>
        <Card style={{ gap: 12 }}>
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
                {[1, 3, 6].map((h) => <Button key={h} title={`${h}h`} variant="soft" disabled={!circle} onPress={() => bubble(h * 60)} style={{ flex: 1, height: 46 }} />)}
              </View>
            </>
          )}
        </Card>

        <Text style={[type.h1, { color: t.text }]}>Family safety assist</Text>
        <Card style={{ padding: 4 }}>
          <Row icon="call" title="Emergency contacts" subtitle={`${contacts.data?.length ?? 0} contacts added`} onPress={() => router.push('/contacts')} />
        </Card>
      </ScrollView>
    </View>
  );
}
