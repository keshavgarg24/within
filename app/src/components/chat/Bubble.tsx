import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as Linking from 'expo-linking';
import { memo, useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { isCached, useLocalMedia } from '@/lib/chat/media';
import { useChats } from '@/lib/chat/store';
import { usePrivacy } from '@/lib/privacy/store';
import { animatedUrl, ANIMATED_PACK, GIPHY_PACK, giphyStickerUrl } from '@/lib/chat/stickers';
import { emojiImage } from '@/lib/emoji/providers';
import { useFlags } from '@/store/flags';
import { PhraseCard } from './PhraseCard';
import { bigEmojiCount, quickPhrase, callText, clockTime, gifUrl, systemText, type Tick } from '@/lib/chat/text';
import type { ChatMessage, ChatRoom } from '@/lib/chat/types';
import { clock } from '@/lib/format';
import { themeOf } from '@/lib/chat/look';
import { useTheme, z } from '@/theme';
import { StickerArt } from './StickerArt';
import { VoiceBubble } from './VoiceNote';

export type BubbleActions = {
  open(m: ChatMessage): void;
  menu(m: ChatMessage): void;
  reply(m: ChatMessage): void;
  jump(id: number): void;
  vote(m: ChatMessage, options: number[]): void;
  played(m: ChatMessage): void;
};

export type BubbleProps = {
  message: ChatMessage;
  room: ChatRoom;
  me: string;
  tick: Tick | null;
  first: boolean; // first of a run from the same sender
  starred: boolean;
  highlighted: boolean;
  selected: boolean;
  selecting: boolean;
  locked?: boolean;
  /** The message this one quotes is locked on this phone. */
  quoteLocked?: boolean;
  actions: BubbleActions;
};

const nameColors = ['#C2467A', '#3E7BE0', '#2E8F6B', '#B06A1B', '#7A4FA3', '#B24A3A', '#0F8B8D'];
export const colorFor = (id: string) => nameColors[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % nameColors.length]!;

export function Ticks({ tick, dim }: { tick: Tick; dim: string }) {
  if (tick === 'sending') return <Ionicons name="time-outline" size={13} color={dim} />;
  if (tick === 'failed') return <Ionicons name="alert-circle" size={14} color="#D92D45" />;
  return <Ionicons name={tick === 'sent' ? 'checkmark' : 'checkmark-done'} size={15} color={tick === 'read' ? '#2F9BE0' : dim} />;
}

function Photo({ message, mine, onPress, onLongPress }: { message: ChatMessage; mine: boolean; onPress(): void; onLongPress(): void }) {
  const ext = message.kind === 'gif' ? '.gif' : '.jpg';
  const auto = useChats((s) => s.prefs.auto_download);
  const blur = usePrivacy((s) => s.blurMedia);
  const [asked, setAsked] = useState(false);
  const [seen, setSeen] = useState(false);
  // with auto-download off, a photo is fetched only once it is tapped (or was fetched before)
  const wanted = mine || auto || asked || (!!message.media_key && isCached(message.media_key, ext));
  const local = useLocalMedia(message.kind === 'video' || !wanted ? null : message.media_key, message.local_uri, ext);
  const { w, h, thumb } = message.meta;
  const ratio = Math.min(1.8, Math.max(0.65, w && h ? w / h : 1));
  const width = z(ratio >= 1 ? 264 : 224);
  const uri = gifUrl(message) ?? local;
  const covered = blur && !seen && !mine;
  const waiting = !wanted && message.kind === 'image';
  return (
    <Pressable
      onPress={() => (waiting ? setAsked(true) : covered ? setSeen(true) : onPress())}
      onLongPress={onLongPress}
      accessibilityLabel={waiting ? 'Download photo' : covered ? 'Show photo' : 'Open photo'}
      style={{ margin: 3, borderRadius: 11, overflow: 'hidden', width, aspectRatio: ratio, backgroundColor: '#00000014' }}
    >
      {message.kind === 'video' ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1c1b20' }}>
          <Ionicons name="play-circle" size={52} color="#fff" />
        </View>
      ) : (
        <Image source={uri ? { uri } : undefined} blurRadius={covered ? 40 : 0} placeholder={thumb ? { uri: `data:image/jpeg;base64,${thumb}` } : undefined} placeholderContentFit="cover" contentFit="cover" transition={120} style={{ width: '100%', height: '100%' }} recyclingKey={message.client_id ?? String(message.id)} />
      )}
      {waiting || (covered && message.kind !== 'video') ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={waiting ? 'download' : 'eye-off'} size={30} color="#fff" />
        </View>
      ) : null}
    </Pressable>
  );
}

