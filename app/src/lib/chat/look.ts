import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useEffect, useState } from 'react';

// How a chat looks to the person: the colour of their own bubbles and the picture behind the conversation. Colours
// travel with the chat settings; a wallpaper chosen from the person's photos stays on this phone.

export type ChatTheme = { id: string; name: string; light: [string, string]; dark: [string, string]; swatch: string };

// [my bubble, my text] in light and dark
export const THEMES: ChatTheme[] = [
  { id: 'rose', name: 'Rose', light: ['#FADDE8', '#2A1520'], dark: ['#5C2B40', '#F6E9EE'], swatch: '#a63d60' },
  { id: 'ocean', name: 'Ocean', light: ['#D6EAFB', '#10243A'], dark: ['#1F4466', '#E8F3FC'], swatch: '#2F7FC1' },
  { id: 'forest', name: 'Forest', light: ['#D9F0DF', '#102A1A'], dark: ['#1F5136', '#E6F6EC'], swatch: '#2E9E6B' },
  { id: 'sunset', name: 'Sunset', light: ['#FFE3CC', '#33200F'], dark: ['#6A3A1B', '#FFF0E4'], swatch: '#E8883A' },
  { id: 'violet', name: 'Violet', light: ['#E7DDF8', '#22163A'], dark: ['#43307A', '#F0EAFB'], swatch: '#7A4FA3' },
  { id: 'graphite', name: 'Graphite', light: ['#E4E4E8', '#1A1A1F'], dark: ['#3A3A44', '#F0F0F4'], swatch: '#5B6470' },
];
export const themeOf = (id?: string) => THEMES.find((x) => x.id === id) ?? THEMES[0]!;

// background colours or gradients: [light, dark]
export const WALLPAPERS: Record<string, { name: string; light: string[]; dark: string[] }> = {
  sand: { name: 'Sand', light: ['#F1E9DF'], dark: ['#17140F'] },
  sage: { name: 'Sage', light: ['#E3EDE4'], dark: ['#101712'] },
  sky: { name: 'Sky', light: ['#E2ECF5'], dark: ['#0E141B'] },
  rose: { name: 'Rose', light: ['#F6E7EC'], dark: ['#1A1015'] },
  plain: { name: 'Plain', light: ['#F5F5F7'], dark: ['#0B0B0E'] },
  dusk: { name: 'Dusk', light: ['#F6E3EC', '#E2E6F7'], dark: ['#2A1424', '#141A33'] },
  mint: { name: 'Mint', light: ['#E3F4EC', '#E2EEF8'], dark: ['#10241C', '#0F1D2B'] },
  peach: { name: 'Peach', light: ['#FFEBDD', '#FBE3EC'], dark: ['#33200F', '#2B1422'] },
  night: { name: 'Night', light: ['#E6E8F2', '#D9DDF0'], dark: ['#0B0D1A', '#171B3A'] },
};

const folder = () => {
  const d = new Directory(Paths.document, 'wallpapers');
  if (!d.exists) d.create({ intermediates: true });
  return d;
};
const fileFor = (room: string) => new File(folder(), `${room.replace(/[^a-z0-9-]/gi, '')}.jpg`);

/** The person's own picture for one chat, or null. */
export const customWallpaper = (room: string) => {
  try {
    const f = fileFor(room);
    return f.exists ? `${f.uri}?v=${f.modificationTime ?? 0}` : null;
  } catch {
    return null;
  }
};

export function useCustomWallpaper(room: string, version: number) {
  const [uri, setUri] = useState<string | null>(() => customWallpaper(room));
  useEffect(() => setUri(customWallpaper(room)), [room, version]);
  return uri;
}

/** Saves a chosen photo as this chat's wallpaper, shrunk to what a phone screen needs. */
export async function setCustomWallpaper(room: string, source: string) {
  const ctx = ImageManipulator.manipulate(source).resize({ width: 1080 });
  const img = await (await ctx.renderAsync()).saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  const target = fileFor(room);
  if (target.exists) target.delete();
  new File(img.uri).copy(target);
}

export function clearCustomWallpaper(room: string) {
  try {
    const f = fileFor(room);
    if (f.exists) f.delete();
  } catch {
    /* already gone */
  }
}
