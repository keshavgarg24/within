import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { PeopleSheet } from '@/components/chat/PeopleSheet';
import { Sheet, type SheetItem } from '@/components/chat/Sheet';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Group, ListSkeleton, Row, SectionTitle, TextField, Toggle } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { archiveLocked, hasSecretCode, setArchiveLocked, setSecretCode, unlock } from '@/lib/chat/lock';
import { setPrefs, syncChats, useChats } from '@/lib/chat/store';
import type { ChatPrefs } from '@/lib/chat/types';
import { usePeople } from '@/store/people';
import { BIOMETRY } from '@/lib/biometry';

type Audience = 'everyone' | 'contacts' | 'only' | 'except' | 'nobody';
type Privacy = { rules: Record<string, { audience: Audience; people: string[] }>; overrides: Record<string, Record<string, boolean>> };
type Icon = Parameters<typeof Row>[0]['icon'];

const SETTINGS: [string, [string, string, Icon][]][] = [
  ['What people see about me', [['online', 'When I am online', 'ellipse'], ['last_seen', 'Last seen', 'time'], ['profile_photo', 'Profile photo', 'person-circle'], ['about', 'About and status', 'information-circle']]],
  ['While we chat', [['read_receipts', 'When I read a message', 'checkmark-done'], ['delivered_receipts', 'When a message reaches me', 'checkmark'], ['typing', 'When I am typing', 'ellipsis-horizontal'], ['recording', 'When I am recording', 'mic'], ['voice_played', 'When I play a voice message', 'play']]],
  ['Who can reach me', [['message_me', 'Send me messages', 'chatbubble'], ['call_me', 'Call me', 'call'], ['add_to_groups', 'Add me to groups', 'people']]],
  ['What people can do with my messages', [['forward_my_messages', 'Forward them', 'arrow-redo'], ['copy_my_messages', 'Copy the text', 'copy'], ['save_my_media', 'Save my photos and files', 'download']]],
];

const AUDIENCES: [Audience, string][] = [['everyone', 'Everyone'], ['contacts', 'My spaces and friends'], ['except', 'Everyone except…'], ['only', 'Only these people…'], ['nobody', 'Nobody']];

