import { create } from 'zustand';
import { api } from '@/lib/api';

type State = {
  /** Live traffic tile address ({z}/{x}/{y}), or null when the server has no traffic key. */
  traffic: string | null;
  loaded: boolean;
  expiresAt: number;
  load(): Promise<void>;
};

/** Optional map layers the server can switch on (live traffic). Refreshed before the signed address expires. */
export const useMapLayers = create<State>((set, get) => ({
  traffic: null,
  loaded: false,
  expiresAt: 0,
  async load() {
    if (get().loaded && Date.now() < get().expiresAt - 5 * 60_000) return;
    try {
      const r = await api.get<{ traffic: string | null; expires_in: number }>('/v1/map/layers');
      set({ traffic: r.traffic, loaded: true, expiresAt: Date.now() + Math.max(60, r.expires_in) * 1000 });
    } catch {
      // offline or an older server: no traffic layer, try again later
      set({ traffic: get().traffic, loaded: true, expiresAt: Date.now() + 2 * 60_000 });
    }
  },
}));
