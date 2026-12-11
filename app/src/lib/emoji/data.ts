// The full Unicode set (the same characters an iPhone has), read the first time the keyboard opens.
import { index, type Emoji, type Indexed } from './search';

let cache: Indexed[] | null = null;

export function allEmoji(): Indexed[] {
  cache ??= index(
    (require('emojibase-data/en/compact.json') as Emoji[]).filter((e) => e.group !== undefined && e.group !== 2).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    require('emojibase-data/en/shortcodes/emojibase.json') as Record<string, string | string[]>,
  );
  return cache;
}

// emojibase group numbers, with the icon of each tab
export const GROUPS: [number, string, string][] = [
  [0, '😀', 'Smileys'], [1, '🧑', 'People'], [3, '🐻', 'Animals'], [4, '🍔', 'Food'], [5, '✈️', 'Travel'], [6, '⚽', 'Activities'], [7, '💡', 'Objects'], [8, '❤️', 'Symbols'], [9, '🏳️', 'Flags'],
];

/** The chosen skin tone (0 = yellow, 1-5) of an emoji that has tones. */
export const toned = (e: Emoji, tone: number) => (tone && e.skins?.[tone - 1]?.unicode) || e.unicode;