/** Every chat privacy choice in one place; with ?person= it sets exceptions for just that person. */
export default function ChatPrivacy() {
  const { person } = useLocalSearchParams<{ person?: string }>();
  const router = useRouter();
  const people = usePeople();
  const prefs = useChats((s) => s.prefs);
  const q = useQuery(() => api.get<Privacy>('/v1/privacy'), []);
  const [menu, setMenu] = useState<{ title: string; items: SheetItem[] } | null>(null);
  const [picking, setPicking] = useState<{ key: string; audience: 'only' | 'except' } | null>(null);
  const [archive, setArchive] = useState(false);
  const [code, setCode] = useState('');
  const [hasCode, setHasCode] = useState(false);

  useEffect(() => {
    people.load();
    archiveLocked().then(setArchive);
    hasSecretCode().then(setHasCode);
  }, []);

  const save = (p: Promise<unknown>) => p.then(() => q.refetch()).then(() => syncChats()).catch((e) => Alert.alert('Could not save', e.message));
  const pref = (p: Partial<ChatPrefs>) => void setPrefs(p).catch(() => Alert.alert('Could not save', 'Check your connection.'));
  const rule = (key: string) => q.data?.rules[key];

  const describe = (key: string) => {
    if (person) {
      const o = q.data?.overrides[person]?.[key];
      return o === undefined ? 'Follows my general setting' : o ? 'Always allowed' : 'Never allowed';
    }
    const r = rule(key);
    if (!r) return '';
    if (r.audience === 'only') return `Only ${r.people.length} people`;
    if (r.audience === 'except') return `Everyone except ${r.people.length}`;
    return AUDIENCES.find((a) => a[0] === r.audience)![1];
  };

  const change = (key: string, title: string) => {
    if (person) {
      const current = q.data?.overrides[person]?.[key];
      const set = (v: boolean | null) => void save(api.put(`/v1/privacy/people/${person}`, { overrides: { [key]: v } }));
      return setMenu({ title, items: [
        { label: 'Follow my general setting', selected: current === undefined, onPress: () => set(null) },
        { label: 'Always allow', selected: current === true, onPress: () => set(true) },
        { label: 'Never allow', selected: current === false, onPress: () => set(false) },
      ] });
    }
    setMenu({ title, items: AUDIENCES.map(([audience, label]) => ({
      label,
      selected: rule(key)?.audience === audience,
      onPress: () => (audience === 'only' || audience === 'except' ? setTimeout(() => setPicking({ key, audience }), 50) : void save(api.put(`/v1/privacy/rules/${key}`, { audience }))),
    })) });
  };

  return (
    <ScreenFrame title={person ? `Privacy for ${people.name(person)}` : 'Chat privacy'} onRefresh={q.refetch} keyboard>
      {q.loading && !q.data ? <ListSkeleton rows={4} /> : null}
      {q.data
        ? SETTINGS.map(([section, rows]) => [
            <SectionTitle key={`${section}-title`}>{section}</SectionTitle>,
            <Group key={section}>
              {rows.map(([key, title, icon]) => (
                <Row key={key} icon={icon} title={title} subtitle={describe(key)} onPress={() => change(key, title)} />
              ))}
            </Group>,
          ])
        : null}

      {!person ? (
        <>
          <SectionTitle>Notifications</SectionTitle>
          <Group>
            <Row
              icon="notifications"
              title="What a notification shows"
              subtitle={{ full: 'Name and message', name: 'Name only', hidden: 'Neither' }[prefs.notification_content]}
              onPress={() => setMenu({ title: 'On the lock screen', items: ([['full', 'Name and message'], ['name', 'Name only'], ['hidden', 'Neither']] as const).map(([v, label]) => ({ label, selected: prefs.notification_content === v, onPress: () => pref({ notification_content: v }) })) })}
            />
            <Row icon="at" title="Mentions break through mute" right={<Toggle value={prefs.mentions_override_mute} onChange={(v) => pref({ mentions_override_mute: v })} />} />
          </Group>

          <SectionTitle>Behaviour</SectionTitle>
          <Group>
            <Row icon="eye-off" title="Read quietly" subtitle="Send read receipts only once you reply" right={<Toggle value={prefs.read_on_reply} onChange={(v) => pref({ read_on_reply: v })} />} />
            <Row icon="archive" title="Keep chats archived" subtitle="A new message does not bring them back" right={<Toggle value={prefs.keep_archived} onChange={(v) => pref({ keep_archived: v })} />} />
            <Row icon="link" title="Link previews" subtitle="Your phone fetches the page to show its title" right={<Toggle value={prefs.link_previews} onChange={(v) => pref({ link_previews: v })} />} />
            <Row icon="call" title="Silence unknown callers" right={<Toggle value={prefs.silence_unknown_callers} onChange={(v) => pref({ silence_unknown_callers: v })} />} />
          </Group>

          <SectionTitle>Locks on this phone</SectionTitle>
          <Group>
            <Row icon="lock-closed" title="Lock the archive" subtitle={`${BIOMETRY} or passcode to open archived chats`} right={<Toggle value={archive} onChange={async (v) => { if (await unlock('archive-setting', 'Change the archive lock')) { await setArchiveLocked(v); setArchive(v); } }} />} />
            <Row icon="finger-print" title="App lock and blocked people" onPress={() => router.push('/settings/privacy')} />
          </Group>

          <SectionTitle>Secret code for hidden chats</SectionTitle>
          <TextField label={hasCode ? 'Change code' : 'Set a code'} icon="key-outline" value={code} onChangeText={setCode} placeholder="Type it in chat search to open them" secureTextEntry autoCapitalize="none" />
          {code.length >= 4 ? <Button title="Save code" variant="soft" size="md" onPress={async () => { if (await unlock('code-setting', 'Change the secret code')) { await setSecretCode(code); setCode(''); setHasCode(true); } }} /> : null}
          {hasCode ? <Button title="Remove code" variant="outline" size="md" onPress={async () => { if (await unlock('code-setting', 'Remove the secret code')) { await setSecretCode(null); setHasCode(false); } }} /> : null}
        </>
      ) : null}

      <Sheet visible={!!menu} onClose={() => setMenu((m) => (m === menu ? null : m))} title={menu?.title} items={menu?.items} />
      <PeopleSheet
        visible={!!picking}
        title={picking?.audience === 'only' ? 'Only these people' : 'Everyone except'}
        selected={picking && rule(picking.key)?.audience === picking.audience ? rule(picking.key)?.people : []}
        onClose={() => setPicking(null)}
        onDone={(ids) => picking && void save(api.put(`/v1/privacy/rules/${picking.key}`, { audience: picking.audience, people: ids }))}
      />
    </ScreenFrame>
  );
}
