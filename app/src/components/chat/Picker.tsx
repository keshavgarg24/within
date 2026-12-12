import { Ionicons } from '@expo/vector-icons';
import { useFlags } from '@/store/flags';
import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { memo, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { api } from '@/lib/api';
import { makeSticker, useLocalMedia } from '@/lib/chat/media';
import { ANIMATED, ANIMATED_PACK, codepoints, fromCodepoints, GIPHY_PACK, giphyStickerUrl, PACKS } from '@/lib/chat/stickers';
import type { Draft } from '@/lib/chat/types';
import { useTheme } from '@/theme';
import { allEmoji, GROUPS } from '@/lib/emoji/data';
import { emojiId, emojiImage, fromId, PROVIDERS } from '@/lib/emoji/providers';
import { loadSaved, type SavedSticker, setStyle, stickerKey, toggleSticker, usedSticker, useSaved } from '@/lib/emoji/saved';
import { search } from '@/lib/emoji/search';
import { listFromCache } from '@/lib/chat/listCache';
import { useToasts } from '@/store/toasts';
import { EmojiPane } from './picker/EmojiPane';
import { StickerArt } from './StickerArt';

const EMOJI_PACK = 'emoji';
const EXTRAS_PACK = 'extras';
const FLUENT_PACK = 'fla';
const KIT = 'kit';
const fromCp = (cp: string) => String.fromCodePoint(...cp.split('-').map((h) => parseInt(h, 16)));

function SavedImage({ mediaKey, size }: { mediaKey: string; size: number }) {
  const uri = useLocalMedia(mediaKey, undefined, '.webp');
  return <View style={{ width: size, height: size }}>{uri ? <Image source={{ uri }} style={{ width: size, height: size }} contentFit="contain" /> : null}</View>;
}

type Gif = { id: string; url: string; preview: string; w: number; h: number };
const gifCache = new Map<string, Gif[]>(); // for as long as the app is open
type Animated = { name: string; items: { id: string; tags: string }[] };
// one tap for what people look for most
const MOODS = ['Love', 'Haha', 'Good morning', 'Good night', 'Happy birthday', 'Miss you', 'Yes', 'No', 'Thank you', 'Sorry', 'Party', 'Hug', 'Angry', 'Sad', 'Wow', 'Bye'];

function PickerImpl({ height, onEmoji, onSend, onBackspace, emojiOnly, onSearching }: { height: number; onEmoji(e: string): void; onSend?(d: Draft): void; onBackspace?(): void; emojiOnly?: boolean; onSearching?(on: boolean): void }) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<'emoji' | 'stickers' | 'gif'>('emoji');
  const [q, setQ] = useState('');
  const { style, recentStickers, stickers: starred, loaded } = useSaved();
  const [section, setSection] = useState(0); // category inside the emoji-sticker pack
  const [pack, setPack] = useState<string>(EMOJI_PACK);
  const [mine, setMine] = useState<string[]>([]);
  const [gifs, setGifs] = useState<Gif[]>([]);
  const [gifNote, setGifNote] = useState('');
  const [animated, setAnimated] = useState<Animated[]>([]);
  const [extras, setExtras] = useState<Animated[]>([]);
  const [extraGroup, setExtraGroup] = useState(0);
  const [fluent, setFluent] = useState<Animated[]>([]);
  const [fluentGroup, setFluentGroup] = useState(0);
  const [starters, setStarters] = useState<string[]>([]);
  const [mashFor, setMashFor] = useState<string | null>(null);
  const [mashups, setMashups] = useState<{ id: string; with: string }[]>([]);
  // GIFs and GIPHY stickers share the search box and the list
  const remote = tab === 'gif' ? 'gifs' : tab === 'stickers' && pack === GIPHY_PACK ? 'stickers' : null;

  useEffect(() => {
    if (!loaded) void loadSaved();
  }, [loaded]);
  useEffect(() => {
    if (tab === 'stickers' && pack === 'mine') api.get<string[]>('/v1/stickers').then(setMine).catch(() => {});
  }, [tab, pack]);
  useEffect(() => {
    if (!remote) return;
    // GIPHY allows few requests an hour: wait for a pause in typing, ignore single letters, and reuse answers
    const term = q.trim().toLowerCase();
    if (term.length === 1) return;
    const id = `${remote}:${term}`;
    setGifNote('');
    const hit = gifCache.get(id);
    if (hit) return setGifs(hit);
    setGifs([]);
    // a search that was made before opens at once from the phone's database; GIPHY is asked only when it is old
    const timer = setTimeout(() => {
      listFromCache<Gif[]>(`gif:${id}`, term ? 24 * 3600_000 : 3600_000, () => api.get<Gif[]>(`/v1/gifs?kind=${remote}&q=${encodeURIComponent(term)}`), (list) => {
        gifCache.set(id, list);
        setGifs(list);
      }).catch((e) => setGifNote(e.message));
    }, term && !gifCache.has(id) ? 600 : 0);
    return () => clearTimeout(timer);
  }, [remote, q]);
  useEffect(() => {
    if (tab !== 'stickers' || pack !== KIT) return;
    let stop = false;
    // the server reads the mashup list once after it starts; ask again until it is ready
    const load = (left: number) => listFromCache<string[]>('stickers:kitchen', 7 * 24 * 3600_000, () => api.get<string[]>('/v1/stickers/kitchen'), setStarters).catch(() => { if (!stop && left > 0) setTimeout(() => load(left - 1), 6000); });
    void load(8);
    return () => { stop = true; };
  }, [tab, pack]);
  useEffect(() => {
    if (!mashFor) return setMashups([]);
    listFromCache<{ id: string; with: string }[]>(`kitchen:${mashFor}`, 7 * 24 * 3600_000, () => api.get(`/v1/stickers/kitchen/${mashFor}`), setMashups).catch(() => {});
  }, [mashFor]);
  useEffect(() => {
    if (tab !== 'stickers' || (pack !== ANIMATED_PACK && pack !== EXTRAS_PACK && pack !== FLUENT_PACK)) return;
    const path = pack === ANIMATED_PACK ? 'animated' : pack === FLUENT_PACK ? 'fluent' : 'extras';
    listFromCache<Animated[]>(`stickers:${path}`, 7 * 24 * 3600_000, () => api.get<Animated[]>(`/v1/stickers/${path}`), (list) => (pack === ANIMATED_PACK ? setAnimated(list) : pack === FLUENT_PACK ? setFluent(list) : setExtras(list))).catch(() => {});
  }, [tab, pack]);

  const moving = useMemo(() => {
    const all = animated.length ? animated.flatMap((g) => g.items) : ANIMATED.map((e) => ({ id: codepoints(e), tags: '' }));
    const term = q.trim().toLowerCase();
    return term ? all.filter((x) => x.tags.includes(term)) : all;
  }, [animated, q]);

  const columns = Math.max(6, Math.floor(width / 46));
  const art = useMemo(() => {
    if (tab !== 'stickers' || pack !== EMOJI_PACK) return [];
    return q.trim() ? search(allEmoji(), q) : allEmoji().filter((e) => e.group === section);
  }, [tab, pack, q, section]);

  const send = (s: SavedSticker) => {
    usedSticker(s);
    onSend?.(s);
  };
  const keepIt = (s: SavedSticker) => {
    const had = starred.some((x) => stickerKey(x) === stickerKey(s));
    toggleSticker(s);
    useToasts.getState().push({ title: had ? 'Removed from favourites' : 'Added to favourite stickers', icon: 'star' });
  };
  // an emoji in the chosen style: the phone's own is sent as a large emoji, the others as a picture
  const asSticker = (char: string): SavedSticker => (style === 'system' ? { kind: 'text', body: char } : { kind: 'sticker', body: char, meta: { sticker: { pack: style, id: emojiId(char) } } });
  const preview = (s: SavedSticker, size: number) => {
    if (s.media_key) return <SavedImage mediaKey={s.media_key} size={size} />;
    const ref = s.meta?.sticker;
    if (!ref) return <Text style={{ fontSize: size * 0.7 }} allowFontScaling={false}>{s.body}</Text>;
    const uri = emojiImage(ref.pack, ref.id) ?? (ref.pack === GIPHY_PACK ? giphyStickerUrl(ref.id) : null);
    if (uri) return <Image source={{ uri }} style={{ width: size, height: size }} contentFit="contain" cachePolicy="disk" />;
    if (ref.pack === ANIMATED_PACK) return <Text style={{ fontSize: size * 0.7 }} allowFontScaling={false}>{fromId(ref.id)}</Text>;
    return <StickerArt pack={ref.pack} id={ref.id} size={size} />;
  };
  const cell = (s: SavedSticker, size: number, label?: string) => (
    <Pressable key={stickerKey(s)} onPress={() => send(s)} onLongPress={() => keepIt(s)} accessibilityLabel={label ?? 'Sticker. Hold to keep it'} style={({ pressed }) => ({ padding: 3, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 1.12 : 1 }] })}>
      {preview(s, size)}
    </Pressable>
  );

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
        {tab !== 'stickers' || pack === GIPHY_PACK || pack === ANIMATED_PACK || pack === EMOJI_PACK || pack === EXTRAS_PACK || pack === FLUENT_PACK ? (
          <TextInput value={q} onChangeText={setQ} onFocus={() => onSearching?.(true)} onBlur={() => onSearching?.(false)} placeholder={remote === 'gifs' ? 'Search GIPHY' : remote ? 'Search GIPHY stickers' : tab === 'stickers' ? 'Search animated' : 'Search emoji'} placeholderTextColor={t.textDim} style={{ flex: 1, height: 36, borderRadius: 10, paddingHorizontal: 12, backgroundColor: t.bg, color: t.text }} />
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
      <View style={{ flex: 1 }}>
        {tab === 'emoji' && loaded ? <EmojiPane query={q} onEmoji={onEmoji} /> : null}
        {tab === 'stickers' && pack === EMOJI_PACK ? (
          <View style={{ flex: 1 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 10, paddingVertical: 4 }}>
              {PROVIDERS.map((p) => (
                <Pressable key={p.id} onPress={() => setStyle(p.id)} accessibilityState={{ selected: style === p.id }} style={{ paddingHorizontal: 11, paddingVertical: 5, borderRadius: 12, backgroundColor: style === p.id ? t.primary : t.bg }}>
                  <Text style={{ color: style === p.id ? t.onPrimary : t.textDim, fontSize: 12, fontWeight: '700' }}>{p.name}</Text>
                </Pressable>
              ))}
              {!q ? GROUPS.map(([g, icon, name]) => (
                <Pressable key={g} onPress={() => setSection(g)} accessibilityLabel={name} style={{ paddingHorizontal: 6, paddingVertical: 4, borderRadius: 8, backgroundColor: section === g ? t.primarySoft : 'transparent' }}>
                  <Text style={{ fontSize: 15 }} allowFontScaling={false}>{icon}</Text>
                </Pressable>
              )) : null}
            </ScrollView>
            <FlashList
              key={`art-${style}`}
              data={art}
              numColumns={5}
              keyboardShouldPersistTaps="always"
              keyExtractor={(e) => e.unicode}
              ListFooterComponent={<Text style={{ color: t.textDim, fontSize: 11, textAlign: 'center', padding: 8 }}>{PROVIDERS.find((p) => p.id === style)?.credit}</Text>}
              renderItem={({ item }) => cell(asSticker(item.unicode), 48, item.label)}
            />
          </View>
        ) : null}
        {tab === 'stickers' && (pack === 'fav' || pack === 'recent') ? (
          <ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', padding: 6, gap: 6 }}>
            {(pack === 'fav' ? starred : recentStickers).map((s) => cell(s, 78))}
            {!(pack === 'fav' ? starred : recentStickers).length ? <Text style={{ color: t.textDim, textAlign: 'center', padding: 24 }}>{pack === 'fav' ? 'Hold any sticker to keep it here' : 'Stickers you send appear here'}</Text> : null}
          </ScrollView>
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
              <Pressable onPress={() => send({ kind: 'sticker', body: fromCodepoints(item.id), meta: { sticker: { pack: ANIMATED_PACK, id: item.id } } })} onLongPress={() => keepIt({ kind: 'sticker', body: fromCodepoints(item.id), meta: { sticker: { pack: ANIMATED_PACK, id: item.id } } })} accessibilityLabel={item.tags} style={{ height: 56, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 36 }} allowFontScaling={false}>{fromCodepoints(item.id)}</Text>
              </Pressable>
            )}
          />
        ) : null}
        {tab === 'stickers' && pack === EXTRAS_PACK ? (
          <View style={{ flex: 1 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 10, paddingVertical: 6 }}>
              {extras.map((g, i) => (
                <Pressable key={g.name} onPress={() => setExtraGroup(i)} style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: 12, backgroundColor: extraGroup === i ? t.primary : t.bg }}>
                  <Text style={{ color: extraGroup === i ? t.onPrimary : t.textDim, fontSize: 12, fontWeight: '700' }}>{g.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <FlashList
              key={`extras-${extraGroup}`}
              data={(q.trim() ? extras.flatMap((g) => g.items).filter((x) => x.tags.includes(q.trim().toLowerCase())) : extras[extraGroup]?.items) ?? []}
              numColumns={5}
              keyboardShouldPersistTaps="always"
              keyExtractor={(x) => x.id}
              ListFooterComponent={<Text style={{ color: t.textDim, fontSize: 11, textAlign: 'center', padding: 8 }}>OpenMoji extras, CC BY-SA 4.0</Text>}
              renderItem={({ item }) => cell({ kind: 'sticker', body: item.tags, meta: { sticker: { pack: 'omx', id: item.id } } }, 52, item.tags)}
            />
          </View>
        ) : null}
        {tab === 'stickers' && pack === FLUENT_PACK ? (
          <View style={{ flex: 1 }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 10, paddingVertical: 6 }}>
              {fluent.map((g, i) => (
                <Pressable key={g.name} onPress={() => setFluentGroup(i)} style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: 12, backgroundColor: fluentGroup === i ? t.primary : t.bg }}>
                  <Text style={{ color: fluentGroup === i ? t.onPrimary : t.textDim, fontSize: 12, fontWeight: '700' }}>{g.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <FlashList
              key={`fluent-${fluentGroup}`}
              data={(q.trim() ? fluent.flatMap((g) => g.items).filter((x) => x.tags.includes(q.trim().toLowerCase())) : fluent[fluentGroup]?.items) ?? []}
              numColumns={5}
              keyboardShouldPersistTaps="always"
              keyExtractor={(x) => x.id}
              ListFooterComponent={<Text style={{ color: t.textDim, fontSize: 11, textAlign: 'center', padding: 8 }}>Fluent Emoji animated by Microsoft, MIT</Text>}
              renderItem={({ item }) => cell({ kind: 'sticker', body: item.tags, meta: { sticker: { pack: 'fla', id: item.id } } }, 62, item.tags)}
            />
          </View>
        ) : null}
        {tab === 'stickers' && pack === KIT ? (
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6 }}>
              {mashFor ? (
                <Pressable onPress={() => setMashFor(null)} hitSlop={8} accessibilityLabel="Choose another emoji" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Ionicons name="chevron-back" size={18} color={t.accent} />
                  <Text style={{ fontSize: 24 }}>{fromCp(mashFor)}</Text>
                </Pressable>
              ) : null}
              <Text style={{ color: t.textDim, fontSize: 12.5, flex: 1 }}>{mashFor ? 'Tap a mashup to send it' : 'Pick an emoji, then see what it mixes with'}</Text>
            </View>
            <FlashList
              key={`kit-${mashFor ?? 'start'}`}
              data={mashFor ? mashups : starters.map((cp) => ({ id: cp, with: cp }))}
              numColumns={mashFor ? 4 : 6}
              keyboardShouldPersistTaps="always"
              keyExtractor={(x) => x.id}
              ListEmptyComponent={<Text style={{ color: t.textDim, textAlign: 'center', padding: 24 }}>Getting the mashups ready…</Text>}
              ListFooterComponent={<Text style={{ color: t.textDim, fontSize: 11, textAlign: 'center', padding: 8 }}>Emoji Kitchen by Google</Text>}
              renderItem={({ item }) =>
                mashFor ? (
                  cell({ kind: 'sticker', body: `${fromCp(mashFor)}${fromCp(item.with)}`, meta: { sticker: { pack: KIT, id: item.id } } }, 66, 'Mashup')
                ) : (
                  <Pressable onPress={() => setMashFor(item.id)} style={{ height: 52, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel="Mix this emoji">
                    <Text style={{ fontSize: 30 }}>{fromCp(item.id)}</Text>
                  </Pressable>
                )
              }
            />
          </View>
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
                <Pressable onPress={() => send({ kind: 'sticker', meta: { sticker: { pack: GIPHY_PACK, id: item.id } } })} onLongPress={() => keepIt({ kind: 'sticker', meta: { sticker: { pack: GIPHY_PACK, id: item.id } } })} style={{ padding: 4 }}>
                  <Image source={{ uri: item.preview }} style={{ width: '100%', aspectRatio: 1 }} contentFit="contain" />
                </Pressable>
              )}
            />
          )
        ) : null}
        {tab === 'stickers' && ![ANIMATED_PACK, GIPHY_PACK, EMOJI_PACK, EXTRAS_PACK, FLUENT_PACK, KIT, 'fav', 'recent'].includes(pack) ? (
          <ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', padding: 6, gap: 6 }}>
            {pack === 'mine' ? (
              <>
                <Pressable onPress={newSticker} accessibilityLabel="Make a sticker from a photo" style={{ width: 84, height: 84, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.border, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="add" size={30} color={t.textDim} />
                </Pressable>
                {mine.map((key) => (
                  <Pressable key={key} onPress={() => onSend?.({ kind: 'sticker', media_key: key })} onLongPress={() => api.del('/v1/stickers', { key }).then(() => setMine((m) => m.filter((k) => k !== key)))}>
                    <SavedImage mediaKey={key} size={84} />
                  </Pressable>
                ))}
              </>
            ) : (
              PACKS.find((p) => p.id === pack)?.stickers.map((s) => (
                <Pressable key={s.id} onPress={() => send({ kind: 'sticker', meta: { sticker: { pack, id: s.id } } })} onLongPress={() => keepIt({ kind: 'sticker', meta: { sticker: { pack, id: s.id } } })}>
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

      {tab === 'stickers' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 4, paddingHorizontal: 10, paddingVertical: 4 }}>
          {[['recent', '🕘'], ['fav', '⭐'], [EMOJI_PACK, '😀 Emoji art'], [GIPHY_PACK, '🔥 Trending'], [ANIMATED_PACK, '✨ Animated'], ...(useFlags.getState().flags.mashups === false ? [] : [[KIT, '🧪 Mashups']]), [FLUENT_PACK, '🧊 3D animated'], [EXTRAS_PACK, '🎨 Extras'], ...PACKS.map((p) => [p.id, `${p.icon} ${p.name}`]), ['mine', '📌 Mine']].map(([id, label]) => (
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

/** Memoized: the panel only re-renders when its own inputs change, not on every typed letter. */
export const Picker = memo(PickerImpl);
