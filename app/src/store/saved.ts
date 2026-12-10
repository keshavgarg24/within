import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

const KEY = 'within.saved-posts.v1';

/** Posts bookmarked on this phone (the newest 200). */
export const useSaved = create<{ ids: number[]; toggle(id: number): void }>((set, get) => {
  SecureStore.getItemAsync(KEY).then((v) => v && set({ ids: JSON.parse(v) as number[] })).catch(() => {});
  return {
    ids: [],
    toggle(id) {
      const ids = get().ids.includes(id) ? get().ids.filter((x) => x !== id) : [id, ...get().ids].slice(0, 200);
      set({ ids });
      SecureStore.setItemAsync(KEY, JSON.stringify(ids)).catch(() => {});
    },
  };
});

/** Forgets the bookmarks when the account signs out. */
export async function clearSaved() {
  useSaved.setState({ ids: [] });
  await SecureStore.deleteItemAsync(KEY).catch(() => {});
}
