import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import { memo, useMemo, useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { allEmoji, GROUPS, toned } from '@/lib/emoji/data';
import { search, type Emoji } from '@/lib/emoji/search';
import { setTone, toggleFavourite, usedEmoji, useSaved } from '@/lib/emoji/saved';
import { useTheme } from '@/theme';

const Cell = memo(function Cell({ char, label, onPress, onLongPress }: { char: string; label: string; onPress(): void; onLongPress(): void }) {
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} accessibilityLabel={label} style={({ pressed }) => ({ height: 44, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 1.25 : 1 }] })}>
      <Text style={{ fontSize: 29 }} allowFontScaling={false}>{char}</Text>
    </Pressable>
  );
});

/** Emoji by category, search, recents and favourites. Hold one for skin tones and to keep it. */
export function EmojiPane({ query, onEmoji }: { query: string; onEmoji(e: string): void }) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const { recent, favourites, tone } = useSaved();
  const [group, setGroup] = useState<number>(recent.length ? -1 : 0);
  const [held, setHeld] = useState<Emoji | null>(null);
  const columns = Math.max(6, Math.floor(width / 46));

  const list = useMemo<Emoji[]>(() => {
    if (query.trim()) return search(allEmoji(), query);
    const plain = (u: string) => ({ unicode: u, label: u });
    if (group === -1) return recent.map(plain);
    if (group === -2) return favourites.map(plain);
    return allEmoji().filter((e) => e.group === group);
  }, [query, group, group === -1 ? recent : null, group === -2 ? favourites : null]);

  const pick = (char: string) => {
    usedEmoji(char);
    onEmoji(char);
  };

  return (
    <View style={{ flex: 1 }}>
      {held ? (
        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap', gap: 2, paddingVertical: 4, backgroundColor: t.bg }}>
          {[held.unicode, ...(held.skins ?? []).slice(0, 5).map((s) => s.unicode)].map((u, i) => (
            <Pressable key={u} onPress={() => { if (held.skins) setTone(i); pick(u); setHeld(null); }} style={{ padding: 5 }}>
              <Text style={{ fontSize: 30 }} allowFontScaling={false}>{u}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => { toggleFavourite(toned(held, tone)); setHeld(null); }} accessibilityLabel={favourites.includes(toned(held, tone)) ? 'Remove from favourites' : 'Add to favourites'} style={{ padding: 8 }}>
            <Ionicons name={favourites.includes(toned(held, tone)) ? 'star' : 'star-outline'} size={24} color={t.accent} />
          </Pressable>
          <Pressable onPress={() => setHeld(null)} accessibilityLabel="Close" style={{ padding: 8 }}>
            <Ionicons name="close" size={22} color={t.textDim} />
          </Pressable>
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <FlashList
          key={columns}
          data={list}
          numColumns={columns}
          extraData={tone}
          keyboardShouldPersistTaps="always"
          keyExtractor={(e) => e.unicode}
          contentContainerStyle={{ paddingHorizontal: 4, paddingTop: 4 }}
          ListEmptyComponent={<Text style={{ color: t.textDim, textAlign: 'center', padding: 24 }}>{query ? 'No emoji match that' : group === -2 ? 'Hold an emoji and tap the star to keep it here' : 'The emoji you use appear here'}</Text>}
          renderItem={({ item }) => {
            const char = toned(item, tone);
            return <Cell char={char} label={item.label} onPress={() => pick(char)} onLongPress={() => { Haptics.selectionAsync().catch(() => {}); setHeld(item); }} />;
          }}
        />
      </View>
      {!query ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 3 }}>
          {[[-1, '🕘', 'Recent'] as [number, string, string], [-2, '⭐', 'Favourites'] as [number, string, string], ...GROUPS].map(([g, icon, name]) => (
            <Pressable key={g} onPress={() => setGroup(g)} accessibilityLabel={name} accessibilityState={{ selected: group === g }} style={{ padding: 3, borderRadius: 8, backgroundColor: group === g ? t.primarySoft : 'transparent' }}>
              <Text style={{ fontSize: 16 }} allowFontScaling={false}>{icon}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
