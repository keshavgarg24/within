import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { useFlags } from './flags';

/**
 * Two gentle, rare sheets: a one-time thank-you from the developer, and a nudge to turn notifications on. Each one
 * remembers when it was shown, so neither comes back often, and both are easy to close.
 */
export type PlaceIdea = { circle_id: string; circle_name: string; user_id: string; user_name: string; lat: number; lng: number; since: string; days: number; cell: string };
type State = { sponsor: boolean; about: boolean; notify: boolean; idea: PlaceIdea | null; set(p: Partial<Pick<State, 'sponsor' | 'about' | 'notify' | 'idea'>>): void };
export const usePrompts = create<State>((set) => ({ sponsor: false, about: false, notify: false, idea: null, set: (p) => set(p) }));

const SEEN = 'within.sponsor.seen';
const ASKED = 'within.notify.asked';
const DAY = 24 * 3600_000;

/** Right after someone creates or joins a space: a short note from the developer, once in a lifetime. */
export async function maybeThankYou() {
  try {
    if (useFlags.getState().flags.sponsor_prompt === false) return;
    if (await SecureStore.getItemAsync(SEEN)) return;
    await SecureStore.setItemAsync(SEEN, String(Date.now()));
    setTimeout(() => usePrompts.getState().set({ sponsor: true }), 1100);
  } catch {
    /* never in the way */
  }
}

/** If notifications are off, offer once to turn them on, then at most every ten days (and fewer each time). */
export async function maybeAskNotifications(onboarded: boolean) {
  try {
    if (!onboarded || useFlags.getState().flags.notify_prompt === false) return;
    const p = await Notifications.getPermissionsAsync();
    if (p.granted || p.status === 'granted') return;
    const raw = await SecureStore.getItemAsync(ASKED);
    const [last, times] = raw ? raw.split(':').map(Number) : [0, 0];
    if (Date.now() - (last ?? 0) < (10 + 10 * (times ?? 0)) * DAY) return;
    await SecureStore.setItemAsync(ASKED, `${Date.now()}:${(times ?? 0) + 1}`);
    usePrompts.getState().set({ notify: true });
  } catch {
    /* never in the way */
  }
}

/** If someone in your spaces has stayed somewhere that is not a saved place, offer to save it (at most once a day). */
export async function maybeSuggestPlace(fetchIdeas: () => Promise<PlaceIdea[]>) {
  try {
    if (useFlags.getState().flags.place_ideas === false) return;
    const last = Number(await SecureStore.getItemAsync('within.idea.shown')) || 0;
    if (Date.now() - last < 20 * 3600_000) return;
    const first = (await fetchIdeas())[0];
    if (!first) return;
    await SecureStore.setItemAsync('within.idea.shown', String(Date.now()));
    usePrompts.getState().set({ idea: first });
  } catch {
    /* never in the way */
  }
}
