import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Sheet, type SheetItem } from '@/components/chat/Sheet';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Group, Row, SectionTitle, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import { useAppLock } from '@/lib/appLock';
import { useDecoy } from '@/lib/decoy';
import { mediaUsage, wipeChatMedia } from '@/lib/chat/media';
import { useChats } from '@/lib/chat/store';
import { changes, PROFILES, type Change, type Profile } from '@/lib/privacy/profiles';
import { applyProfile, savePrivacy, usePrivacy } from '@/lib/privacy/store';
import { radius, type, useTheme } from '@/theme';
import { BIOMETRY } from '@/lib/biometry';

type Rules = { rules: Record<string, { audience: string }> };

const HELP = {
  screenshots: ['Block screenshots', 'Android blocks screenshots and screen recording. iPhone hides the app in recordings and the app switcher, and newer iOS versions blank screenshots. No app can stop someone photographing the screen with another camera.'],
  blur: ['Blur photos', 'Photos and videos stay blurred in chats until you tap them, so nobody reads them over your shoulder.'],
  relock: ['Lock again after', `How long you can leave Within before locked and hidden chats ask for your ${BIOMETRY} or passcode again.`],
  archive: ['Archive quiet chats', 'Chats with nothing new for this long move to Archived when you open the app. Pinned and unread chats stay.'],
  schedule: ['Scheduled profile', 'Switches to a profile during these hours. It takes effect when you open the app: nothing runs in the background.'],
  encryption: ['How your data is protected', 'Chat messages, photos, voice notes and files are end-to-end encrypted when everyone in the chat uses a current Within: only your phones can open them. A phone you sign in on later cannot read older messages. Calls, live location, stickers, broadcast lists, profile details and who messaged whom are not end-to-end encrypted. This encryption has not been independently audited. Deleting for everyone removes the message from the service and from phones that next connect; copies people saved or photographed remain.'],
} as const;

