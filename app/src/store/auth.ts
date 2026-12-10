import { create } from 'zustand';
import { api, onAccountLocked, onSignedOut } from '@/lib/api';
import { cacheTicket, openCache, readCache, writeCache } from '@/lib/cache';
import { tokens } from '@/lib/tokens';
import type { Me } from '@/types';
import { Platform } from 'react-native';
import * as Device from 'expo-device';

type AuthResp = { access_token: string; refresh_token: string; expires_in: number; user: Me; created?: boolean };

type AuthState = {
  status: 'loading' | 'signedOut' | 'signedIn';
  me: Me | null;
  /** Shown on the sign-in screen after the server ended the session ("account suspended"). */
  notice: string | null;
  /** A new Google account still has to confirm its name. */
  needsName: boolean;
  bootstrap(): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  signUp(v: { email: string; password: string; username: string; display_name: string }): Promise<void>;
  signInWithGoogle(idToken: string): Promise<void>;
  refreshMe(): Promise<void>;
  signOut(): Promise<void>;
  setNotice(n: string | null): void;
};

const deviceName = () => Device.modelName ?? (Platform.OS === 'ios' ? 'iPhone' : 'Android phone');

async function finish(r: AuthResp, set: (s: Partial<AuthState>) => void) {
  await tokens.set(r.access_token, r.refresh_token, r.expires_in);
  openCache();
  writeCache('me', r.user);
  set({ me: r.user, status: 'signedIn', notice: null, needsName: !!r.created });
}

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  me: null,
  notice: null,
  needsName: false,

  async bootstrap() {
    const t = await tokens.load();
    if (!t) return set({ status: 'signedOut' });
    openCache();
    // show who they were last time at once; screens need a profile even with no network
    const known = readCache<Me>('me');
    if (known) set({ me: known, status: 'signedIn' });
    try {
      const ticket = cacheTicket();
      const me = await api.get<Me>('/v1/me');
      writeCache('me', me, ticket);
      set({ me, status: 'signedIn' });
    } catch {
      // offline or a server hiccup: stay signed in if we hold tokens; real revocation arrives via onSignedOut
      if (!known) set({ status: 'signedOut' });
    }
  },

  async signIn(email, password) {
    await finish(await api.public.post<AuthResp>('/v1/auth/login', { email, password, device_name: deviceName() }), set);
  },

  async signUp(v) {
    await finish(await api.public.post<AuthResp>('/v1/auth/register', { ...v, device_name: deviceName() }), set);
  },

  async signInWithGoogle(idToken) {
    await finish(await api.public.post<AuthResp>('/v1/auth/google', { id_token: idToken, device_name: deviceName() }), set);
  },

  async refreshMe() {
    const ticket = cacheTicket();
    const me = await api.get<Me>('/v1/me');
    if (ticket !== cacheTicket()) return; // signed out while loading
    writeCache('me', me, ticket);
    set({ me });
  },

  async signOut() {
    try {
      await api.post('/v1/auth/logout');
    } catch {
      /* best effort */
    }
    const { wipeLocalSession } = await import('@/lib/cleanup');
    await wipeLocalSession();
    await tokens.clear();
    const { useLive } = await import('./live');
    const { usePeople } = await import('./people');
    const { useSettings } = await import('./settings');
    useLive.setState({ positions: {}, online: {} });
    usePeople.setState({ byId: {} });
    useSettings.getState().reset();
    set({ me: null, status: 'signedOut' });
  },

  setNotice: (notice) => set({ notice }),
}));

onSignedOut(() => {
  void useAuth.getState().signOut();
});
onAccountLocked((state) => {
  if (state === 'suspended') {
    useAuth.getState().setNotice('This account has been suspended. Contact support if you think this is a mistake.');
    void useAuth.getState().signOut();
  } else if (useAuth.getState().me && !useAuth.getState().me!.deletion_due_at) {
    // the server says the account is scheduled for deletion: load the date so the restore screen can show it
    void useAuth.getState().refreshMe().catch(() => {});
  }
});
