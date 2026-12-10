import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { api } from '@/lib/api';
import { getKv, setKv } from '@/lib/chat/db';
import { makeSticker, useLocalMedia } from '@/lib/chat/media';
import { ANIMATED, ANIMATED_PACK, codepoints, PACKS } from '@/lib/chat/stickers';
import type { Draft } from '@/lib/chat/types';
import { useTheme } from '@/theme';
import { StickerArt } from './StickerArt';

type Emoji = { unicode: string; label: string; group?: number; order?: number; tags?: string[]; skins?: { unicode: string }[] };

let cache: Emoji[] | null = null;
/** The full Unicode set (the same characters an iPhone has), loaded the first time the panel opens. */
function allEmoji(): Emoji[] {
  cache ??= (require('emojibase-data/en/compact.json') as Emoji[]).filter((e) => e.group !== undefined && e.group !== 2).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return cache;
}

// emojibase group numbers
const GROUPS: [number, string][] = [[0, '😀'], [1, '🧑'], [3, '🐻'], [4, '🍔'], [5, '✈️'], [6, '⚽'], [7, '💡'], [8, '❤️'], [9, '🏳️']];

function SavedSticker({ mediaKey, size }: { mediaKey: string; size: number }) {
  const uri = useLocalMedia(mediaKey, undefined, '.webp');
  return <View style={{ width: size, height: size }}>{uri ? <Image source={{ uri }} style={{ width: size, height: size }} contentFit="contain" /> : null}</View>;
}

type Gif = { id: string; url: string; preview: string; w: number; h: number };
const gifCache = new Map<string, Gif[]>(); // for as long as the app is open

