import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

/** A festival look the server switches on for a few days: artwork, greeting and the matching app icon. */
export type Season = { id?: string; key?: string; name: string; colors: string[]; tagline?: string; greeting?: string; icon?: string };

const KEY = 'within.season.v1';
type State = { active: Season | null; set(s: Season | null): void; restore(): Promise<void> };

export const useSeason = create<State>((set) => ({
  active: null,
  set(active) {
    set({ active });
    SecureStore.setItemAsync(KEY, JSON.stringify(active)).catch(() => {});
  },
  async restore() {
    try {
      const raw = await SecureStore.getItemAsync(KEY);
      if (raw) set({ active: JSON.parse(raw) as Season | null });
    } catch {
      /* no festival */
    }
  },
}));
