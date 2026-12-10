import { useColorScheme } from 'react-native';

export const BRAND = '#a63d60';
/** The flat colour behind the logo: launch screen, welcome and sign-in. Matches the app icon. */
export const SPLASH = '#a2405f';

export type Palette = {
  scheme: 'light' | 'dark';
  bg: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  textDim: string;
  border: string;
  primary: string; // main buttons and selected chips: the brand rose
  onPrimary: string;
  primarySoft: string; // quiet buttons
  accent: string; // brand rose, used sparingly: selection, pins, routes, toggles
  accentSoft: string;
  danger: string;
  success: string;
  warning: string;
  overlay: string;
};

const light: Palette = {
  scheme: 'light',
  bg: '#F5F5F7',
  surface: '#FFFFFF',
  surfaceAlt: '#F2F2F5',
  text: '#0F0E12',
  textDim: '#6C6A74',
  border: '#E6E5EA',
  primary: BRAND,
  onPrimary: '#FFFFFF',
  primarySoft: '#EDECF1',
  accent: BRAND,
  accentSoft: '#F7E9EF',
  danger: '#D92D45',
  success: '#2E9E6B',
  warning: '#D98A1B',
  overlay: 'rgba(15,14,18,0.4)',
};

const dark: Palette = {
  scheme: 'dark',
  bg: '#0B0B0E',
  surface: '#17171C',
  surfaceAlt: '#212128',
  text: '#F5F4F8',
  textDim: '#9C9AA6',
  border: '#2A2A32',
  primary: '#C24A72',
  onPrimary: '#FFFFFF',
  primarySoft: '#24242C',
  accent: '#E2789C',
  accentSoft: '#361C27',
  danger: '#FF5C70',
  success: '#43C28A',
  warning: '#F0A93D',
  overlay: 'rgba(0,0,0,0.6)',
};

/** Follows the phone's light/dark setting. */
export function useTheme(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 10, md: 14, lg: 18, pill: 999 } as const;
export const type = {
  title: { fontSize: 28, fontWeight: '700' as const, letterSpacing: -0.5 },
  h1: { fontSize: 21, fontWeight: '700' as const, letterSpacing: -0.3 },
  h2: { fontSize: 16, fontWeight: '600' as const, letterSpacing: -0.1 },
  body: { fontSize: 16, fontWeight: '400' as const },
  small: { fontSize: 14, fontWeight: '500' as const },
  tiny: { fontSize: 12, fontWeight: '600' as const },
};

export const shadow = {
  shadowColor: '#000',
  shadowOpacity: 0.12,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 6 },
  elevation: 6,
} as const;

export const TAB_BAR_SPACE = 96; // keep content clear of the floating tab bar
export const TAB_INSET = 64; // height the system tab bar takes above the home indicator