export function Picker({ height, onEmoji, onSend, onBackspace, emojiOnly }: { height: number; onEmoji(e: string): void; onSend?(d: Draft): void; onBackspace?(): void; emojiOnly?: boolean }) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<'emoji' | 'stickers' | 'gif'>('emoji');
  const [q, setQ] = useState('');
  const [group, setGroup] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const [pack, setPack] = useState(PACKS[0]!.id);
  const [mine, setMine] = useState<string[]>([]);
  const [gifs, setGifs] = useState<Gif[]>([]);
  const [gifNote, setGifNote] = useState('');

  useEffect(() => {
    getKv<string[]>('recent-emoji').then((r) => r && setRecent(r)).catch(() => {});
  }, []);
  useEffect(() => {
    if (tab === 'stickers' && pack === 'mine') api.get<string[]>('/v1/stickers').then(setMine).catch(() => {});
  }, [tab, pack]);
  useEffect(() => {
    if (tab !== 'gif') return;
    // GIPHY allows few requests an hour: wait for a pause in typing, ignore single letters, and reuse answers
    const term = q.trim().toLowerCase();
    if (term.length === 1) return;
    const hit = gifCache.get(term);
    if (hit) return setGifs(hit);
    const timer = setTimeout(() => {
      setGifNote('');
      api.get<Gif[]>(`/v1/gifs?q=${encodeURIComponent(term)}`).then((list) => {
        gifCache.set(term, list);
        setGifs(list);
      }).catch((e) => setGifNote(e.message));
    }, term ? 700 : 0);
    return () => clearTimeout(timer);
  }, [tab, q]);

  const pick = (e: string) => {
    const next = [e, ...recent.filter((x) => x !== e)].slice(0, 32);
    setRecent(next);
    setKv('recent-emoji', next).catch(() => {});
    onEmoji(e);
  };

  const emojis = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (tab !== 'emoji') return [];
    if (term) return allEmoji().filter((e) => e.label.toLowerCase().includes(term) || e.tags?.some((x) => x.startsWith(term))).slice(0, 80);
    if (group === -1) return recent.map((u) => ({ unicode: u, label: u }) as Emoji);
    return allEmoji().filter((e) => e.group === group);
  }, [tab, q, group, recent]);

  const columns = Math.floor(width / 46);

  const newSticker = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 });
    const a = r.assets?.[0];
    if (!a) return;
    try {
      const uri = await makeSticker(a.uri, a.width, a.height);
      const { uploadMedia } = await import('@/lib/api');
      const key = await uploadMedia(uri, 'image/webp', 'chat');
      await api.post('/v1/stickers', { key });
      setMine((m) => [key, ...m]);
    } catch (e) {
      Alert.alert('Could not make the sticker', e instanceof Error ? e.message : '');
    }
  };

  const tabButton = (id: typeof tab, icon: keyof typeof Ionicons.glyphMap, label: string) => (
    <Pressable key={id} onPress={() => { setTab(id); setQ(''); }} accessibilityLabel={label} style={{ paddingHorizontal: 18, paddingVertical: 8, borderRadius: 10, backgroundColor: tab === id ? t.primarySoft : 'transparent' }}>
      <Ionicons name={icon} size={20} color={tab === id ? t.accent : t.textDim} />
    </Pressable>
  );

  return (
    <View style={{ height, backgroundColor: t.surface }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingTop: 8 }}>
        {tab !== 'stickers' ? (
          <TextInput value={q} onChangeText={setQ} placeholder={tab === 'gif' ? 'Search GIPHY' : 'Search emoji'} placeholderTextColor={t.textDim} style={{ flex: 1, height: 36, borderRadius: 10, paddingHorizontal: 12, backgroundColor: t.bg, color: t.text }} />
        ) : (
          <View style={{ flex: 1 }} />
        )}
        {onBackspace && tab === 'emoji' ? (
          <Pressable onPress={onBackspace} hitSlop={8} accessibilityLabel="Delete">
            <Ionicons name="backspace-outline" size={22} color={t.textDim} />
          </Pressable>
        ) : null}
      </View>

      <View style={{ flex: 1 }}>
        {tab === 'emoji' ? (
          <FlashList
            key={columns}
            data={emojis}
            numColumns={columns}
            keyboardShouldPersistTaps="always"
            keyExtractor={(e) => e.unicode}
            contentContainerStyle={{ paddingHorizontal: 4, paddingTop: 4 }}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => pick(item.unicode)}
                onLongPress={() => item.skins && Alert.alert(item.label, undefined, [...item.skins.slice(0, 5).map((s) => ({ text: s.unicode, onPress: () => pick(s.unicode) })), { text: 'Cancel', style: 'cancel' as const }])}
                accessibilityLabel={item.label}
                style={{ height: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 28 }} allowFontScaling={false}>{item.unicode}</Text>
              </Pressable>
            )}
          />
        ) : null}

        {tab === 'stickers' ? (
          <ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', padding: 6, gap: 6 }}>
            {pack === 'mine' ? (
              <>
                <Pressable onPress={newSticker} accessibilityLabel="Make a sticker from a photo" style={{ width: 84, height: 84, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.border, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="add" size={30} color={t.textDim} />
                </Pressable>
                {mine.map((key) => (
                  <Pressable key={key} onPress={() => onSend?.({ kind: 'sticker', media_key: key })} onLongPress={() => api.del('/v1/stickers', { key }).then(() => setMine((m) => m.filter((k) => k !== key)))}>
                    <SavedSticker mediaKey={key} size={84} />
                  </Pressable>
                ))}
              </>
            ) : pack === ANIMATED_PACK ? (
              [<Text key="credit" style={{ width: '100%', textAlign: 'center', color: t.textDim, fontSize: 11 }}>Noto Animated Emoji by Google · CC BY 4.0</Text>, ...ANIMATED.map((e) => (
                <Pressable key={e} onPress={() => onSend?.({ kind: 'sticker', body: e, meta: { sticker: { pack: ANIMATED_PACK, id: codepoints(e) } } })} style={{ width: 56, height: 56, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ fontSize: 36 }} allowFontScaling={false}>{e}</Text>
                </Pressable>
              ))]
            ) : (
              PACKS.find((p) => p.id === pack)?.stickers.map((s) => (
                <Pressable key={s.id} onPress={() => onSend?.({ kind: 'sticker', meta: { sticker: { pack, id: s.id } } })}>
                  <StickerArt pack={pack} id={s.id} size={86} />
                </Pressable>
              ))
            )}
          </ScrollView>
        ) : null}

        {tab === 'gif' ? (
          gifNote ? (
            <Text style={{ color: t.textDim, textAlign: 'center', padding: 24 }}>{gifNote}</Text>
          ) : (
            <FlashList
              data={gifs}
              numColumns={2}
              masonry
              keyExtractor={(g) => g.id}
              contentContainerStyle={{ padding: 4 }}
              ListFooterComponent={<Text style={{ color: t.textDim, fontSize: 11, textAlign: 'center', padding: 8 }}>Powered by GIPHY</Text>}
              renderItem={({ item }) => (
                <Pressable onPress={() => onSend?.({ kind: 'gif', meta: { url: item.url, w: item.w, h: item.h } })} style={{ padding: 3 }}>
                  <Image source={{ uri: item.preview }} style={{ width: '100%', aspectRatio: item.w && item.h ? item.w / item.h : 1, borderRadius: 8, backgroundColor: t.surfaceAlt }} />
                </Pressable>
              )}
            />
          )
        ) : null}
      </View>

      {tab === 'emoji' && !q ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 4 }}>
          {[[-1, '🕘'] as [number, string], ...GROUPS].map(([g, icon]) => (
            <Pressable key={g} onPress={() => setGroup(g)} style={{ padding: 4, borderRadius: 8, backgroundColor: group === g ? t.primarySoft : 'transparent' }}>
              <Text style={{ fontSize: 17 }} allowFontScaling={false}>{icon}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {tab === 'stickers' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 4, paddingHorizontal: 10, paddingVertical: 4 }}>
          {[...PACKS.map((p) => [p.id, `${p.icon} ${p.name}`]), [ANIMATED_PACK, '✨ Animated'], ['mine', '📌 Mine']].map(([id, label]) => (
            <Pressable key={id} onPress={() => setPack(id!)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, backgroundColor: pack === id ? t.primarySoft : 'transparent' }}>
              <Text style={{ color: t.text, fontSize: 13 }}>{label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {!emojiOnly ? (
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8, paddingBottom: 6, borderTopWidth: 1, borderTopColor: t.border, paddingTop: 4 }}>
          {tabButton('emoji', 'happy-outline', 'Emoji')}
          {tabButton('stickers', 'pricetag-outline', 'Stickers')}
          {tabButton('gif', 'film-outline', 'GIFs')}
        </View>
      ) : null}
    </View>
  );
}
