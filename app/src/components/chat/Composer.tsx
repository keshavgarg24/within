import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { currentPoint, sendPoints, startTracking } from '@/lib/tracking';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Alert, BackHandler, Keyboard, Pressable, ScrollView, Switch, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { KeyboardEvents, useKeyboardState, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Reanimated, { useAnimatedStyle } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/lib/api';
import { getKv, setKv } from '@/lib/chat/db';
import { preparePhoto } from '@/lib/chat/media';
import { useChats } from '@/lib/chat/store';
import { clockTime, dropLast, firstLink, keptMentions, mentionQuery } from '@/lib/chat/text';
import type { ChatMessage, ChatRoom, Draft, Meta } from '@/lib/chat/types';
import { realtime } from '@/lib/realtime';
import { useFlag } from '@/store/flags';
import { usePeople } from '@/store/people';
import { BRAND, useTheme, z } from '@/theme';
import { allEmoji } from '@/lib/emoji/data';
import { loadSaved } from '@/lib/emoji/saved';
import { Picker } from './Picker';
import { Sheet, type SheetItem } from './Sheet';
import { useVoiceRecorder } from './VoiceNote';

type Mention = { id: string; label: string; type: 'user' | 'role' | 'all' };

type Props = {
  room: ChatRoom;
  me: string;
  topic: string | null;
  replyTo: ChatMessage | null;
  editing: ChatMessage | null;
  onCancelContext(): void;
  onSend(d: Draft): void;
  onSchedule(d: Draft, at: Date): void;
  onEdit(m: ChatMessage, body: string): void;
};

/** Reads the page's title for a link preview. The sender's phone fetches it, so recipients never contact the site. */
async function linkPreview(url: string): Promise<Meta['link']> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 2500);
  try {
    const res = await fetch(url, { signal: abort.signal, headers: { accept: 'text/html' } });
    const html = (await res.text()).slice(0, 120_000);
    const tag = (p: string) => new RegExp(`<meta[^>]+(?:property|name)=["']${p}["'][^>]+content=["']([^"']*)["']`, 'i').exec(html)?.[1];
    const title = tag('og:title') ?? /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
    return title ? { url, title: title.trim().slice(0, 200), text: (tag('og:description') ?? tag('description'))?.slice(0, 300) } : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

const scheduleTimes = (): [string, Date][] => {
  const at = (days: number, hour: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const list: [string, Date][] = [['In 15 minutes', later(15)], ['In 1 hour', later(60)], ['In 3 hours', later(180)], ['Tonight at 9 pm', at(0, 21)], ['Tomorrow at 8 am', at(1, 8)], ['Tomorrow at 6 pm', at(1, 18)], ['At midnight', at(1, 0)], ['In one week', at(7, 9)]];
  return list.filter(([, d]) => d.getTime() > Date.now() + 60_000);
};

/** The keyboard's height as last seen on this phone, so the emoji panel can be exactly that tall from the start. */
let knownKeyboard = 0;

export function Composer({ room, me, topic, replyTo, editing, onCancelContext, onSend, onSchedule, onEdit }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const [cursor, setCursor] = useState(0);
  const [picked, setPicked] = useState<Mention[]>([]);
  const [panel, setPanel] = useState(false);
  const [sheet, setSheet] = useState<'attach' | 'location' | 'send' | 'schedule' | 'poll' | 'contact' | null>(null);
  const [poll, setPoll] = useState({ question: '', options: ['', ''], multi: false });
  const [locked, setLocked] = useState(false);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const lastTyping = useRef(0);
  const lockedRef = useRef(false);
  const cancelled = useRef(false);
  const snapsOn = useFlag('snaps');
  const people = usePeople();
  const previews = useChats((s) => s.prefs.link_previews);
  const draftKey = `draft:${room.id}`;
  const saveDraft = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { height: screen } = useWindowDimensions();
  const typingOnKeys = useKeyboardState((s) => s.isVisible);
  // The emoji panel takes exactly the space the keyboard does, using the height the keyboard last had on this phone, so
  // switching between them never moves the conversation. (It used to be sized from whether the keyboard was still visible,
  // so it opened small and then grew.) While its own search box is being typed in, it is short so the keyboard fits too.
  const [kbHeight, setKbHeight] = useState(knownKeyboard || Math.min(360, Math.max(260, screen * 0.38)));
  const [searching, setSearching] = useState(false);
  const [pickerReady, setPickerReady] = useState(false);
  const keyboard = useReanimatedKeyboardAnimation();
  const SEARCH_H = Math.min(240, screen * 0.3);
  const panelFull = Math.max(260, Math.min(kbHeight, screen * 0.5));
  const panelStyle = useAnimatedStyle(() => ({
    height: !panel ? 0 : searching ? SEARCH_H : Math.max(0, panelFull + keyboard.height.value),
  }));
  useEffect(() => {
    if (!knownKeyboard) getKv<number>('keyboard_height').then((h) => { if (h && h > 200) { knownKeyboard = h; setKbHeight(h); } }).catch(() => {});
    const sub = KeyboardEvents.addListener('keyboardDidShow', (e) => {
      const h = Math.round(e.height);
      if (h > 200 && h !== knownKeyboard) {
        knownKeyboard = h;
        setKbHeight(h);
        setKv('keyboard_height', h).catch(() => {});
      }
      // the panel stays until the keyboard is fully up, then gets out of the way (unless the keyboard is for its own search)
      if (!searchingRef.current) setPanel(false);
    });
    return () => sub.remove();
  }, []);
  const searchingRef = useRef(false);
  searchingRef.current = searching;

  // the emoji list and the saved keyboard data are made ready while the chat opens, so the panel opens at once
  useEffect(() => {
    const task = setTimeout(() => {
      void loadSaved();
      allEmoji();
      setPickerReady(true); // built behind the scenes, so the panel is already complete the first time it opens
    }, 700);
    return () => clearTimeout(task);
  }, []);

  // Android's back closes the emoji panel before it leaves the chat
  useEffect(() => {
    if (!panel) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPanel(false);
      return true;
    });
    return () => sub.remove();
  }, [panel]);

  // emoji go where the cursor is
  const insert = (e: string) => {
    const at = Math.min(cursor, text.length);
    change(text.slice(0, at) + e + text.slice(at));
    setCursor(at + e.length);
  };
  const erase = () => {
    const at = Math.min(cursor, text.length);
    const left = dropLast(text.slice(0, at));
    change(left + text.slice(at));
    setCursor(left.length);
  };

  const base = (): Partial<Draft> => ({ reply_to: replyTo?.id ?? null, topic_id: topic });

  const voice = useVoiceRecorder((r) => {
    onSend({ ...base(), kind: 'voice', meta: { duration: r.duration, waveform: r.waveform }, file: { uri: r.uri, mime: 'audio/mp4', purpose: 'chat' } });
  });

  useEffect(() => {
    getKv<string>(draftKey).then((d) => d && setText(d)).catch(() => {});
  }, [draftKey]);
  useEffect(() => {
    if (editing) {
      setText(editing.body);
      input.current?.focus();
    }
  }, [editing]);
  useEffect(() => {
    if (replyTo) input.current?.focus();
  }, [replyTo]);

  // the "recording..." hint other people see
  useEffect(() => {
    if (!voice.recording) return;
    realtime.send('recording', { room_id: room.id });
    const i = setInterval(() => realtime.send('recording', { room_id: room.id }), 2500);
    return () => clearInterval(i);
  }, [voice.recording, room.id]);

  const change = (v: string) => {
    setText(v);
    // saved a moment after the last key, not on every one
    if (!editing) {
      if (saveDraft.current) clearTimeout(saveDraft.current);
      saveDraft.current = setTimeout(() => setKv(draftKey, v).catch(() => {}), 500);
    }
    if (v && Date.now() - lastTyping.current > 2500) {
      lastTyping.current = Date.now();
      realtime.send('typing', { room_id: room.id });
    }
  };

  // Stable callbacks for the emoji and sticker panel: it is memoized, so typing a letter never re-renders it.
  const latest = useRef({ text, cursor, base, onSend, change });
  latest.current = { text, cursor, base, onSend, change };
  const insertStable = useCallback((e: string) => {
    const { text: t0, cursor: c0, change: ch } = latest.current;
    const at = Math.min(c0, t0.length);
    ch(t0.slice(0, at) + e + t0.slice(at));
    setCursor(at + e.length);
  }, []);
  const eraseStable = useCallback(() => {
    const { text: t0, cursor: c0, change: ch } = latest.current;
    const at = Math.min(c0, t0.length);
    const left = dropLast(t0.slice(0, at));
    ch(left + t0.slice(at));
    setCursor(left.length);
  }, []);
  const sendPicked = useCallback((d: Draft) => latest.current.onSend({ ...latest.current.base(), ...d }), []);

  const clear = () => {
    setText('');
    setPicked([]);
    setKv(draftKey, '').catch(() => {});
  };

  const textDraft = async (extra: Partial<Draft> = {}): Promise<Draft> => {
    const body = text.trim();
    const link = previews ? firstLink(body) : null;
    const preview = link ? await linkPreview(link) : undefined;
    return { ...base(), kind: 'text', body, ...keptMentions(body, picked), meta: preview ? { link: preview } : undefined, ...extra };
  };

  const submit = async (silent = false, expiresIn = 0) => {
    if (!text.trim()) return;
    if (editing) {
      onEdit(editing, text.trim());
      clear();
      return;
    }
    const draft = textDraft({ ...(silent ? { meta: { silent: true } } : {}), ...(expiresIn ? { expires_in: expiresIn } : {}) });
    clear();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onSend(await draft);
  };

  const photo = (source: 'library' | 'camera', snap = false) =>
    takePhoto(source, snap).catch(() => Alert.alert('Could not use that', 'The photo or video could not be read. Try another one.'));
  const takePhoto = async (source: 'library' | 'camera', snap: boolean) => {
    if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      return Alert.alert('Camera is off', 'Allow the camera in Settings to take photos.');
    }
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: snap ? ['images'] : ['images', 'videos'], quality: 1, videoMaxDuration: 120, videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium, videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720, selectionLimit: 10, allowsMultipleSelection: source === 'library' && !snap };
    const r = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    for (const a of r.assets ?? []) {
      if (a.type === 'video') {
        if ((a.fileSize ?? 0) > 50e6) {
          Alert.alert('That video is too large', 'Videos can be up to 50 MB.');
          continue;
        }
        onSend({ ...base(), kind: 'video', meta: { w: a.width, h: a.height, duration: (a.duration ?? 0) / 1000 }, file: { uri: a.uri, mime: a.mimeType ?? 'video/mp4', purpose: 'chat' } });
      } else {
        const p = await preparePhoto(a.uri, a.width, a.height);
        onSend({ ...base(), kind: snap ? 'snap' : 'image', view_once: snap, meta: snap ? undefined : { w: p.w, h: p.h, thumb: p.thumb }, file: { uri: p.uri, mime: 'image/jpeg', purpose: snap ? 'snap' : 'chat' } });
      }
    }
  };

  const documentFile = () => pickFile().catch(() => Alert.alert('Could not use that file', 'Try another one.'));
  const pickFile = async () => {
    const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    const a = r.assets?.[0];
    if (!a) return;
    if ((a.size ?? 0) > 50e6) return Alert.alert('That file is too large', 'Files can be up to 50 MB.');
    const known = /^(image\/(jpeg|png|webp|gif|heic)|video\/(mp4|quicktime)|audio\/(mp4|aac|mpeg|x-m4a)|application\/(pdf|zip|msword|vnd\.[\w.-]+)|text\/(plain|csv))$/;
    const mime = a.mimeType && known.test(a.mimeType) ? a.mimeType : 'application/octet-stream';
    onSend({ ...base(), kind: 'file', meta: { name: a.name, size: a.size, mime }, file: { uri: a.uri, mime, purpose: 'chat' } });
  };

  const sendLocation = async (minutes?: number) => {
    if (!(await Location.requestForegroundPermissionsAsync()).granted) return Alert.alert('Location is off', 'Allow location in Settings to share it.');
    try {
      const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      onSend({ ...base(), kind: 'location', body: `${p.coords.latitude.toFixed(6)},${p.coords.longitude.toFixed(6)}`, meta: minutes ? { live: { minutes } } : undefined });
      if (minutes) {
        // the dot follows the phone's normal location updates
        await startTracking().catch(() => {});
        const point = await currentPoint();
        if (point) await sendPoints([point]).catch(() => {});
      }
    } catch {
      Alert.alert('Could not find you', 'Check that location is switched on and try again.');
    }
  };
  const live = (minutes: number) =>
    Alert.alert('Share live location?', 'People in this chat can follow you on the map until the time is up or you stop. Live location is not end-to-end encrypted.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Share', onPress: () => void sendLocation(minutes) },
    ]);
  const places: SheetItem[] = [
    { label: 'Where I am now', icon: 'location-outline', onPress: () => void sendLocation() },
    { label: 'Live for 15 minutes', icon: 'navigate-outline', onPress: () => live(15) },
    { label: 'Live for 1 hour', icon: 'navigate-outline', onPress: () => live(60) },
    { label: 'Live for 8 hours', icon: 'navigate-outline', onPress: () => live(480) },
  ];

  const attach: SheetItem[] = [
    { label: 'Photos and videos', icon: 'images-outline', onPress: () => void photo('library') },
    { label: 'Camera', icon: 'camera-outline', onPress: () => void photo('camera') },
    ...(snapsOn ? [{ label: 'Snap (view once)', icon: 'flame-outline', onPress: () => void photo('camera', true) } as SheetItem] : []),
    { label: 'Document', icon: 'document-outline', onPress: () => void documentFile() },
    { label: 'Location', icon: 'location-outline', onPress: () => setSheet('location') },
    { label: 'Contact', icon: 'person-outline', onPress: () => { people.load(); setSheet('contact'); } },
    { label: 'Poll', icon: 'stats-chart-outline', onPress: () => setSheet('poll') },
  ];

  // ---- mentions ----
  const at = room.kind === 'dm' ? null : mentionQuery(text, cursor);
  const suggestions: Mention[] = at
    ? [
        ...(room.settings.mention_all === 'all' || room.mine.role === 'admin' ? [{ id: 'all', label: 'everyone', type: 'all' as const }] : []),
        ...room.roles.map((r) => ({ id: r.id, label: r.name, type: 'role' as const })),
        ...room.members.filter((m) => m.id !== me).map((m) => ({ id: m.id, label: m.name, type: 'user' as const })),
      ].filter((s) => s.label.toLowerCase().startsWith(at.query)).slice(0, 8)
    : [];
  const mention = (s: Mention) => {
    const next = `${text.slice(0, at!.start)}@${s.label} ${text.slice(cursor)}`;
    setPicked((p) => [...p.filter((x) => x.id !== s.id), s]);
    change(next);
    setCursor(at!.start + s.label.length + 2);
  };

  // ---- hold to record, slide left to cancel, slide up to keep recording hands-free ----
  const hold = Gesture.Pan()
    .runOnJS(true)
    .activateAfterLongPress(180)
    .onStart(() => {
      lockedRef.current = false;
      cancelled.current = false;
      setLocked(false);
      void voice.start();
    })
    .onUpdate((e) => {
      if (e.translationY < -70 && !lockedRef.current) {
        lockedRef.current = true;
        setLocked(true);
        Haptics.selectionAsync().catch(() => {});
      }
      if (e.translationX < -90 && !cancelled.current && !lockedRef.current) {
        cancelled.current = true;
        void voice.cancel();
      }
    })
    .onEnd(() => {
      if (!lockedRef.current && !cancelled.current) void voice.stop();
    });

  const canSend = room.settings.send_policy === 'all' || room.mine.role === 'admin' || room.kind !== 'group';
  const topicInfo = room.topics.find((x) => x.id === topic);
  if (!canSend || (topicInfo?.admin_only && room.mine.role !== 'admin')) {
    return <Text style={{ color: t.textDim, textAlign: 'center', padding: 14, paddingBottom: insets.bottom + 14, backgroundColor: t.surface }}>Only admins can send messages here</Text>;
  }

  const context = editing ?? replyTo;
  const round = { width: z(45), height: z(45), borderRadius: z(23), backgroundColor: BRAND, alignItems: 'center', justifyContent: 'center' } as const;

  return (
    <View style={{ backgroundColor: t.surface, borderTopWidth: 1, borderTopColor: t.border }}>
      {suggestions.length ? (
        <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, padding: 8 }}>
          {suggestions.map((s) => (
            <Pressable key={s.id} onPress={() => mention(s)} style={{ backgroundColor: t.primarySoft, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 }}>
              <Text style={{ color: t.text, fontWeight: '600' }}>@{s.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {context ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 8 }}>
          <Ionicons name={editing ? 'create-outline' : 'arrow-undo-outline'} size={18} color={t.accent} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.accent, fontSize: 12, fontWeight: '700' }}>{editing ? 'Editing' : `Replying to ${room.members.find((m) => m.id === context.sender_id)?.name ?? ''}`}</Text>
            <Text numberOfLines={1} style={{ color: t.textDim, fontSize: 13 }}>{context.body || 'Attachment'}</Text>
          </View>
          <Pressable onPress={() => { if (editing) clear(); onCancelContext(); }} hitSlop={10} accessibilityLabel="Cancel">
            <Ionicons name="close" size={20} color={t.textDim} />
          </Pressable>
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, padding: 8, paddingBottom: panel || typingOnKeys ? 8 : Math.max(insets.bottom, 8) }}>
        {voice.recording ? (
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, height: 44, paddingHorizontal: 8 }}>
            <Ionicons name="ellipse" size={11} color={t.danger} />
            <Text style={{ color: t.text, fontSize: 16, fontVariant: ['tabular-nums'] }}>{clockTime(voice.seconds)}</Text>
            {locked ? (
              <Pressable onPress={() => { setLocked(false); void voice.cancel(); }} style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ color: t.danger, fontWeight: '700' }}>Cancel</Text>
              </Pressable>
            ) : (
              <Text numberOfLines={1} adjustsFontSizeToFit style={{ flex: 1, color: t.textDim, textAlign: 'center' }}>‹ slide to cancel · up to lock</Text>
            )}
          </View>
        ) : (
          <>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'flex-end', backgroundColor: t.bg, borderRadius: z(23), paddingHorizontal: 4, borderWidth: 1, borderColor: t.border }}>
              <Pressable
                onPress={() => {
                  setPickerReady(true);
                  if (panel) {
                    setSearching(false);
                    input.current?.focus(); // the panel hands over to the keyboard as it rises
                  } else {
                    setPanel(true);
                    Keyboard.dismiss();
                  }
                }}
                accessibilityLabel={panel ? 'Show keyboard' : 'Emoji, stickers and GIFs'}
                style={{ width: z(38), height: z(43), alignItems: 'center', justifyContent: 'center' }}
              >
                <Ionicons name={panel ? 'keypad-outline' : 'happy-outline'} size={z(24)} color={t.textDim} />
              </Pressable>
              <TextInput
                ref={input}
                value={text}
                onChangeText={change}
                onSelectionChange={(e) => setCursor(e.nativeEvent.selection.end)}
                placeholder={room.settings.disappear_seconds ? 'Disappearing message' : 'Message'}
                placeholderTextColor={t.textDim}
                multiline
                underlineColorAndroid="transparent"
                textAlignVertical="center"
                style={{ flex: 1, maxHeight: 130, minHeight: z(43), paddingHorizontal: 4, paddingTop: z(11), paddingBottom: z(10), color: t.text, fontSize: z(17) }}
              />
              {!editing ? (
                <>
                  <Pressable onPress={() => setSheet('attach')} accessibilityLabel="Attach" style={{ width: z(36), height: z(43), alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="attach" size={z(24)} color={t.textDim} />
                  </Pressable>
                  {!text ? (
                    <Pressable onPress={() => void photo('camera')} accessibilityLabel="Take a photo" style={{ width: z(36), height: z(43), alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="camera-outline" size={z(23)} color={t.textDim} />
                    </Pressable>
                  ) : null}
                </>
              ) : null}
            </View>
          </>
        )}
        {text.trim() || editing ? (
          <Pressable onPress={() => void submit()} onLongPress={() => !editing && setSheet('send')} accessibilityLabel="Send. Long press for more ways to send" style={round}>
            <Ionicons name={editing ? 'checkmark' : 'send'} size={20} color="#fff" />
          </Pressable>
        ) : locked && voice.recording ? (
          <Pressable onPress={() => { setLocked(false); void voice.stop(); }} accessibilityLabel="Send voice message" style={round}>
            <Ionicons name="send" size={20} color="#fff" />
          </Pressable>
        ) : (
          <GestureDetector gesture={hold}>
            <View accessible accessibilityLabel="Hold to record a voice message" style={[round, voice.recording && { transform: [{ scale: 1.25 }] }]}>
              <Ionicons name="mic" size={22} color="#fff" />
            </View>
          </GestureDetector>
        )}
      </View>

      {pickerReady ? (
        <Reanimated.View style={[{ overflow: 'hidden' }, panelStyle]} pointerEvents={panel ? 'auto' : 'none'}>
          <View style={{ height: searching ? SEARCH_H : panelFull, paddingBottom: searching ? 0 : insets.bottom }}>
            <Picker height={(searching ? SEARCH_H : panelFull) - (searching ? 0 : insets.bottom)} onEmoji={insertStable} onBackspace={eraseStable} onSend={sendPicked} onSearching={setSearching} />
          </View>
        </Reanimated.View>
      ) : null}

      <Sheet visible={sheet === 'location'} title="Share location" onClose={() => setSheet((s) => (s === 'location' ? null : s))} items={places} />
      <Sheet visible={sheet === 'attach'} onClose={() => setSheet((s) => (s === 'attach' ? null : s))} items={attach} />
      <Sheet
        visible={sheet === 'send'}
        onClose={() => setSheet((s) => (s === 'send' ? null : s))}
        items={[
          { label: 'Schedule for later', icon: 'time-outline', onPress: () => setSheet('schedule') },
          { label: 'Send without a notification', icon: 'notifications-off-outline', onPress: () => void submit(true) },
          { label: 'Disappear after 1 hour', icon: 'timer-outline', onPress: () => void submit(false, 3600) },
          { label: 'Disappear after 24 hours', icon: 'timer-outline', onPress: () => void submit(false, 86_400) },
        ]}
      />
      <Sheet
        visible={sheet === 'schedule'}
        title="Send later"
        onClose={() => setSheet(null)}
        items={scheduleTimes().map(([label, date]) => ({
          label,
          detail: date.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }),
          onPress: () => {
            void textDraft().then((d) => onSchedule(d, date));
            clear();
          },
        }))}
      />
      <Sheet
        visible={sheet === 'contact'}
        title="Share a contact"
        onClose={() => setSheet(null)}
        items={Object.values(people.byId).filter((p) => p.id !== me).map((p) => ({ label: p.display_name, detail: `@${p.username}`, onPress: () => onSend({ ...base(), kind: 'contact', meta: { contact: { user_id: p.id, name: p.display_name } } }) }))}
      />
      <Sheet visible={sheet === 'poll'} title="New poll" onClose={() => setSheet(null)}>
        <View style={{ paddingHorizontal: 18, gap: 8 }}>
          {[
            <TextInput key="q" value={poll.question} onChangeText={(q) => setPoll({ ...poll, question: q })} placeholder="Ask a question" placeholderTextColor={t.textDim} style={{ color: t.text, fontSize: 17, borderBottomWidth: 1, borderColor: t.border, paddingVertical: 8 }} />,
            ...poll.options.map((o, i) => (
              <TextInput
                key={i}
                value={o}
                onChangeText={(v) => {
                  const options = poll.options.map((x, j) => (j === i ? v : x));
                  if (v && i === options.length - 1 && options.length < 12) options.push('');
                  setPoll({ ...poll, options });
                }}
                placeholder={`Option ${i + 1}`}
                placeholderTextColor={t.textDim}
                style={{ color: t.text, fontSize: 16, backgroundColor: t.bg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 }}
              />
            )),
          ]}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ color: t.text }}>Allow more than one answer</Text>
            <Switch value={poll.multi} onValueChange={(multi) => setPoll({ ...poll, multi })} trackColor={{ true: BRAND }} />
          </View>
          <Pressable
            onPress={() => {
              const options = poll.options.map((o) => o.trim()).filter(Boolean);
              if (!poll.question.trim() || options.length < 2) return Alert.alert('Almost there', 'A poll needs a question and two options.');
              onSend({ ...base(), kind: 'poll', meta: { poll: { question: poll.question.trim(), options, multi: poll.multi } } });
              setPoll({ question: '', options: ['', ''], multi: false });
              setSheet(null);
            }}
            style={{ backgroundColor: BRAND, borderRadius: 14, alignItems: 'center', padding: 14 }}
          >
            <Text style={{ color: '#fff', fontWeight: '700' }}>Send poll</Text>
          </Pressable>
        </View>
      </Sheet>
    </View>
  );
}
