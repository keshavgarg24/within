import { create } from 'zustand';
import { api } from '@/lib/api';

export type Settings = {
  show_online: boolean;
  read_receipts: boolean;
  friend_requests: 'everyone' | 'circles' | 'nobody';
  units: 'metric' | 'imperial';
  quiet_start: number | null;
  quiet_end: number | null;
};

export type NotificationPref = { category: string; title: string; description: string; push: boolean; email: boolean; can_push: boolean; can_email: boolean };

type State = Settings & {
  prefs: NotificationPref[];
  loaded: boolean;
  load(): Promise<void>;
  patch(p: Partial<Settings> & { clear_quiet?: boolean }): Promise<void>;
  setPref(category: string, v: { push?: boolean; email?: boolean }): Promise<void>;
  reset(): void;
};

const DEFAULTS: Settings = { show_online: true, read_receipts: true, friend_requests: 'everyone', units: 'metric', quiet_start: null, quiet_end: null };

/** Privacy, units and notification choices. They live on the server; this is only an in-memory copy. */
export const useSettings = create<State>((set, get) => ({
  ...DEFAULTS,
  prefs: [],
  loaded: false,
  async load() {
    try {
      const r = await api.get<{ settings: Settings; notifications: NotificationPref[] }>('/v1/me/settings');
      set({ ...r.settings, prefs: r.notifications, loaded: true });
    } catch {
      /* keep the defaults until the next try */
    }
  },
  async patch(p) {
    const before = get();
    set(p as Partial<State>);
    try {
      const s = await api.patch<Settings>('/v1/me/settings', p);
      set(s);
    } catch (e) {
      set(before);
      throw e;
    }
  },
  async setPref(category, v) {
    set({ prefs: get().prefs.map((x) => (x.category === category ? { ...x, ...v } : x)) });
    try {
      await api.put('/v1/me/notification-prefs', { category, ...v });
    } catch (e) {
      await get().load();
      throw e;
    }
  },
  reset: () => set({ ...DEFAULTS, prefs: [], loaded: false }),
}));
