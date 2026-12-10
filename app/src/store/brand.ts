import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

/** What the admin console has changed about the look. Zero versions mean "use what is built into the app". */
export type Brand = { logoVersion: number; splashVersion: number; colors: string[] | null; tagline: string };

const KEY = 'within.brand.v1';
const NONE: Brand = { logoVersion: 0, splashVersion: 0, colors: null, tagline: '' };

type State = Brand & { restore(): Promise<void>; apply(config: Record<string, string>): void };

export const useBrand = create<State>((set) => ({
  ...NONE,
  // remembered so the next launch already shows the new look before the server has answered
  async restore() {
    try {
      const raw = await SecureStore.getItemAsync(KEY);
      if (raw) set(JSON.parse(raw) as Brand);
    } catch {
      /* built-in look */
    }
  },
  apply(c) {
    const colors = (c.splash_colors ?? '').split(',').map((x) => x.trim()).filter((x) => /^#[0-9a-fA-F]{6}$/.test(x));
    const next: Brand = {
      logoVersion: Number(c.logo_version) || 0,
      splashVersion: Number(c.splash_version) || 0,
      colors: colors.length === 3 ? colors : null,
      tagline: c.splash_tagline ?? '',
    };
    set(next);
    SecureStore.setItemAsync(KEY, JSON.stringify(next)).catch(() => {});
  },
}));

export const brandImage = (kind: 'logo' | 'splash', version: number) => `${Constants.expoConfig?.extra?.apiUrl}/assets/brand/${kind}?v=${version}`;
