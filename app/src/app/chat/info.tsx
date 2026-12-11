import { Ionicons } from '@expo/vector-icons';
import { API_URL } from '@/lib/config';
import { LinearGradient } from 'expo-linear-gradient';
import { clearCustomWallpaper, setCustomWallpaper, themeOf, THEMES, WALLPAPERS } from '@/lib/chat/look';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import { SecurityCode } from '@/components/chat/Security';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Share, Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { ChatAvatar } from '@/components/chat/ChatAvatar';
import { PeopleSheet } from '@/components/chat/PeopleSheet';
import { Sheet, type SheetItem } from '@/components/chat/Sheet';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Group, Row, SectionTitle, TextField, Toggle } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api, uploadMedia } from '@/lib/api';
import { preparePhoto } from '@/lib/chat/media';
import { setRoomPrefs, syncChats, useChats } from '@/lib/chat/store';
import { roomTitle } from '@/lib/chat/text';
import type { ChatRoom, RoomMember } from '@/lib/chat/types';
import { type, useTheme } from '@/theme';
import { BIOMETRY } from '@/lib/biometry';

const TIMERS: [string, number][] = [['Off', 0], ['24 hours', 86_400], ['7 days', 604_800], ['90 days', 7_776_000]];
const SLOW: [string, number][] = [['Off', 0], ['10 seconds', 10], ['30 seconds', 30], ['1 minute', 60], ['5 minutes', 300], ['1 hour', 3600]];
const ROLE_COLORS: [string, string][] = [['Rose', '#C2467A'], ['Blue', '#3E7BE0'], ['Green', '#2E8F6B'], ['Amber', '#B06A1B'], ['Violet', '#7A4FA3']];

type Choice = { title: string; items: SheetItem[] } | null;

