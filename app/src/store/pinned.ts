import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

// Who the home screen follows in each space. Chosen by the person; otherwise worked out from who is where.
const KEY = 'within.pinned.v1';

type State = { byCircle: Record<string, string>; load(): Promise<void>; pin(circle: string, user: string | null): void };

export const usePinned = create<State>((set, get) => ({
  byCircle: {},
  async load() {
    try {
      const raw = await SecureStore.getItemAsync(KEY);
      if (raw) set({ byCircle: JSON.parse(raw) as Record<string, string> });
    } catch {
      /* nothing saved */
    }
  },
  pin(circle, user) {
    const next = { ...get().byCircle };
    if (user) next[circle] = user;
    else delete next[circle];
    set({ byCircle: next });
    SecureStore.setItemAsync(KEY, JSON.stringify(next)).catch(() => {});
  },
}));

type Located = { id: string; lat: number; lng: number };

/**
 * The person to follow when nobody was picked: the only other person, or the one furthest from me, since they are
 * the one worth a look. Falls back to anyone who has a position.
 */
export function defaultPinned(me: Located | undefined, others: Located[], distance: (a: Located, b: Located) => number): string | null {
  if (!others.length) return null;
  if (others.length === 1 || !me) return others[0]!.id;
  return others.reduce((far, o) => (distance(me, o) > distance(me, far) ? o : far)).id;
}
