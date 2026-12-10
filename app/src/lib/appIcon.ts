import { Platform } from 'react-native';

type Mod = typeof import('expo-alternate-app-icons');
let mod: Mod | null = null;
try {
  mod = require('expo-alternate-app-icons') as Mod;
} catch {
  mod = null; // the native part is not in this build
}

export const ICON_CHOICES: { id: string | null; name: string; colors: [string, string] }[] = [
  { id: null, name: 'Within', colors: ['#bd4a72', '#8f2f50'] },
  { id: 'NewYear', name: 'New Year', colors: ['#3b3f9a', '#1a1c52'] },
  { id: 'Republic', name: 'Republic Day', colors: ['#e6862f', '#1c7a4a'] },
  { id: 'Holi', name: 'Holi', colors: ['#d6458a', '#7a3fb8'] },
  { id: 'Independence', name: 'Independence Day', colors: ['#e6862f', '#1c7a4a'] },
  { id: 'Diwali', name: 'Diwali', colors: ['#d98a1b', '#6b2410'] },
  { id: 'Christmas', name: 'Christmas', colors: ['#b53a3f', '#1f5a3b'] },
];

export const iconsSupported = () => !!mod && (Platform.OS === 'android' || mod.supportsAlternateIcons);
export const currentIcon = (): string | null => (mod ? mod.getAppIconName() ?? null : null);
export async function setIcon(id: string | null) {
  if (!mod) throw new Error('App icons are not available in this build.');
  await mod.setAlternateAppIcon(id);
}