export default function ChatInfo() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const router = useRouter();
  const me = useChats((s) => s.me);
  const room = useChats((s) => s.rooms[id]);
  const detail = useQuery(() => api.get<{ room: { invite_code: string | null } }>(`/v1/rooms/${id}`), [id]);
  const requests = useQuery(() => (room?.kind === 'group' && room.mine.role === 'admin' ? api.get<{ id: string; display_name: string }[]>(`/v1/rooms/${id}/requests`) : Promise.resolve([])), [id, room?.mine.role]);
  const [name, setName] = useState<string | null>(null);
  const [about, setAbout] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [role, setRole] = useState('');
  const [adding, setAdding] = useState(false);
  const [choice, setChoice] = useState<Choice>(null);
  const [look, setLook] = useState<'theme' | 'wall' | null>(null);
  const [wallVersion, setWallVersion] = useState(0);
  const pickPhoto = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [9, 16] });
    const a = r.assets?.[0];
    if (!a) return;
    try {
      await setCustomWallpaper(id, a.uri);
      setWallVersion((n) => n + 1);
      prefs({ look: { ...room.mine.look, wallpaper: 'custom' } });
    } catch {
      Alert.alert('Could not use that photo', 'Try another one.');
    }
  };

  if (!room) return <ScreenFrame title="Chat info">{null}</ScreenFrame>;
  const group = room.kind === 'group';
  const admin = group && room.mine.role === 'admin';
  const canEdit = group && (admin || room.settings.edit_policy === 'all');
  const other = room.kind === 'dm' ? room.members.find((m) => m.id !== me) : undefined;
  const code = detail.data?.room.invite_code;
  const link = code ? `${API_URL}/g/${code}` : '';

  const run = (p: Promise<unknown>) => p.then(() => syncChats()).catch((e) => Alert.alert('Could not save', e.message));
  const patch = (body: object) => run(api.patch(`/v1/rooms/${id}`, body));
  const prefs = (p: Parameters<typeof setRoomPrefs>[1]) => void setRoomPrefs(id, p).catch((e) => Alert.alert('Could not save', e.message));
  const choose = <T extends string | number>(title: string, options: [string, T][], current: T, apply: (v: T) => void) =>
    setChoice({ title, items: options.map(([label, value]) => ({ label, selected: value === current, onPress: () => apply(value) })) });
  const policy = (title: string, key: keyof ChatRoom['settings']) =>
    choose(title, [['Everyone', 'all'], ['Admins only', 'admins']], room.settings[key] as string, (v) => patch({ [key]: v }));
  const policyText = (v: string) => (v === 'all' ? 'Everyone' : 'Admins only');

  const photo = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
    const a = r.assets?.[0];
    if (!a) return;
    const p = await preparePhoto(a.uri, a.width, a.height);
    await run(uploadMedia(p.uri, 'image/jpeg', 'avatar').then((key) => api.patch(`/v1/rooms/${id}`, { avatar_key: key })));
  };

  const memberMenu = (m: RoomMember) => {
    if (m.id === me) return;
    setChoice({
      title: m.name,
      items: [
        { label: 'View profile', icon: 'person-outline', onPress: () => router.push(`/profile/${m.id}`) },
        { label: 'Privacy for this person', icon: 'shield-outline', onPress: () => router.push(`/settings/chat-privacy?person=${m.id}`) },
        ...(admin
          ? ([
              { label: m.role === 'admin' ? 'Remove as admin' : 'Make admin', icon: 'ribbon-outline', onPress: () => void run(api.patch(`/v1/rooms/${id}/members/${m.id}`, { role: m.role === 'admin' ? 'member' : 'admin' })) },
              ...room.roles.map((r) => {
                const has = m.role_ids.includes(r.id);
                return { label: `${has ? 'Remove' : 'Give'} role: ${r.name}`, icon: 'pricetag-outline', onPress: () => void run(api.patch(`/v1/rooms/${id}/members/${m.id}`, { role_ids: has ? m.role_ids.filter((x) => x !== r.id) : [...m.role_ids, r.id] })) } as SheetItem;
              }),
              { label: 'Remove from group', icon: 'person-remove-outline', danger: true, onPress: () => void run(api.del(`/v1/rooms/${id}/members/${m.id}`)) },
            ] as SheetItem[])
          : []),
      ],
    });
  };

  return (
    <ScreenFrame title={group ? 'Group info' : 'Chat info'} keyboard>
      <View style={{ alignItems: 'center', gap: 8 }}>
        <Pressable onPress={canEdit ? photo : other ? () => router.push(`/profile/${other.id}`) : undefined} accessibilityLabel={canEdit ? 'Change group photo' : 'Photo'}>
          <ChatAvatar room={room} me={me} size={104} />
        </Pressable>
        <Text style={[type.h1, { color: t.text }]}>{roomTitle(room, me)}</Text>
        {room.description ? <Text style={[type.small, { color: t.textDim, textAlign: 'center' }]}>{room.description}</Text> : null}
      </View>

      {canEdit ? (
        <View style={{ gap: 10 }}>
          <TextField label="Group name" icon="people-outline" value={name ?? room.name} onChangeText={setName} />
          <TextField label="Description" icon="document-text-outline" value={about ?? room.description} onChangeText={setAbout} placeholder="What is this group for?" />
          {name !== null || about !== null ? <Button title="Save" variant="soft" size="md" onPress={() => { void patch({ name: name ?? undefined, description: about ?? undefined }); setName(null); setAbout(null); }} /> : null}
        </View>
      ) : null}

      <SecurityCode room={room} me={me} />
      <SectionTitle>This chat</SectionTitle>
      <Group>
        <Row icon="notifications-off" title="Mute" subtitle={room.mine.muted_until ? 'Muted' : 'Notifications on'} right={<Toggle value={!!room.mine.muted_until} onChange={(v) => prefs({ mute_minutes: v ? -1 : 0 })} />} />
        {group ? <Row icon="at" title="Notify only when mentioned" right={<Toggle value={room.mine.mentions_only} onChange={(v) => prefs({ mentions_only: v })} />} /> : null}
        <Row icon="lock-closed" title="Lock chat" subtitle={`${BIOMETRY} or passcode to open`} right={<Toggle value={room.mine.locked} onChange={(v) => prefs({ locked: v })} />} />
        <Row icon="eye-off" title="Hide chat" subtitle="Only in the secret folder" right={<Toggle value={room.mine.hidden} onChange={(v) => prefs({ hidden: v })} />} />
        <Row icon="chatbox-ellipses" title="Previews" subtitle={{ full: 'Name and message', name: 'Name only', none: 'Nothing' }[room.mine.preview]} onPress={() => choose('What lists and notifications show', [['Name and message', 'full'], ['Name only', 'name'], ['Nothing', 'none']], room.mine.preview, (preview) => prefs({ preview }))} />
        <Row icon="scan" title="Block screenshots here" subtitle="As far as your phone allows" right={<Toggle value={!!(room.mine.look as { secure?: boolean }).secure} onChange={(v) => prefs({ look: { ...room.mine.look, secure: v } as ChatRoom['mine']['look'] })} />} />
        <Row icon="copy" title="Use these settings in other chats" onPress={() => setChoice({ title: 'Copy lock, previews, mute and screenshot blocking to', items: (['All chats', 'All groups', 'All direct chats'] as const).map((label) => ({ label, onPress: () => {
          const targets = Object.values(useChats.getState().rooms).filter((r) => r.id !== id && (label === 'All chats' || (label === 'All groups' ? r.kind !== 'dm' : r.kind === 'dm')));
          Alert.alert(`Change ${targets.length} chats?`, undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Change', onPress: () => targets.forEach((r) => void setRoomPrefs(r.id, { locked: room.mine.locked, preview: room.mine.preview, mentions_only: room.mine.mentions_only, mute_minutes: room.mine.muted_until ? -1 : 0, look: { ...r.mine.look, secure: (room.mine.look as { secure?: boolean }).secure } as ChatRoom['mine']['look'] }).catch(() => {})) }]);
        } })) })} />
        <Row icon="color-palette" title="Chat theme" subtitle={themeOf(room.mine.look.theme).name} onPress={() => setLook('theme')} />
        <Row icon="image" title="Wallpaper" subtitle={room.mine.look.wallpaper === 'custom' ? 'Your photo' : (WALLPAPERS[room.mine.look.wallpaper ?? 'sand']?.name ?? 'Sand')} onPress={() => setLook('wall')} />
        <Row icon="timer" title="Disappearing messages" subtitle={TIMERS.find((x) => x[1] === room.settings.disappear_seconds)?.[0] ?? 'On'} onPress={group && !canEdit ? undefined : () => choose('New messages disappear after', TIMERS, room.settings.disappear_seconds, (v) => patch({ disappear_seconds: v }))} />
        {other ? <Row icon="shield-checkmark" title="Privacy for this person" onPress={() => router.push(`/settings/chat-privacy?person=${other.id}`)} /> : null}
        <Row icon="star" title="Starred messages" onPress={() => router.push('/chat/folder?kind=starred')} />
      </Group>

      {admin ? (
        <>
          <SectionTitle>Permissions</SectionTitle>
          <Group>
            <Row icon="send" title="Who can send" subtitle={policyText(room.settings.send_policy)} onPress={() => policy('Who can send messages', 'send_policy')} />
            <Row icon="create" title="Who can edit info and pin" subtitle={policyText(room.settings.edit_policy)} onPress={() => policy('Who can edit', 'edit_policy')} />
            <Row icon="person-add" title="Who can add people" subtitle={policyText(room.settings.add_policy)} onPress={() => policy('Who can add people', 'add_policy')} />
            <Row icon="at" title="Who can mention everyone" subtitle={policyText(room.settings.mention_all)} onPress={() => policy('Who can use @everyone', 'mention_all')} />
            <Row icon="hourglass" title="Slow mode" subtitle={SLOW.find((x) => x[1] === room.settings.slow_seconds)?.[0] ?? `${room.settings.slow_seconds}s`} onPress={() => choose('Members wait between messages', SLOW, room.settings.slow_seconds, (v) => patch({ slow_seconds: v }))} />
            <Row icon="checkmark-done" title="Approve people who use the link" right={<Toggle value={room.settings.invite_approval} onChange={(v) => void patch({ invite_approval: v })} />} />
          </Group>

          <SectionTitle>Invite link</SectionTitle>
          <Group>
            {code ? (
              <>
                <Row icon="link" title="Share link" subtitle={link} onPress={() => void Share.share({ message: `Join “${room.name}” on Within: ${link}` })} />
                <Row icon="copy" title="Copy link" onPress={() => void Clipboard.setStringAsync(link)} />
                <Row icon="close-circle" title="Turn off link" onPress={() => void api.del(`/v1/rooms/${id}/invite`).then(detail.refetch)} />
              </>
            ) : (
              <Row icon="link" title="Create invite link" onPress={() => void api.post(`/v1/rooms/${id}/invite`).then(detail.refetch)} />
            )}
            {(requests.data ?? []).map((p) => (
              <Row key={p.id} title={p.display_name} subtitle="Asks to join" onPress={() => setChoice({ title: p.display_name, items: [
                { label: 'Let in', icon: 'checkmark-outline', onPress: () => void run(api.post(`/v1/rooms/${id}/requests/${p.id}`)).then(requests.refetch) },
                { label: 'Decline', icon: 'close-outline', danger: true, onPress: () => void run(api.del(`/v1/rooms/${id}/requests/${p.id}`)).then(requests.refetch) },
              ] })} />
            ))}
          </Group>

          <SectionTitle>Topics</SectionTitle>
          <Group>
            {room.topics.map((x) => (
              <Row key={x.id} icon="chatbubbles" title={x.name} subtitle={x.admin_only ? 'Only admins post' : 'Everyone posts'} onPress={() => setChoice({ title: x.name, items: [{ label: 'Delete topic', icon: 'trash-outline', danger: true, onPress: () => void run(api.del(`/v1/rooms/${id}/topics/${x.id}`)) }] })} />
            ))}
          </Group>
          <TextField label="New topic" icon="add-circle-outline" value={topic} onChangeText={setTopic} placeholder="Trip plans" />
          {topic.trim() ? <Button title="Add topic" variant="soft" size="md" onPress={() => setChoice({ title: 'Who posts in it?', items: [false, true].map((adminOnly) => ({ label: adminOnly ? 'Only admins' : 'Everyone', onPress: () => { void run(api.post(`/v1/rooms/${id}/topics`, { name: topic.trim(), admin_only: adminOnly })); setTopic(''); } })) })} /> : null}

          <SectionTitle>Roles</SectionTitle>
          <Group>
            {room.roles.map((r) => (
              <Row key={r.id} icon="pricetag" title={r.name} subtitle="Mention it with @" onPress={() => setChoice({ title: r.name, items: [{ label: 'Delete role', icon: 'trash-outline', danger: true, onPress: () => void run(api.del(`/v1/rooms/${id}/roles/${r.id}`)) }] })} />
            ))}
          </Group>
          <TextField label="New role" icon="add-circle-outline" value={role} onChangeText={setRole} placeholder="Drivers" />
          {role.trim() ? <Button title="Add role" variant="soft" size="md" onPress={() => setChoice({ title: 'Role colour', items: ROLE_COLORS.map(([label, color]) => ({ label, onPress: () => { void run(api.post(`/v1/rooms/${id}/roles`, { name: role.trim(), color })); setRole(''); } })) })} /> : null}
        </>
      ) : null}

      <SectionTitle action={group && (admin || room.settings.add_policy === 'all') ? <Text style={[type.small, { color: t.accent, fontWeight: '800' }]} onPress={() => setAdding(true)}>Add</Text> : undefined}>{`${room.members.length} people`}</SectionTitle>
      <Group>
        {room.members.map((m) => (
          <Row
            key={m.id}
            title={m.id === me ? 'You' : m.name}
            subtitle={[m.role === 'admin' && group ? 'Admin' : `@${m.username}`, ...room.roles.filter((r) => m.role_ids.includes(r.id)).map((r) => r.name)].join(' · ')}
            onPress={m.id === me ? undefined : () => memberMenu(m)}
            right={<Avatar name={m.name} avatarKey={m.avatar_key} size={34} />}
          />
        ))}
      </Group>

      {group ? (
        <Button title="Leave group" variant="outline" onPress={() => Alert.alert('Leave this group?', undefined, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Leave', style: 'destructive', onPress: () => void run(api.del(`/v1/rooms/${id}/members/${me}`)).then(() => router.dismissAll()) },
        ])} />
      ) : null}
      {other ? (
        <Button title={`Block ${other.name}`} variant="outline" onPress={() => Alert.alert(`Block ${other.name}?`, 'They cannot message or call you.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Block', style: 'destructive', onPress: () => void run(api.post('/v1/blocks', { user_id: other.id })).then(() => router.dismissAll()) },
        ])} />
      ) : null}

      <PeopleSheet
        visible={adding}
        title="Add people"
        exclude={room.members.map((m) => m.id)}
        onClose={() => setAdding(false)}
        onDone={(ids) => ids.length && api.post<{ needs_invite: string[] }>(`/v1/rooms/${id}/members`, { user_ids: ids })
          .then((r) => { if (r.needs_invite.length) Alert.alert('Send them the link', 'Some people only join groups they choose to. Share the invite link with them.'); return syncChats(); })
          .catch((e) => Alert.alert('Could not add', e.message))}
      />
      <Sheet visible={!!choice} onClose={() => setChoice((c) => (c === choice ? null : c))} title={choice?.title} items={choice?.items} />
      <Sheet visible={look === 'theme'} onClose={() => setLook(null)} title="Chat theme">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, padding: 18, justifyContent: 'center' }}>
          {THEMES.map((th) => (
            <Pressable key={th.id} onPress={() => { prefs({ look: { ...room.mine.look, theme: th.id } }); setLook(null); }} accessibilityLabel={th.name} style={{ alignItems: 'center', gap: 6 }}>
              <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: th.swatch, borderWidth: 3, borderColor: themeOf(room.mine.look.theme).id === th.id ? t.text : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {themeOf(room.mine.look.theme).id === th.id ? <Ionicons name="checkmark" size={26} color="#fff" /> : null}
              </View>
              <Text style={{ color: t.text, fontSize: 12 }}>{th.name}</Text>
            </Pressable>
          ))}
        </View>
      </Sheet>
      <Sheet visible={look === 'wall'} onClose={() => setLook(null)} title="Wallpaper">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, padding: 18, justifyContent: 'center' }}>
          {Object.entries(WALLPAPERS).map(([key, w]) => (
            <Pressable key={key} onPress={() => { prefs({ look: { ...room.mine.look, wallpaper: key } }); setLook(null); }} accessibilityLabel={w.name} style={{ alignItems: 'center', gap: 6 }}>
              <View style={{ width: 62, height: 88, borderRadius: 14, overflow: 'hidden', borderWidth: 3, borderColor: (room.mine.look.wallpaper ?? 'sand') === key ? t.accent : t.border }}>
                {w.light.length > 1 ? <LinearGradient colors={w.light as [string, string]} style={{ flex: 1 }} /> : <View style={{ flex: 1, backgroundColor: w.light[0] }} />}
              </View>
              <Text style={{ color: t.text, fontSize: 12 }}>{w.name}</Text>
            </Pressable>
          ))}
        </View>
        <Row icon="images" title="Choose from your photos" onPress={() => { setLook(null); setTimeout(() => void pickPhoto(), 400); }} />
        {room.mine.look.wallpaper === 'custom' ? <Row icon="trash-outline" title="Remove my photo" onPress={() => { clearCustomWallpaper(id); setWallVersion((n) => n + 1); prefs({ look: { ...room.mine.look, wallpaper: 'sand' } }); setLook(null); }} /> : null}
      </Sheet>
    </ScreenFrame>
  );
}
