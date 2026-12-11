import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { api } from '@/lib/api';
import { getKv, setKv } from '@/lib/chat/db';
import { makeSticker, useLocalMedia } from '@/lib/chat/media';
import { ANIMATED, ANIMATED_PACK, codepoints, fromCodepoints, GIPHY_PACK, PACKS } from '@/lib/chat/stickers';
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
type Animated = { name: string; items: { id: string; tags: string }[] };
let animatedCache: Animated[] | null = null;
// one tap for what people look for most
const MOODS = ['Love', 'Haha', 'Good morning', 'Good night', 'Happy birthday', 'Miss you', 'Yes', 'No', 'Thank you', 'Sorry', 'Party', 'Hug', 'Angry', 'Sad', 'Wow', 'Bye'];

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
  const [animated, setAnimated] = useState<Animated[]>(animatedCache ?? []);
  const [toned, setToned] = useState<Emoji | null>(null); // the emoji whose skin tones are being chosen
  // GIFs and GIPHY stickers share the search box and the list
  const remote = tab === 'gif' ? 'gifs' : tab === 'stickers' && pack === GIPHY_PACK ? 'stickers' : null;

  useEffect(() => {
    getKv<string[]>('recent-emoji').then((r) => r && setRecent(r)).catch(() => {});
  }, []);
  useEffect(() => {
    if (tab === 'stickers' && pack === 'mine') api.get<string[]>('/v1/stickers').then(setMine).catch(() => {});
  }, [tab, pack]);
  useEffect(() => {
    if (!remote) return;
    // GIPHY allows few requests an hour: wait for a pause in typing, ignore single letters, and reuse answers
    const term = q.trim().toLowerCase();
    if (term.length === 1) return;
    const id = `${remote}:${term}`;
    const hit = gifCache.get(id);
    setGifNote('');
    if (hit) return setGifs(hit);
    setGifs([]);
    const timer = setTimeout(() => {
      api.get<Gif[]>(`/v1/gifs?kind=${remote}&q=${encodeURIComponent(term)}`).then((list) => {
        gifCache.set(id, list);
        setGifs(list);
      }).catch((e) => setGifNote(e.message));
    }, term ? 700 : 0);
    return () => clearTimeout(timer);
  }, [remote, q]);
  useEffect(() => {
    if (tab !== 'stickers' || pack !== ANIMATED_PACK || animatedCache) return;
    api.get<Animated[]>('/v1/stickers/animated').then((list) => setAnimated((animatedCache = list))).catch(() => {});
  }, [tab, pack]);

  const moving = useMemo(() => {
    const all = animated.length ? animated.flatMap((g) => g.items) : ANIMATED.map((e) => ({ id: codepoints(e), tags: '' }));
    const term = q.trim().toLowerCase();
    return term ? all.filter((x) => x.tags.includes(term)) : all;
  }, [animated, q]);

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
        {tab !== 'stickers' || pack === GIPHY_PACK || pack === ANIMATED_PACK ? (
          <TextInput value={q} onChangeText={setQ} placeholder={remote === 'gifs' ? 'Search GIPHY' : remote ? 'Search GIPHY stickers' : tab === 'stickers' ? 'Search animated' : 'Search emoji'} placeholderTextColor={t.textDim} style={{ flex: 1, height: 36, borderRadius: 10, paddingHorizontal: 12, backgroundColor: t.bg, color: t.text }} />
        ) : (
          <View style={{ flex: 1 }} />
        )}
        {onBackspace && tab === 'emoji' ? (
          <Pressable onPress={onBackspace} hitSlop={8} accessibilityLabel="Delete">
            <Ionicons name="backspace-outline" size={22} color={t.textDim} />
          </Pressable>
        ) : null}
      </View>

      {remote ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 10, paddingTop: 8 }}>
          {MOODS.map((m) => (
            <Pressable key={m} onPress={() => setQ(q === m ? '' : m)} accessibilityRole="button" style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: q === m ? t.primarySoft : t.bg }}>
              <Text style={{ color: q === m ? t.accent : t.textDim, fontSize: 13, fontWeight: '600' }}>{m}</Text>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      {toned ? (
        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4, paddingVertical: 6 }}>
          {[toned, ...(toned.skins ?? []).slice(0, 5)].map((s) => (
            <Pressable key={s.unicode} onPress={() => { pick(s.unicode); setToned(null); }} style={{ padding: 6 }}>
              <Text style={{ fontSize: 30 }} allowFontScaling={false}>{s.unicode}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => setToned(null)} hitSlop={8} accessibilityLabel="Close skin tones">
            <Ionicons name="close" size={20} color={t.textDim} />
          </Pressable>
        </View>
      ) : null}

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
                onLongPress={() => item.skins && setToned(item)}
                accessibilityLabel={item.label}
                style={{ height: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <Text style={{ fontSize: 28 }} allowFontScaling={false}>{item.unicode}</Text>
              </Pressable>
            )}
          />
        ) : null}

        {tab === 'stickers' && pack === ANIMATED_PACK ? (
          <FlashList
            key={`moving-${columns}`}
            data={moving}
            numColumns={Math.max(4, columns - 2)}
            keyboardShouldPersistTaps="always"
            keyExtractor={(x) => x.id}
            ListFooterComponent={<Text style={{ color: t.textDim, fontSize: 11, textAlign: 'center', padding: 8 }}>{moving.length} animated · Noto Animated Emoji by Google, CC BY 4.0</Text>}
            renderItem={({ item }) => (
              <Pressable onPress={() => onSend?.({ kind: 'sticker', body: fromCodepoints(item.id), meta: { sticker: { pack: ANIMATED_PACK, id: item.id } } })} accessibilityLabel={item.tags} style={{ height: 56, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 36 }} allowFontScaling={false}>{fromCodepoints(item.id)}</Text>
              </Pressable>
            )}
          />
        ) : null}
        {tab === 'stickers' && pack === GIPHY_PACK ? (
          gifNote ? (
            <Text style={{ color: t.textDim, textAlign: 'center', padding: 24 }}>{gifNote}</Text>
          ) : (
            <FlashList
              key={GIPHY_PACK}
              data={gifs}
              numColumns={4}
              keyboardShouldPersistTaps="always"
              keyExtractor={(g) => g.id}
              ListFooterComponent={<Text style={{ color: t.textDim, fontSize: 11, textAlign: 'center', padding: 8 }}>Powered by GIPHY</Text>}
              renderItem={({ item }) => (
                <Pressable onPress={() => onSend?.({ kind: 'sticker', meta: { sticker: { pack: GIPHY_PACK, id: item.id } } })} style={{ padding: 4 }}>
                  <Image source={{ uri: item.preview }} style={{ width: '100%', aspectRatio: 1 }} contentFit="contain" />
                </Pressable>
              )}
            />
          )
        ) : null}
        {tab === 'stickers' && pack !== ANIMATED_PACK && pack !== GIPHY_PACK ? (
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
          {[...PACKS.map((p) => [p.id, `${p.icon} ${p.name}`]), [GIPHY_PACK, '🔥 Trending'], [ANIMATED_PACK, '✨ Animated'], ['mine', '📌 Mine']].map(([id, label]) => (
            <Pressable key={id} onPress={() => { setPack(id!); setQ(''); }} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, backgroundColor: pack === id ? t.primarySoft : 'transparent' }}>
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
