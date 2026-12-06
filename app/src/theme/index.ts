import { useColorScheme } from 'react-native';

export const BRAND = '#a63d60';

export type Palette = {
  scheme: 'light' | 'dark';
  bg: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  textDim: string;
  border: string;
  primary: string; // fills: always paired with white text
  onPrimary: string;
  primarySoft: string;
  accent: string; // brand-coloured text/icons on the current background
  danger: string;
  success: string;
  warning: string;
  overlay: string;
};

const light: Palette = {
  scheme: 'light',
  bg: '#FBF7F8',
  surface: '#FFFFFF',
  surfaceAlt: '#F4ECEF',
  text: '#1E1216',
  textDim: '#6B5A60',
  border: '#EADFE3',
  primary: BRAND,
  onPrimary: '#FFFFFF',
  primarySoft: '#F6E3EA',
  accent: BRAND,
  danger: '#D1344A',
  success: '#2E9E6B',
  warning: '#D98A1B',
  overlay: 'rgba(30,18,22,0.45)',
};

const dark: Palette = {
  scheme: 'dark',
  bg: '#0F0A0C',
  surface: '#1A1215',
  surfaceAlt: '#241A1E',
  text: '#F6EEF1',
  textDim: '#A8959C',
  border: '#2E2126',
  primary: BRAND,
  onPrimary: '#FFFFFF',
  primarySoft: '#3A1B26',
  accent: '#E0809F',
  danger: '#F0576B',
  success: '#43C28A',
  warning: '#F0A93D',
  overlay: 'rgba(0,0,0,0.6)',
};

/** Follows the phone's light/dark setting. */
export function useTheme(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 16, lg: 22, pill: 999 } as const;
export const type = {
  title: { fontSize: 30, fontWeight: '800' as const, letterSpacing: -0.5 },
  h1: { fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.3 },
  h2: { fontSize: 17, fontWeight: '700' as const },
  body: { fontSize: 16, fontWeight: '400' as const },
  small: { fontSize: 13, fontWeight: '500' as const },
  tiny: { fontSize: 11, fontWeight: '600' as const },
};

export const TAB_BAR_SPACE = 104; // keep content clear of the floating tab bar
