import { Dimensions, Platform, useColorScheme, useWindowDimensions } from 'react-native';
import { z } from './scale';

export { z, UI_SCALE } from './scale';

export const BRAND = '#a63d60';
/** The flat colour behind the logo: launch screen, welcome and sign-in. Matches the app icon. */
export const SPLASH = '#a63d60';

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

export const space = { xs: z(4), sm: z(8), md: z(12), lg: z(16), xl: z(24), xxl: z(32) } as const;
export const radius = { sm: 10, md: 13, lg: 17, pill: 999 } as const;
export const type = {
  title: { fontSize: z(27), fontWeight: '700' as const, letterSpacing: -0.5 },
  h1: { fontSize: z(20.5), fontWeight: '700' as const, letterSpacing: -0.3 },
  h2: { fontSize: z(16.5), fontWeight: '600' as const, letterSpacing: -0.1 },
  body: { fontSize: z(16.5), fontWeight: '400' as const },
  small: { fontSize: z(14.5), fontWeight: '500' as const },
  tiny: { fontSize: z(12.5), fontWeight: '600' as const },
};

export const shadow = {
  shadowColor: '#000',
  shadowOpacity: 0.12,
  shadowRadius: 14,
  shadowOffset: { width: 0, height: 6 },
  elevation: 6,
} as const;

export const TAB_BAR_SPACE = 96; // keep content clear of the floating tab bar
// height the tab bar takes above the home indicator (Android draws its own floating bar)
export const TAB_INSET = Platform.OS === 'android' ? 76 : 64;

/**
 * The real height of the screen. On Android the "window" height leaves out the navigation bar even though the app draws
 * under it (edge to edge), which left a gap at the bottom of sheets and floating controls.
 */
export function useFullHeight(): number {
  const w = useWindowDimensions();
  return Platform.OS === 'android' ? Math.max(w.height, Dimensions.get('screen').height) : w.height;
}
