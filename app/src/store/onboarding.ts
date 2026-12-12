import { create } from 'zustand';
import { isOnboarded, markOnboarded } from '@/lib/onboarding';

/**
 * Whether the signed-in person has been through the welcome screens. The root layout shows those screens (or the app)
 * from this state alone, so nothing has to present or dismiss a modal by hand: that is what used to freeze the app.
 * `done` is null until the answer has been read from the phone.
 */
type State = {
  uid: string | null;
  done: boolean | null;
  load(uid: string): Promise<void>;
  finish(uid: string): Promise<void>;
  reset(): void;
};

export const useOnboarding = create<State>((set, get) => ({
  uid: null,
  done: null,
  async load(uid) {
    if (get().uid === uid && get().done !== null) return;
    set({ uid, done: null });
    // a keychain that does not answer must never keep someone out of the app
    const done = await Promise.race([isOnboarded(uid), new Promise<boolean>((r) => setTimeout(() => r(true), 4000))]);
    if (get().uid === uid) set({ done });
  },
  async finish(uid) {
    set({ uid, done: true }); // the app is shown at once; saving it to the phone follows
    await markOnboarded(uid);
  },
  reset: () => set({ uid: null, done: null }),
}));
