import { create } from 'zustand';
import { api } from '@/lib/api';
import { useBrand } from './brand';
import { useSeason, type Season } from './season';

type Remote = { flags: Record<string, boolean>; season: Season | null; config: Record<string, string> };

type State = {
  flags: Record<string, boolean>;
  config: Record<string, string>;
  /** Merge what the server sent (public config at launch, full set after sign-in). */
  apply(r: Partial<Remote>): void;
  /** Public config: works before sign-in so the splash and sign-in screens can follow the festival look. */
  loadPublic(): Promise<void>;
};

/** Feature flags and remote settings, switched from the admin console. A flag the server has not mentioned counts as on. */
export const useFlags = create<State>((set, get) => ({
  flags: {},
  config: {},
  apply(r) {
    // the server always sends the whole config, so replace it: a setting that was cleared must disappear here too
    set({ flags: { ...get().flags, ...(r.flags ?? {}) }, config: r.config ?? get().config });
    if (r.season !== undefined) useSeason.getState().set(r.season);
    if (r.config) useBrand.getState().apply(r.config);
  },
  async loadPublic() {
    try {
      get().apply(await api.get<Remote>('/v1/config'));
    } catch {
      /* offline at launch: defaults apply */
    }
  },
}));

/** True unless the admin turned the flag off. */
export const useFlag = (key: string) => useFlags((s) => s.flags[key] !== false);