function SavedStickerImage({ message }: { message: ChatMessage }) {
  const uri = useLocalMedia(message.media_key, message.local_uri, '.webp');
  return <Image source={uri ? { uri } : undefined} style={{ width: 150, height: 150 }} contentFit="contain" />;
}

function Poll({ message, me, color, dim, onVote }: { message: ChatMessage; me: string; color: string; dim: string; onVote(options: number[]): void }) {
  const poll = message.meta.poll!;
  const mine = message.votes.filter((v) => v.user_id === me).map((v) => v.option);
  const voters = new Set(message.votes.map((v) => v.user_id)).size;
  return (
    <View style={{ paddingHorizontal: 10, paddingTop: 8, width: 262, gap: 8 }}>
      <Text style={{ color, fontSize: 16, fontWeight: '700' }}>{poll.question}</Text>
      <Text style={{ color: dim, fontSize: 12 }}>{poll.multi ? 'Pick one or more' : 'Pick one'}</Text>
      {poll.options.map((option, i) => {
        const count = message.votes.filter((v) => v.option === i).length;
        const on = mine.includes(i);
        return (
          <Pressable
            key={option}
            disabled={!message.id}
            onPress={() => onVote(on ? mine.filter((x) => x !== i) : poll.multi ? [...mine, i] : [i])}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            style={{ gap: 4 }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={on ? '#A63D60' : dim} />
              <Text style={{ color, flex: 1, fontSize: 15 }}>{option}</Text>
              <Text style={{ color: dim, fontSize: 13 }}>{count}</Text>
            </View>
            <View style={{ height: 5, borderRadius: 3, backgroundColor: '#80808030', marginLeft: 28 }}>
              <View style={{ height: 5, borderRadius: 3, backgroundColor: '#A63D60', width: `${voters ? (count / voters) * 100 : 0}%` }} />
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Message text with links and @mentions picked out. */
function RichText({ body, color, link, names }: { body: string; color: string; link: string; names: string[] }) {
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(https:\\/\\/[^\\s]+${escaped.length ? `|@(?:${escaped.join('|')})` : ''})`, 'g');
  return (
    <Text style={{ color, fontSize: 16, lineHeight: 21 }}>
      {body.split(pattern).map((part, i) =>
        i % 2 === 0 ? (
          part
        ) : part.startsWith('@') ? (
          <Text key={i} style={{ color: link, fontWeight: '700' }}>{part}</Text>
        ) : (
          <Text key={i} style={{ color: link, textDecorationLine: 'underline' }} onPress={() => Linking.openURL(part)}>{part}</Text>
        ),
      )}
    </Text>
  );
}

function SwipeToReply({ enabled, onReply, children }: { enabled: boolean; onReply(): void; children: ReactNode }) {
  const x = useSharedValue(0);
  const far = useRef(false);
  // the gesture callbacks run on the JS thread, so they may call into React safely
  const pan = Gesture.Pan()
    .runOnJS(true)
    .enabled(enabled)
    .activeOffsetX(18)
    .failOffsetY([-14, 14])
    .onUpdate((e) => {
      x.value = Math.max(0, Math.min(70, e.translationX));
      far.current = e.translationX > 52;
    })
    .onFinalize(() => {
      if (far.current) onReply();
      far.current = false;
      x.value = withSpring(0, { damping: 20, stiffness: 220 });
    });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={style}>{children}</Animated.View>
    </GestureDetector>
  );
}

export const Bubble = memo(function Bubble({ message: m, room, me, tick, first, starred, highlighted, selected, selecting, locked, quoteLocked, actions }: BubbleProps) {
  const t = useTheme();
  const dark = t.scheme === 'dark';
  const mine = m.sender_id === me;
  const theme = themeOf(room.mine.look.theme);
  const [mineBg, mineText] = dark ? theme.dark : theme.light;
  const background = mine ? mineBg : dark ? '#1F1F26' : '#FFFFFF';
  const color = mine ? mineText : dark ? '#F4F2F7' : '#17141B';
  const dim = dark ? '#B9ADB5' : '#7C6E76';

  if (m.kind === 'system') {
    return (
      <View style={{ alignItems: 'center', paddingVertical: 5, paddingHorizontal: 30 }}>
        <Text style={{ color: t.textDim, fontSize: 12, textAlign: 'center', backgroundColor: t.surface, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden' }}>{systemText(m.meta.system)}</Text>
      </View>
    );
  }

  const member = room.members.find((x) => x.id === m.sender_id);
  const role = room.roles.find((r) => member?.role_ids.includes(r.id));
  const sticker = !m.deleted && !locked && m.kind === 'sticker';
  const big = !m.deleted && !locked && m.kind === 'text' && !m.reply_to ? bigEmojiCount(m.body) : 0;
  const phrase = useFlags.getState().flags.quick_greetings !== false && !big && !m.deleted && !locked && m.kind === 'text' && !m.reply_to && !m.meta.link ? quickPhrase(m.body) : null;
  const bare = sticker || big > 0 || !!phrase;
  const reactions = new Map<string, number>();
  m.reactions.forEach((r) => reactions.set(r.emoji, (reactions.get(r.emoji) ?? 0) + 1));
  const names = [...room.members.map((x) => x.name), ...room.roles.map((r) => r.name), 'everyone'];
  const press = () => actions.open(m);
  const hold = () => actions.menu(m);

  const footer = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, alignSelf: 'flex-end', paddingHorizontal: 8, paddingBottom: 4, paddingTop: 1, marginLeft: 8 }}>
      {starred ? <Ionicons name="star" size={11} color={dim} /> : null}
      {m.expires_at ? <Ionicons name="timer-outline" size={11} color={dim} /> : null}
      {!m.meta.sealed && !m.state && !m.deleted && m.kind !== 'call' && m.kind !== 'sticker' ? <Ionicons name="lock-open-outline" size={10} color={dim} accessibilityLabel="Not end-to-end encrypted" /> : null}
      <Text style={{ color: dim, fontSize: 11 }}>{m.edited_at && !m.deleted ? 'edited ' : ''}{clock(m.created_at)}</Text>
      {tick && !m.deleted ? <Ticks tick={tick} dim={dim} /> : null}
    </View>
  );

  const content = () => {
    if (locked && !m.deleted) {
      return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 11, paddingTop: 7 }}>
          <Ionicons name="lock-closed" size={15} color={dim} />
          <Text style={{ color: dim, fontStyle: 'italic', fontSize: 15 }}>Locked message · tap to open</Text>
        </View>
      );
    }
    if (m.deleted) {
      return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 11, paddingTop: 7 }}>
          <Ionicons name="ban-outline" size={15} color={dim} />
          <Text style={{ color: dim, fontStyle: 'italic', fontSize: 15 }}>This message was deleted</Text>
        </View>
      );
    }
    if (sticker) {
      const s = m.meta.sticker;
      if (!s) return <SavedStickerImage message={m} />;
      const remote = emojiImage(s.pack, s.id) ?? (s.pack === ANIMATED_PACK && /^[a-f0-9_]+$/.test(s.id) ? animatedUrl(s.id) : s.pack === GIPHY_PACK && /^[A-Za-z0-9]+$/.test(s.id) ? giphyStickerUrl(s.id) : null);
      return remote ? <Image source={{ uri: remote }} style={{ width: z(130), height: z(130) }} contentFit="contain" cachePolicy="disk" accessibilityLabel={m.body || 'Sticker'} /> : <StickerArt pack={s.pack} id={s.id} />;
    }
    if (phrase) return <PhraseCard emoji={phrase.emoji} text={phrase.text} mine={mine} fresh={Date.now() - Date.parse(m.created_at) < 8000} />;
    if (big) return <Text style={{ fontSize: big === 1 ? 62 : big === 2 ? 48 : 40 }}>{m.body.trim()}</Text>;
    return (
      <>
        {m.kind === 'image' || m.kind === 'gif' || m.kind === 'video' ? <Photo message={m} mine={mine} onPress={press} onLongPress={hold} /> : null}
        {m.kind === 'voice' ? <VoiceBubble message={m} color={color} dim={dim} onPlayed={() => actions.played(m)} /> : null}
        {m.kind === 'poll' && m.meta.poll ? <Poll message={m} me={me} color={color} dim={dim} onVote={(o) => actions.vote(m, o)} /> : null}
        {m.kind === 'file' || m.kind === 'contact' || m.kind === 'location' || m.kind === 'snap' || m.kind === 'call' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, margin: 4, padding: 10, borderRadius: 10, backgroundColor: '#80808018', minWidth: 200 }}>
            <Ionicons
              name={m.kind === 'file' ? 'document-text' : m.kind === 'contact' ? 'person-circle' : m.kind === 'location' ? 'location' : m.kind === 'snap' ? 'flame' : 'call'}
              size={24}
              color={m.kind === 'call' && !m.meta.call?.answered ? t.danger : t.accent}
            />
            <View style={{ flexShrink: 1 }}>
              <Text style={{ color, fontSize: 15, fontWeight: '600' }} numberOfLines={2}>
                {m.kind === 'file' ? m.meta.name || 'Document' : m.kind === 'contact' ? m.meta.contact?.name : m.kind === 'location' ? (m.meta.live?.until ? (Date.parse(m.meta.live.until) > Date.now() ? 'Live location · tap to see' : 'Live location ended') : 'Location') : m.kind === 'call' ? callText(m.meta.call) : mine ? 'Snap' : m.viewed ? 'Snap opened' : 'Tap to view snap'}
              </Text>
              {m.kind === 'file' && m.meta.size ? <Text style={{ color: dim, fontSize: 12 }}>{m.meta.size > 1e6 ? `${(m.meta.size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(m.meta.size / 1e3))} KB`}</Text> : null}
            </View>
          </View>
        ) : null}
        {m.meta.link ? (
          <Pressable onPress={() => Linking.openURL(m.meta.link!.url)} style={{ margin: 4, marginBottom: 0, padding: 9, borderRadius: 10, backgroundColor: '#80808018', maxWidth: 262 }}>
            <Text numberOfLines={2} style={{ color, fontWeight: '700', fontSize: 14 }}>{m.meta.link.title}</Text>
            {m.meta.link.text ? <Text numberOfLines={2} style={{ color: dim, fontSize: 12 }}>{m.meta.link.text}</Text> : null}
            <Text numberOfLines={1} style={{ color: dim, fontSize: 11 }}>{m.meta.link.url.replace('https://', '').split('/')[0]}</Text>
          </Pressable>
        ) : null}
        {m.body ? (
          <View style={{ paddingHorizontal: 10, paddingTop: 6, maxWidth: 300 }}>
            <RichText body={m.body} color={color} link={dark ? '#8FC7F5' : '#1B6FB5'} names={names} />
          </View>
        ) : null}
        {m.kind === 'voice' && m.meta.duration === undefined ? <Text style={{ color: dim }}>{clockTime(0)}</Text> : null}
      </>
    );
  };

  return (
    <SwipeToReply enabled={!selecting && !m.deleted && m.id > 0} onReply={() => actions.reply(m)}>
      <Pressable
        onPress={press}
        onLongPress={hold}
        delayLongPress={220}
        style={{ flexDirection: 'row', justifyContent: mine ? 'flex-end' : 'flex-start', paddingHorizontal: 10, marginTop: first ? 7 : 2, marginBottom: reactions.size ? 12 : 0, backgroundColor: selected ? '#A63D6030' : highlighted ? '#A63D6018' : 'transparent' }}
      >
        <View style={{ maxWidth: '86%' }}>
          <View
            style={
              bare
                ? { alignItems: mine ? 'flex-end' : 'flex-start' }
                : { backgroundColor: background, borderRadius: 14, borderTopRightRadius: mine && first ? 4 : 14, borderTopLeftRadius: !mine && first ? 4 : 14 }
            }
          >
            {first && !mine && room.kind !== 'dm' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingTop: 5 }}>
                <Text style={{ color: role?.color ?? colorFor(m.sender_id), fontWeight: '700', fontSize: 13 }}>{member?.name ?? 'Someone'}</Text>
                {role ? <Text style={{ color: role.color, fontSize: 10, fontWeight: '700', borderWidth: 1, borderColor: role.color, borderRadius: 5, paddingHorizontal: 4, overflow: 'hidden' }}>{role.name}</Text> : null}
              </View>
            ) : null}
            {(m.forwarded || m.meta.forwarded) && !m.meta.broadcast && !m.deleted ? (
              <Text style={{ color: dim, fontStyle: 'italic', fontSize: 12, paddingHorizontal: 10, paddingTop: 5 }}>
                <Ionicons name="arrow-redo" size={11} color={dim} /> Forwarded
              </Text>
            ) : null}
            {m.meta.reply && !m.deleted && !locked ? (
              <Pressable onPress={() => m.reply_to && actions.jump(m.reply_to)} style={{ margin: 4, marginBottom: 0, padding: 7, borderRadius: 9, backgroundColor: '#80808018', borderLeftWidth: 3, borderLeftColor: colorFor(m.meta.reply.sender_id), minWidth: 160, maxWidth: 270 }}>
                <Text style={{ color: colorFor(m.meta.reply.sender_id), fontSize: 12, fontWeight: '700' }}>{m.meta.reply.sender_id === me ? 'You' : (room.members.find((x) => x.id === m.meta.reply!.sender_id)?.name ?? 'Someone')}</Text>
                <Text numberOfLines={2} style={{ color: dim, fontSize: 13 }}>{quoteLocked ? 'Locked message' : m.meta.reply.body || (m.meta.reply.kind === 'text' ? 'Disappearing message' : m.meta.reply.kind === 'image' ? 'Photo' : m.meta.reply.kind === 'voice' ? 'Voice message' : 'Message')}</Text>
              </Pressable>
            ) : null}
            {content()}
            {bare ? <View style={{ backgroundColor: background, borderRadius: 10, alignSelf: mine ? 'flex-end' : 'flex-start' }}>{footer}</View> : footer}
          </View>
          {reactions.size ? (
            <Pressable onPress={hold} style={{ position: 'absolute', bottom: -12, [mine ? 'right' : 'left']: 8, flexDirection: 'row', gap: 2, backgroundColor: t.surface, borderRadius: 11, paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, borderColor: t.border }}>
              {[...reactions].slice(0, 5).map(([e]) => <Text key={e} style={{ fontSize: 13 }}>{e}</Text>)}
              {m.reactions.length > 1 ? <Text style={{ fontSize: 12, color: t.textDim }}>{m.reactions.length}</Text> : null}
            </Pressable>
          ) : null}
        </View>
      </Pressable>
    </SwipeToReply>
  );
});