const mb = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`);

export default function PrivacyCenter() {
  const t = useTheme();
  const router = useRouter();
  const privacy = usePrivacy();
  const lock = useAppLock();
  const covered = useDecoy((s) => s.active);
  const rooms = useChats((s) => s.rooms);
  const prefs = useChats((s) => s.prefs);
  const [usage, setUsage] = useState({ files: 0, bytes: 0 });
  const [preview, setPreview] = useState<{ profile: Profile; list: Change[] } | null>(null);
  const [menu, setMenu] = useState<{ title: string; items: SheetItem[] } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setUsage(mediaUsage());
    lock.load();
  }, []);

  const all = Object.values(rooms);
  const counts: [string, number, string][] = [
    ['Locked', all.filter((r) => r.mine.locked).length, 'lock-closed'],
    ['Hidden', all.filter((r) => r.mine.hidden).length, 'eye-off'],
    ['Archived', all.filter((r) => r.mine.archived).length, 'archive'],
    ['Disappearing', all.filter((r) => r.settings.disappear_seconds).length, 'timer'],
  ];

  const look = async (profile: Profile) => {
    try {
      const r = await api.get<Rules>('/v1/privacy');
      const current = { rules: Object.fromEntries(Object.entries(r.rules).map(([k, v]) => [k, v.audience])), prefs: { ...prefs }, device: { screenshots: privacy.screenshots, blurMedia: privacy.blurMedia, relockMinutes: privacy.relockMinutes } };
      setPreview({ profile, list: changes(current, profile) });
    } catch {
      Alert.alert('Could not load your settings', 'Check your connection.');
    }
  };

  const apply = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      await applyProfile(preview.profile);
      setPreview(null);
    } catch (e) {
      Alert.alert('Could not apply everything', e instanceof Error ? e.message : 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const info = (key: keyof typeof HELP) => (
    <Pressable onPress={() => Alert.alert(HELP[key][0], HELP[key][1])} hitSlop={10} accessibilityLabel={`About ${HELP[key][0]}`}>
      <Ionicons name="information-circle-outline" size={20} color={t.textDim} />
    </Pressable>
  );
  const choose = <T extends string | number>(title: string, options: [string, T][], current: T, set: (v: T) => void) =>
    setMenu({ title, items: options.map(([label, v]) => ({ label, selected: v === current, onPress: () => set(v) })) });
  const picker = (key: keyof typeof HELP, value: string, open: () => void) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Pressable onPress={open} hitSlop={8}><Text style={[type.small, { color: t.accent, fontWeight: '700' }]}>{value}</Text></Pressable>
      {info(key)}
    </View>
  );

  const schedule = privacy.schedules[0];
  const profileName = (id: string) => PROFILES.find((p) => p.id === id)?.name ?? id;

  return (
    <ScreenFrame title="Privacy centre">
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {counts.map(([label, n, icon]) => (
          <View key={label} style={{ flex: 1, backgroundColor: t.surface, borderRadius: radius.md, padding: 10, alignItems: 'center', gap: 3 }}>
            <Ionicons name={`${icon}-outline` as never} size={18} color={t.accent} />
            <Text style={[type.h1, { color: t.text }]}>{n}</Text>
            <Text numberOfLines={1} style={[type.tiny, { color: t.textDim }]}>{label}</Text>
          </View>
        ))}
      </View>

      <SectionTitle>Profiles</SectionTitle>
      <Group>
        {PROFILES.map((p) => {
          const on = (privacy.scheduled ?? privacy.profile) === p.id;
          return <Row key={p.id} icon={on ? 'radio-button-on' : 'radio-button-off'} title={p.name} subtitle={on && privacy.scheduled ? 'On by schedule' : p.about} onPress={() => void look(p)} />;
        })}
        <Row
          icon="time"
          title="Schedule"
          subtitle={schedule ? `${profileName(schedule.profile)}, ${schedule.from}:00 to ${schedule.to}:00${schedule.weekdaysOnly ? ', weekdays' : ''}` : 'None'}
          right={info('schedule')}
          onPress={() => setMenu({ title: 'Use a profile at set times', items: [
            { label: 'Work, weekdays 9:00 to 18:00', onPress: () => savePrivacy({ schedules: [{ profile: 'work', from: 9, to: 18, weekdaysOnly: true }] }) },
            { label: 'Discreet, every night 22:00 to 7:00', onPress: () => savePrivacy({ schedules: [{ profile: 'discreet', from: 22, to: 7, weekdaysOnly: false }] }) },
            { label: 'Maximum, every night 23:00 to 7:00', onPress: () => savePrivacy({ schedules: [{ profile: 'maximum', from: 23, to: 7, weekdaysOnly: false }] }) },
            { label: 'No schedule', onPress: () => savePrivacy({ schedules: [] }) },
          ] })}
        />
      </Group>

      <SectionTitle>On this phone</SectionTitle>
      <Group>
        {lock.available ? <Row icon="finger-print" title="Lock the app" subtitle={`${BIOMETRY} or passcode to open Within`} right={<Toggle value={lock.enabled} onChange={(v) => void lock.setEnabled(v)} />} /> : null}
        <Row icon="scan" title="Block screenshots" right={picker('screenshots', { allow: 'Off', chats: 'In chats', app: 'Whole app' }[privacy.screenshots], () => choose('Block screenshots', [['Off', 'allow'], ['In chats', 'chats'], ['Whole app', 'app']], privacy.screenshots, (screenshots) => savePrivacy({ screenshots })))} />
        <Row icon="water" title="Blur photos until tapped" right={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><Toggle value={privacy.blurMedia} onChange={(blurMedia) => savePrivacy({ blurMedia })} />{info('blur')}</View>} />
        <Row icon="lock-closed" title="Lock again after" right={picker('relock', privacy.relockMinutes === 0 ? 'Leaving' : `${privacy.relockMinutes} min`, () => choose('Lock again after', [['Leaving the app', 0], ['1 minute', 1], ['5 minutes', 5], ['30 minutes', 30]], privacy.relockMinutes, (relockMinutes) => savePrivacy({ relockMinutes })))} />
        <Row icon="archive" title="Archive quiet chats" right={picker('archive', privacy.autoArchiveDays ? `${privacy.autoArchiveDays} days` : 'Never', () => choose('Archive after no new messages for', [['Never', 0], ['14 days', 14], ['30 days', 30], ['90 days', 90]], privacy.autoArchiveDays, (autoArchiveDays) => savePrivacy({ autoArchiveDays })))} />
      </Group>

      <SectionTitle>What others see, and reaching you</SectionTitle>
      <Group>
        <Row icon="eye" title="Visibility, receipts and who can reach me" subtitle="Setting by setting, with exceptions per person" onPress={() => router.push('/settings/chat-privacy')} />
        <Row icon="notifications" title="On your lock screen now" subtitle={{ full: 'Asha: Reached home 🏡', name: 'Asha: New message', hidden: 'Within: New message' }[prefs.notification_content]} />
        <Row icon="location" title="Location sharing and bubbles" onPress={() => router.push('/safety')} />
        <Row icon="ban" title="Blocked people" onPress={() => router.push('/settings/privacy')} />
      </Group>

      <SectionTitle>Account and data</SectionTitle>
      <Group>
        <Row icon="phone-portrait" title="Signed-in devices" subtitle="See them and sign them out" onPress={() => router.push('/settings/account')} />
        <Row
          icon="folder"
          title="Downloaded media"
          subtitle={`${usage.files} files, ${mb(usage.bytes)}`}
          right={usage.files ? <Button title="Clear" size="sm" variant="soft" onPress={() => Alert.alert('Remove downloaded media?', 'It downloads again when you open it.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => { wipeChatMedia(); setUsage(mediaUsage()); } }])} /> : undefined}
        />
        <Row icon="download" title="Export or delete my data" onPress={() => router.push('/settings/account')} />
        {!covered ? <Row icon="keypad" title="Second space" subtitle="A code that shows only chosen chats" onPress={() => router.push('/settings/decoy' as never)} /> : null}
        <Row icon="shield-checkmark" title="How your data is protected" onPress={() => Alert.alert(HELP.encryption[0], HELP.encryption[1])} />
      </Group>

      <Sheet visible={!!menu} onClose={() => setMenu((m) => (m === menu ? null : m))} title={menu?.title} items={menu?.items} />
      <Sheet visible={!!preview} onClose={() => setPreview(null)} title={preview ? `${preview.profile.name}: what changes` : ''}>
        <View style={{ paddingHorizontal: 18, gap: 8 }}>
          {preview?.list.length === 0 ? <Text style={{ color: t.textDim }}>Your settings already match this profile.</Text> : null}
          {preview?.list.map((c) => (
            <View key={c.label} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
              <Text style={[type.small, { color: t.text, flex: 1 }]}>{c.label}</Text>
              <Text style={[type.small, { color: t.textDim }]}>{c.from} → <Text style={{ color: t.accent, fontWeight: '700' }}>{c.to}</Text></Text>
            </View>
          ))}
          <Text style={[type.tiny, { color: t.textDim, fontWeight: '400' }]}>Exceptions you set for particular people are kept.</Text>
          <Button title="Apply" variant="accent" loading={busy} onPress={apply} disabled={!preview?.list.length} style={{ marginVertical: 8 }} />
        </View>
      </Sheet>
    </ScreenFrame>
  );
}
